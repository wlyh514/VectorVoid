use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tokio::{
    sync::mpsc,
    time::{timeout, Instant},
};
use vv_core::{MatchConfig, ShipId};

use crate::{
    game_session::GameSession,
    session::{Match, PeerId, MAX_SPECTATORS},
    Admission, Shared, SOCKET_TIMEOUT,
};

const TICKET_LIFETIME: Duration = Duration::from_secs(30);
const MAX_NAME_CHARS: usize = 80;

type ClientId = u64;
pub(crate) type RoomId = u64;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Membership {
    pub room: RoomId,
    pub member: PeerId,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Request {
    List,
    Create {
        name: String,
        player: String,
        #[serde(default)]
        capacity: Option<usize>,
        #[serde(default)]
        config: Option<MatchConfig>,
    },
    Join {
        id: String,
        player: String,
        spectator: bool,
    },
    UpdateConfig {
        config: MatchConfig,
    },
    SetRole {
        spectator: bool,
    },
    Ready {
        ready: bool,
    },
    Start,
    ReturnToRoom,
    SpectateMatch,
    Leave,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Reply<'a> {
    Rooms {
        rooms: Vec<RoomSummary<'a>>,
    },
    Room {
        id: &'a str,
        name: &'a str,
        #[serde(rename = "self")]
        member: &'a str,
        host: &'a str,
        capacity: usize,
        started: bool,
        config: &'a MatchConfig,
        members: &'a [MemberSummary<'a>],
    },
    Started {
        ticket: String,
        spectator: bool,
    },
    Error {
        message: &'a str,
    },
}

#[derive(Serialize)]
struct RoomSummary<'a> {
    id: String,
    name: &'a str,
    players: usize,
    capacity: usize,
    started: bool,
}

#[derive(Serialize)]
struct MemberSummary<'a> {
    id: String,
    name: &'a str,
    ready: bool,
    spectator: bool,
    in_game: bool,
}

struct Client {
    updates: Option<mpsc::Sender<Message>>,
    membership: Option<Membership>,
}

impl Client {
    fn send(&mut self, message: Message) {
        // Disconnect slow consumers rather than dropping room transitions or queuing without bound.
        if self
            .updates
            .as_ref()
            .is_some_and(|updates| updates.try_send(message).is_err())
        {
            self.updates = None;
        }
    }
}

struct Reservation {
    secret: u128,
    expires: Instant,
    seat: Option<ShipId>,
}

impl Reservation {
    fn new(seat: Option<ShipId>) -> Result<Self, &'static str> {
        let mut bytes = [0; 16];
        getrandom::fill(&mut bytes).map_err(|_| "Could not issue gameplay ticket")?;
        Ok(Self {
            secret: u128::from_be_bytes(bytes),
            expires: Instant::now() + TICKET_LIFETIME,
            seat,
        })
    }

    fn ticket(&self, Membership { room, member }: Membership) -> String {
        format!("{room:016x}{member:016x}{:032x}", self.secret)
    }

    fn parse(ticket: &str) -> Option<(Membership, u128)> {
        if ticket.len() != 64 {
            return None;
        }
        Some((
            Membership {
                room: u64::from_str_radix(ticket.get(..16)?, 16).ok()?,
                member: u64::from_str_radix(ticket.get(16..32)?, 16).ok()?,
            },
            u128::from_str_radix(ticket.get(32..)?, 16).ok()?,
        ))
    }
}

enum MemberState {
    InRoom,
    Reserved(Reservation),
    Playing,
}

impl MemberState {
    fn in_game(&self) -> bool {
        !matches!(self, Self::InRoom)
    }
}

struct Member {
    client: ClientId,
    name: String,
    ready: bool,
    spectator: bool,
    state: MemberState,
}

impl Member {
    fn waiting(client: ClientId, name: String, spectator: bool) -> Self {
        Self {
            client,
            name,
            ready: false,
            spectator,
            state: MemberState::InRoom,
        }
    }
}

enum Phase {
    Waiting,
    Started(Arc<GameSession>),
}

struct Room {
    name: String,
    capacity: usize,
    config: MatchConfig,
    host: Option<PeerId>,
    members: BTreeMap<PeerId, Member>,
    phase: Phase,
}

impl Room {
    fn started(&self) -> bool {
        matches!(self.phase, Phase::Started(_))
    }

    fn players(&self) -> usize {
        self.members
            .values()
            .filter(|member| !member.spectator)
            .count()
    }

    fn spectators(&self) -> usize {
        self.members
            .values()
            .filter(|member| member.spectator)
            .count()
    }

    fn next_host(&self) -> Option<PeerId> {
        let mut pilots = self.members.iter().filter(|(_, member)| !member.spectator);
        pilots
            .clone()
            .find(|(_, member)| matches!(member.state, MemberState::Playing))
            .or_else(|| pilots.next())
            .or_else(|| self.members.iter().next())
            .map(|(&id, _)| id)
    }

    /// True when a started match has no active players remaining in gameplay
    /// (every pilot has extracted/died/given up and returned to the room, or for
    /// a spectator-only room every member has returned to the room).
    fn all_players_returned_to_room(&self) -> bool {
        if !self.started() {
            return false;
        }
        let has_pilots = self.members.values().any(|m| !m.spectator);
        if has_pilots {
            !self
                .members
                .values()
                .any(|m| !m.spectator && m.state.in_game())
        } else {
            !self.members.values().any(|m| m.state.in_game())
        }
    }
}

#[derive(Default)]
pub(crate) struct Lobby {
    clients: BTreeMap<ClientId, Client>,
    rooms: BTreeMap<RoomId, Room>,
}

impl Lobby {
    fn connect(&mut self, id: ClientId, updates: mpsc::Sender<Message>) {
        let initial = self.room_list();
        let mut client = Client {
            updates: Some(updates),
            membership: None,
        };
        client.send(initial);
        self.clients.insert(id, client);
    }

    async fn disconnect(&mut self, id: ClientId) {
        let Some(membership) = self.clients.remove(&id).and_then(|client| client.membership) else {
            return;
        };
        // If the member is currently in gameplay (Playing/Reserved), keep their membership
        // alive until the gameplay socket ends; otherwise remove them from the room now.
        let still_in_game = self
            .rooms
            .get(&membership.room)
            .and_then(|room| room.members.get(&membership.member))
            .is_some_and(|member| member.state.in_game());
        if !still_in_game {
            self.leave(membership).await;
        }
    }

    fn membership(&self, id: ClientId) -> Result<Membership, &'static str> {
        self.clients[&id].membership.ok_or("You are not in a room")
    }

    fn enter(&mut self, client: ClientId, membership: Membership) {
        self.clients.get_mut(&client).unwrap().membership = Some(membership);
        self.send_room(membership.room);
        self.broadcast_rooms();
    }

    async fn request(
        &mut self,
        state: &Shared,
        client: ClientId,
        request: Request,
    ) -> Result<(), &'static str> {
        match request {
            Request::List => {
                let list = self.room_list();
                self.clients.get_mut(&client).unwrap().send(list);
            }
            Request::Create {
                name,
                player,
                capacity,
                config,
            } => self.create(state, client, name, player, capacity, config)?,
            Request::Join {
                id,
                player,
                spectator,
            } => self.join(state, client, &id, player, spectator)?,
            Request::UpdateConfig { config } => self.update_config(client, config)?,
            Request::SetRole { spectator } => self.set_role(client, spectator)?,
            Request::Ready { ready } => self.ready(client, ready)?,
            Request::Start => self.start(state, client)?,
            Request::ReturnToRoom => self.return_to_room(client).await?,
            Request::SpectateMatch => self.spectate_match(client)?,
            Request::Leave => self.leave(self.membership(client)?).await,
        }
        Ok(())
    }

    fn create(
        &mut self,
        state: &Shared,
        client: ClientId,
        name: String,
        player: String,
        capacity: Option<usize>,
        config: Option<MatchConfig>,
    ) -> Result<(), &'static str> {
        if self.clients[&client].membership.is_some() {
            return Err("Leave your current room first");
        }
        let name = checked_name(name)?;
        let player = checked_name(player)?;
        let mut config = config.unwrap_or_default();
        config.player_name = player.clone();
        let resolved_capacity = capacity.unwrap_or(config.ai_count.saturating_add(1));
        if !config.is_valid() || config.ai_count.checked_add(1) != Some(resolved_capacity) {
            return Err("Invalid match configuration or room capacity");
        }
        let id = state.allocate_id();
        let mut host = Member::waiting(client, player, false);
        host.ready = true;
        self.rooms.insert(
            id,
            Room {
                name,
                capacity: resolved_capacity,
                config,
                host: Some(id),
                members: BTreeMap::from([(id, host)]),
                phase: Phase::Waiting,
            },
        );
        self.enter(client, Membership { room: id, member: id });
        Ok(())
    }

    fn update_config(
        &mut self,
        client: ClientId,
        mut config: MatchConfig,
    ) -> Result<(), &'static str> {
        let Membership { room: id, member } = self.membership(client)?;
        let room = self.rooms.get_mut(&id).ok_or("Room not found")?;
        if room.started() {
            return Err("Cannot change configuration while match is running");
        }
        if room.host != Some(member) {
            return Err("Only the host can update match configuration");
        }
        if !config.is_valid() {
            return Err("Invalid match configuration");
        }
        let new_capacity = config.ai_count.saturating_add(1);
        if new_capacity < room.players() {
            return Err("Pilot capacity cannot be less than joined pilots");
        }
        if let Some(host_member) = room.members.get(&member) {
            config.player_name = host_member.name.clone();
        }
        room.config = config;
        room.capacity = new_capacity;
        self.send_room(id);
        self.broadcast_rooms();
        Ok(())
    }

    fn set_role(&mut self, client: ClientId, spectator: bool) -> Result<(), &'static str> {
        let Membership { room: id, member } = self.membership(client)?;
        let room = self.rooms.get_mut(&id).ok_or("Room not found")?;
        if room.started() {
            return Err("Cannot change role while match is running");
        }
        let currently_spectator = room.members[&member].spectator;
        if currently_spectator == spectator {
            return Ok(());
        }
        if spectator {
            if room.spectators() >= MAX_SPECTATORS {
                return Err("Spectator limit reached");
            }
        } else if room.players() >= room.capacity {
            return Err("Room full");
        }
        let is_host = room.host == Some(member);
        let entry = room.members.get_mut(&member).unwrap();
        entry.spectator = spectator;
        entry.ready = !spectator && is_host;
        self.send_room(id);
        self.broadcast_rooms();
        Ok(())
    }

    fn join(
        &mut self,
        state: &Shared,
        client: ClientId,
        id: &str,
        player: String,
        spectator: bool,
    ) -> Result<(), &'static str> {
        if self.clients[&client].membership.is_some() {
            return Err("Leave your current room first");
        }
        let name = checked_name(player)?;
        let id = id.parse().map_err(|_| "Room not found")?;
        let room = self.rooms.get_mut(&id).ok_or("Room not found")?;
        if spectator {
            if room.spectators() >= MAX_SPECTATORS {
                return Err("Spectator limit reached");
            }
        } else if room.started() {
            return Err("Match already started");
        } else if room.players() >= room.capacity {
            return Err("Room full");
        }
        let member = state.allocate_id();
        let membership = Membership { room: id, member };
        let mut waiting = Member::waiting(client, name, spectator);
        let ticket = if room.started() {
            let reservation = Reservation::new(None)?;
            let ticket = reservation.ticket(membership);
            waiting.state = MemberState::Reserved(reservation);
            Some(ticket)
        } else {
            None
        };
        room.members.insert(member, waiting);
        self.enter(client, membership);
        if let Some(ticket) = ticket {
            self.send(
                client,
                Reply::Started {
                    ticket,
                    spectator: true,
                },
            );
        }
        Ok(())
    }

    fn ready(&mut self, client: ClientId, ready: bool) -> Result<(), &'static str> {
        let Membership { room, member } = self.membership(client)?;
        let state = self.rooms.get_mut(&room).unwrap();
        if state.started() {
            return Err("Match already started");
        }
        let entry = state.members.get_mut(&member).unwrap();
        if entry.spectator {
            return Err("Spectators do not ready up");
        }
        let ready = state.host == Some(member) || ready;
        if entry.ready != ready {
            entry.ready = ready;
            self.send_room(room);
        }
        Ok(())
    }

    fn start(&mut self, state: &Shared, client: ClientId) -> Result<(), &'static str> {
        let Membership {
            room: id,
            member: host,
        } = self.membership(client)?;
        let room = &self.rooms[&id];
        if room.started() {
            return Err("Match already started");
        }
        if room.host != Some(host) {
            return Err("Only the host can start the match");
        }
        if room
            .members
            .values()
            .any(|member| !member.spectator && !member.ready)
        {
            return Err("All pilots must be ready");
        }
        let host_is_pilot = !room.members[&host].spectator;
        let mut next_seat: ShipId = if host_is_pilot { 1 } else { 0 };
        let mut reservations = Vec::with_capacity(room.members.len());
        let mut seat0_name: Option<String> = None;
        for (&member, entry) in &room.members {
            let seat = if entry.spectator {
                None
            } else if member == host {
                seat0_name = Some(entry.name.clone());
                Some(0)
            } else {
                let seat = next_seat;
                if seat == 0 {
                    seat0_name = Some(entry.name.clone());
                }
                next_seat += 1;
                Some(seat)
            };
            reservations.push((member, entry.spectator, Reservation::new(seat)?));
        }

        let room = self.rooms.get_mut(&id).unwrap();
        let mut config = room.config.clone();
        if let Some(name) = seat0_name {
            config.player_name = name;
        }
        let game = Arc::new(GameSession::new(Some(Match::new_room(id, config, host))));
        for (member, _, reservation) in reservations {
            room.members.get_mut(&member).unwrap().state = MemberState::Reserved(reservation);
        }
        room.phase = Phase::Started(Arc::clone(&game));

        self.send_room(id);
        self.broadcast_rooms();

        let tickets: Vec<(ClientId, String, bool)> = self.rooms[&id]
            .members
            .iter()
            .filter_map(|(&member, entry)| match &entry.state {
                MemberState::Reserved(reservation) => Some((
                    entry.client,
                    reservation.ticket(Membership { room: id, member }),
                    entry.spectator,
                )),
                _ => None,
            })
            .collect();
        for (cid, ticket, spectator) in tickets {
            self.send(cid, Reply::Started { ticket, spectator });
        }

        let state = Arc::clone(state);
        let game_ref = Arc::clone(&game);
        tokio::spawn(async move {
            game_ref.run_clock(&state.metrics, false).await;
            let mut lobby = state.lobby.lock().await;
            lobby.on_match_clock_finished(id, &game_ref);
        });
        Ok(())
    }

    /// Player returns to the persistent room after extraction/death or voluntarily giving up
    /// their ship to AI. If all players have now returned to the room, ends the match immediately.
    async fn return_to_room(&mut self, client: ClientId) -> Result<(), &'static str> {
        let membership = self.membership(client)?;
        self.transition_member_to_room(membership).await;
        Ok(())
    }

    fn spectate_match(&mut self, client: ClientId) -> Result<(), &'static str> {
        let membership @ Membership { room: id, member } = self.membership(client)?;
        let room = self.rooms.get_mut(&id).ok_or("Room not found")?;
        if !room.started() {
            return Err("No match is currently running");
        }
        let entry = room.members.get_mut(&member).ok_or("Not in room")?;
        if entry.state.in_game() {
            return Err("Already connected to match");
        }
        let reservation = Reservation::new(None)?;
        let ticket = reservation.ticket(membership);
        entry.state = MemberState::Reserved(reservation);
        self.send_room(id);
        self.send(
            client,
            Reply::Started {
                ticket,
                spectator: true,
            },
        );
        Ok(())
    }

    pub async fn admit(&mut self, ticket: &str, color: String) -> Result<Admission, &'static str> {
        const INVALID: &str = "Invalid or expired gameplay ticket";
        let (Membership { room, member }, secret) = Reservation::parse(ticket).ok_or(INVALID)?;
        let entry = self.rooms.get_mut(&room).ok_or(INVALID)?;
        let Phase::Started(session) = &entry.phase else {
            return Err(INVALID);
        };
        let entry = entry.members.get_mut(&member).ok_or(INVALID)?;
        let MemberState::Reserved(reservation) = &entry.state else {
            return Err(INVALID);
        };
        if reservation.secret != secret || reservation.expires <= Instant::now() {
            return Err(INVALID);
        }
        let mut slot = session.game.lock().await;
        GameSession::expire(&mut slot);
        let game = slot.as_mut().ok_or(INVALID)?;
        let identity = reservation
            .seat
            .filter(|&seat| seat != 0)
            .map(|_| (entry.name.clone(), color));
        let was_empty = game.client_count() == 0;
        let (ship, host) = game.join_room(member, reservation.seat, identity);
        entry.state = MemberState::Playing;
        if was_empty {
            session.changed.notify_one();
        }
        Ok(Admission {
            id: member,
            room: Some(room),
            game: Arc::clone(session),
            ship,
            host,
        })
    }

    /// Called when a gameplay `/ws` connection closes.
    /// If the member's `/lobby` socket is still connected, they stay in the persistent room
    /// (handing their ship to AI if alive); otherwise they are removed completely.
    pub async fn on_gameplay_disconnect(&mut self, membership: Membership) {
        let lobby_connected = self
            .rooms
            .get(&membership.room)
            .and_then(|room| room.members.get(&membership.member))
            .is_some_and(|entry| self.clients.contains_key(&entry.client));
        if lobby_connected {
            self.transition_member_to_room(membership).await;
        } else {
            self.leave(membership).await;
        }
    }

    async fn transition_member_to_room(&mut self, membership: Membership) {
        let Membership { room: id, member } = membership;
        let session_opt = {
            let Some(room) = self.rooms.get_mut(&id) else {
                return;
            };
            let Some(entry) = room.members.get_mut(&member) else {
                return;
            };
            entry.state = MemberState::InRoom;
            entry.ready = !entry.spectator && room.host == Some(member);
            match &room.phase {
                Phase::Started(session) => Some(Arc::clone(session)),
                Phase::Waiting => None,
            }
        };

        if let Some(session) = session_opt {
            {
                let mut slot = session.game.lock().await;
                if let Some(game) = slot.as_mut() {
                    game.leave(member);
                }
            }
            let end_now = self
                .rooms
                .get(&id)
                .is_some_and(Room::all_players_returned_to_room);
            if end_now {
                // Every pilot has extracted/died/given up and returned to the room: end match immediately!
                {
                    let mut slot = session.game.lock().await;
                    *slot = None;
                }
                session.changed.notify_one();
                self.reset_room_to_waiting(id);
            } else {
                session.changed.notify_one();
                if self.rooms.contains_key(&id) {
                    self.send_room(id);
                }
            }
        } else if self.rooms.contains_key(&id) {
            self.send_room(id);
        }
    }

    fn reset_room_to_waiting(&mut self, id: RoomId) {
        let Some(room) = self.rooms.get_mut(&id) else {
            return;
        };
        room.phase = Phase::Waiting;
        // Drop any disconnected members whose lobby sockets already closed.
        let connected_clients = &self.clients;
        room.members
            .retain(|_, entry| connected_clients.contains_key(&entry.client));
        if room.members.is_empty() {
            self.rooms.remove(&id);
            self.broadcast_rooms();
            return;
        }
        if room.host.is_none_or(|h| !room.members.contains_key(&h)) {
            room.host = room.next_host();
        }
        let host = room.host;
        for (&mid, entry) in &mut room.members {
            entry.state = MemberState::InRoom;
            entry.ready = !entry.spectator && host == Some(mid);
        }
        self.send_room(id);
        self.broadcast_rooms();
    }

    fn on_match_clock_finished(&mut self, id: RoomId, finished_session: &Arc<GameSession>) {
        let same_session = self.rooms.get(&id).is_some_and(|room| match &room.phase {
            Phase::Started(current) => Arc::ptr_eq(current, finished_session),
            Phase::Waiting => false,
        });
        if !same_session {
            return;
        }
        let any_lobby_connected = self.rooms[&id]
            .members
            .values()
            .any(|entry| self.clients.contains_key(&entry.client));
        if any_lobby_connected {
            self.reset_room_to_waiting(id);
        } else if self.remove_room(id) {
            self.broadcast_rooms();
        }
    }

    pub async fn leave(&mut self, membership: Membership) {
        if self.remove_member(membership).await {
            if self.rooms.contains_key(&membership.room) {
                self.send_room(membership.room);
            }
            self.broadcast_rooms();
        }
    }

    async fn remove_member(&mut self, membership: Membership) -> bool {
        let Membership { room: id, member } = membership;
        let Some(room) = self.rooms.get_mut(&id) else {
            return false;
        };
        let Some(entry) = room.members.remove(&member) else {
            return false;
        };
        clear_membership(&mut self.clients, entry.client, membership);
        let host_changed = room.host == Some(member);
        if host_changed {
            room.host = room.next_host();
            if let Some(host) = room.host {
                let h = room.members.get_mut(&host).unwrap();
                if !h.spectator {
                    h.ready = true;
                }
            }
        }
        let empty = room.members.is_empty();
        let all_returned = !empty && room.all_players_returned_to_room();
        let session_opt = match &room.phase {
            Phase::Waiting => None,
            Phase::Started(session) => Some(Arc::clone(session)),
        };

        if let Some(session) = session_opt {
            let mut slot = session.game.lock().await;
            if let Some(game) = slot.as_mut() {
                game.leave(member);
                if host_changed {
                    game.set_room_host(self.rooms.get(&id).and_then(|r| r.host));
                }
                if (empty && game.terminal.is_none()) || all_returned {
                    *slot = None;
                }
            }
            let match_ended = slot.is_none();
            drop(slot);
            session.changed.notify_one();
            if empty {
                self.remove_room(id);
            } else if match_ended {
                self.reset_room_to_waiting(id);
            }
        } else if empty {
            self.remove_room(id);
        }
        true
    }

    fn remove_room(&mut self, id: RoomId) -> bool {
        let Some(room) = self.rooms.remove(&id) else {
            return false;
        };
        for (member, entry) in room.members {
            clear_membership(
                &mut self.clients,
                entry.client,
                Membership { room: id, member },
            );
        }
        true
    }

    pub async fn expire_reservations(&mut self) {
        let now = Instant::now();
        let expired: Vec<_> = self
            .rooms
            .iter()
            .filter(|(_, entry)| entry.started())
            .flat_map(|(&room, entry)| {
                entry.members.iter().filter_map(move |(&member, entry)| {
                    matches!(&entry.state, MemberState::Reserved(reservation) if reservation.expires <= now)
                        .then_some(Membership { room, member })
                })
            })
            .collect();
        let mut changed_room = None;
        for membership in expired {
            if changed_room != Some(membership.room) {
                if let Some(room) = changed_room.filter(|room| self.rooms.contains_key(room)) {
                    self.send_room(room);
                }
                changed_room = Some(membership.room);
            }
            self.on_gameplay_disconnect(membership).await;
        }
        if let Some(room) = changed_room {
            if self.rooms.contains_key(&room) {
                self.send_room(room);
            }
            self.broadcast_rooms();
        }
    }

    pub fn client_count(&self) -> usize {
        self.rooms
            .values()
            .flat_map(|room| room.members.values())
            .filter(|member| matches!(member.state, MemberState::Playing))
            .count()
    }

    fn send(&mut self, id: ClientId, reply: Reply<'_>) {
        if let Some(client) = self.clients.get_mut(&id) {
            client.send(encode(reply));
        }
    }

    fn send_room(&mut self, id: RoomId) {
        let Some(room) = self.rooms.get(&id) else {
            return;
        };
        let room_id = id.to_string();
        let host = room
            .host
            .as_ref()
            .map(ToString::to_string)
            .unwrap_or_default();
        let members: Vec<_> = room
            .members
            .iter()
            .map(|(&member, entry)| MemberSummary {
                id: member.to_string(),
                name: &entry.name,
                ready: entry.ready,
                spectator: entry.spectator,
                in_game: entry.state.in_game(),
            })
            .collect();
        let started = room.started();
        for ((_, entry), member) in room.members.iter().zip(&members) {
            if let Some(client) = self.clients.get_mut(&entry.client) {
                client.send(encode(Reply::Room {
                    id: &room_id,
                    name: &room.name,
                    member: &member.id,
                    host: &host,
                    capacity: room.capacity,
                    started,
                    config: &room.config,
                    members: &members,
                }));
            }
        }
    }

    fn room_list(&self) -> Message {
        encode(Reply::Rooms {
            rooms: self
                .rooms
                .iter()
                .map(|(&id, room)| RoomSummary {
                    id: id.to_string(),
                    name: &room.name,
                    players: room.players(),
                    capacity: room.capacity,
                    started: room.started(),
                })
                .collect(),
        })
    }

    fn broadcast_rooms(&mut self) {
        let list = self.room_list();
        for client in self.clients.values_mut() {
            client.send(list.clone());
        }
    }
}

fn clear_membership(
    clients: &mut BTreeMap<ClientId, Client>,
    id: ClientId,
    membership: Membership,
) {
    if let Some(client) = clients.get_mut(&id) {
        if client.membership == Some(membership) {
            client.membership = None;
        }
    }
}

fn checked_name(name: String) -> Result<String, &'static str> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > MAX_NAME_CHARS
        || trimmed.chars().any(char::is_control)
    {
        return Err("Names must have 1–80 characters and no control characters");
    }
    if trimmed.len() == name.len() {
        Ok(name)
    } else {
        Ok(trimmed.to_owned())
    }
}

fn encode(reply: Reply<'_>) -> Message {
    Message::Text(serde_json::to_string(&reply).unwrap().into())
}

pub(crate) async fn handler(ws: WebSocketUpgrade, State(state): State<Shared>) -> impl IntoResponse {
    ws.max_message_size(16 * 1024)
        .on_upgrade(move |socket| serve(socket, state))
}

async fn serve(mut socket: WebSocket, state: Shared) {
    let id = state.allocate_id();
    let (sender, mut updates) = mpsc::channel(64);
    state.lobby.lock().await.connect(id, sender);
    loop {
        tokio::select! {
            incoming = socket.recv() => {
                let request = match incoming {
                    Some(Ok(Message::Text(text))) => serde_json::from_str(&text).ok(),
                    Some(Ok(Message::Binary(_))) => None,
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    _ => break,
                };
                let mut lobby = state.lobby.lock().await;
                let result = match request {
                    Some(request) => lobby.request(&state, id, request).await,
                    None => Err("Invalid lobby message"),
                };
                if let Err(message) = result {
                    lobby.send(id, Reply::Error { message });
                }
            }
            outgoing = updates.recv() => {
                let Some(message) = outgoing else { break };
                if !matches!(timeout(SOCKET_TIMEOUT, socket.send(message)).await, Ok(Ok(()))) {
                    break;
                }
            }
        }
    }
    state.lobby.lock().await.disconnect(id).await;
}
