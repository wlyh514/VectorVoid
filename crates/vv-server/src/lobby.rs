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
    Create { name: String, player: String, capacity: usize, config: MatchConfig },
    Join { id: String, player: String, spectator: bool },
    Ready { ready: bool },
    Start,
    Leave,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Reply<'a> {
    Rooms { rooms: Vec<RoomSummary<'a>> },
    Room {
        id: &'a str,
        name: &'a str,
        #[serde(rename = "self")]
        member: &'a str,
        host: &'a str,
        members: &'a [MemberSummary<'a>],
    },
    Started { ticket: String },
    Error { message: &'a str },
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
}

struct Client {
    updates: Option<mpsc::Sender<Message>>,
    membership: Option<Membership>,
}

impl Client {
    fn send(&mut self, message: Message) {
        // Disconnect slow consumers rather than dropping room transitions or queuing without bound.
        if self.updates.as_ref().is_some_and(|updates| updates.try_send(message).is_err()) {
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
        Ok(Self { secret: u128::from_be_bytes(bytes), expires: Instant::now() + TICKET_LIFETIME, seat })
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
    Waiting,
    Reserved(Reservation),
    Playing,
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
        Self { client, name, ready: false, spectator, state: MemberState::Waiting }
    }
}

enum Phase {
    Waiting(MatchConfig),
    Started(Arc<GameSession>),
}

struct Room {
    name: String,
    capacity: usize,
    host: Option<PeerId>,
    members: BTreeMap<PeerId, Member>,
    phase: Phase,
}

impl Room {
    fn started(&self) -> bool {
        matches!(self.phase, Phase::Started(_))
    }

    fn players(&self) -> usize {
        self.members.values().filter(|member| !member.spectator).count()
    }

    fn next_host(&self) -> Option<PeerId> {
        let mut pilots = self.members.iter().filter(|(_, member)| !member.spectator);
        pilots.clone().find(|(_, member)| matches!(member.state, MemberState::Playing))
            .or_else(|| pilots.next())
            .map(|(&id, _)| id)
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
        let mut client = Client { updates: Some(updates), membership: None };
        client.send(initial);
        self.clients.insert(id, client);
    }

    async fn disconnect(&mut self, id: ClientId) {
        let Some(membership) = self.clients.remove(&id).and_then(|client| client.membership) else {
            return;
        };
        // Once started, a lobby socket can close as the client switches to gameplay. Its
        // reservation or gameplay connection still owns the membership until it goes away.
        if self.rooms.get(&membership.room).is_some_and(|room| !room.started()) {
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

    async fn request(&mut self, state: &Shared, client: ClientId, request: Request) -> Result<(), &'static str> {
        match request {
            Request::List => {
                let list = self.room_list();
                self.clients.get_mut(&client).unwrap().send(list);
            }
            Request::Create { name, player, capacity, config } => self.create(state, client, name, player, capacity, config)?,
            Request::Join { id, player, spectator } => self.join(state, client, &id, player, spectator)?,
            Request::Ready { ready } => self.ready(client, ready)?,
            Request::Start => self.start(state, client)?,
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
        capacity: usize,
        mut config: MatchConfig,
    ) -> Result<(), &'static str> {
        if self.clients[&client].membership.is_some() {
            return Err("Leave your current room first");
        }
        let name = checked_name(name)?;
        let player = checked_name(player)?;
        config.player_name = player.clone();
        if !config.is_valid() || config.ai_count.checked_add(1) != Some(capacity) {
            return Err("Invalid match configuration or room capacity");
        }
        let id = state.allocate_id();
        let mut host = Member::waiting(client, player, false);
        host.ready = true;
        self.rooms.insert(id, Room {
            name,
            capacity,
            host: Some(id),
            members: BTreeMap::from([(id, host)]),
            phase: Phase::Waiting(config),
        });
        self.enter(client, Membership { room: id, member: id });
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
            if room.members.len() - room.players() >= MAX_SPECTATORS {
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
            self.send(client, Reply::Started { ticket });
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
        let Membership { room: id, member: host } = self.membership(client)?;
        let room = &self.rooms[&id];
        if room.started() {
            return Err("Match already started");
        }
        if room.host != Some(host) {
            return Err("Only the host can start the match");
        }
        if room.members.values().any(|member| !member.spectator && !member.ready) {
            return Err("All pilots must be ready");
        }
        let mut next_guest_seat: ShipId = 1;
        let mut reservations = Vec::with_capacity(room.members.len());
        for (&member, entry) in &room.members {
            let seat = if entry.spectator {
                None
            } else if member == host {
                Some(0)
            } else {
                let seat = next_guest_seat;
                next_guest_seat += 1;
                Some(seat)
            };
            reservations.push((member, Reservation::new(seat)?));
        }
        let mut room = self.rooms.remove(&id).unwrap();
        let Phase::Waiting(mut config) = room.phase else { unreachable!() };
        // A waiting-room host may have left; the successor gets the starting ship and identity.
        config.player_name.clone_from(&room.members[&host].name);
        let game = Arc::new(GameSession::new(Some(Match::new_room(id, config, host))));
        for (member, reservation) in reservations {
            room.members.get_mut(&member).unwrap().state = MemberState::Reserved(reservation);
        }
        room.phase = Phase::Started(Arc::clone(&game));
        self.rooms.insert(id, room);
        self.broadcast_rooms();
        for (&member, entry) in &self.rooms[&id].members {
            if let (MemberState::Reserved(reservation), Some(client)) =
                (&entry.state, self.clients.get_mut(&entry.client))
            {
                client.send(encode(Reply::Started {
                    ticket: reservation.ticket(Membership { room: id, member }),
                }));
            }
        }
        let state = Arc::clone(state);
        tokio::spawn(async move {
            game.run_clock(&state.metrics, false).await;
            let mut lobby = state.lobby.lock().await;
            if lobby.remove_room(id) {
                lobby.broadcast_rooms();
            }
        });
        Ok(())
    }

    pub async fn admit(&mut self, ticket: &str, color: String) -> Result<Admission, &'static str> {
        const INVALID: &str = "Invalid or expired gameplay ticket";
        let (Membership { room, member }, secret) = Reservation::parse(ticket).ok_or(INVALID)?;
        let entry = self.rooms.get_mut(&room).ok_or(INVALID)?;
        let Phase::Started(session) = &entry.phase else { return Err(INVALID) };
        let entry = entry.members.get_mut(&member).ok_or(INVALID)?;
        let MemberState::Reserved(reservation) = &entry.state else { return Err(INVALID) };
        if reservation.secret != secret || reservation.expires <= Instant::now() {
            return Err(INVALID);
        }
        let mut slot = session.game.lock().await;
        GameSession::expire(&mut slot);
        let game = slot.as_mut().ok_or(INVALID)?;
        let identity = reservation.seat.filter(|&seat| seat != 0).map(|_| (entry.name.clone(), color));
        let was_empty = game.client_count() == 0;
        let (ship, host) = game.join_room(member, reservation.seat, identity);
        entry.state = MemberState::Playing;
        if was_empty {
            session.changed.notify_one();
        }
        Ok(Admission { id: member, room: Some(room), game: Arc::clone(session), ship, host })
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
        let Some(room) = self.rooms.get_mut(&id) else { return false };
        let Some(entry) = room.members.remove(&member) else { return false };
        clear_membership(&mut self.clients, entry.client, membership);
        let host_changed = room.host == Some(member);
        if host_changed {
            room.host = room.next_host();
            if let Some(host) = room.host {
                room.members.get_mut(&host).unwrap().ready = true;
            }
        }
        let remove = match &room.phase {
            Phase::Waiting(_) => room.host.is_none(),
            Phase::Started(session) => {
                let mut slot = session.game.lock().await;
                if let Some(game) = slot.as_mut() {
                    game.leave(member);
                    if host_changed {
                        game.set_room_host(room.host);
                    }
                    if room.members.is_empty() && game.terminal.is_none() {
                        *slot = None;
                    }
                }
                if slot.as_ref().is_none_or(|game| game.client_count() == 0) {
                    session.changed.notify_one();
                }
                slot.is_none()
            }
        };
        if remove {
            self.remove_room(id);
        }
        true
    }

    fn remove_room(&mut self, id: RoomId) -> bool {
        let Some(room) = self.rooms.remove(&id) else { return false };
        for (member, entry) in room.members {
            clear_membership(&mut self.clients, entry.client, Membership { room: id, member });
        }
        true
    }

    pub async fn expire_reservations(&mut self) {
        let now = Instant::now();
        let expired: Vec<_> = self.rooms.iter().filter(|(_, entry)| entry.started()).flat_map(|(&room, entry)| {
            entry.members.iter().filter_map(move |(&member, entry)| {
                matches!(&entry.state, MemberState::Reserved(reservation) if reservation.expires <= now)
                    .then_some(Membership { room, member })
            })
        }).collect();
        let mut changed_room = None;
        for membership in expired {
            if changed_room != Some(membership.room) {
                if let Some(room) = changed_room.filter(|room| self.rooms.contains_key(room)) {
                    self.send_room(room);
                }
                changed_room = Some(membership.room);
            }
            self.remove_member(membership).await;
        }
        if let Some(room) = changed_room {
            if self.rooms.contains_key(&room) {
                self.send_room(room);
            }
            self.broadcast_rooms();
        }
    }

    pub fn client_count(&self) -> usize {
        self.rooms.values().flat_map(|room| room.members.values())
            .filter(|member| matches!(member.state, MemberState::Playing)).count()
    }

    fn send(&mut self, id: ClientId, reply: Reply<'_>) {
        if let Some(client) = self.clients.get_mut(&id) {
            client.send(encode(reply));
        }
    }

    fn send_room(&mut self, id: RoomId) {
        let room = &self.rooms[&id];
        let room_id = id.to_string();
        let host = room.host.as_ref().map(ToString::to_string).unwrap_or_default();
        let members: Vec<_> = room.members.iter().map(|(&member, entry)| MemberSummary {
            id: member.to_string(),
            name: &entry.name,
            ready: entry.ready,
            spectator: entry.spectator,
        }).collect();
        for ((_, entry), member) in room.members.iter().zip(&members) {
            if let Some(client) = self.clients.get_mut(&entry.client) {
                client.send(encode(Reply::Room {
                    id: &room_id,
                    name: &room.name,
                    member: &member.id,
                    host: &host,
                    members: &members,
                }));
            }
        }
    }

    fn room_list(&self) -> Message {
        encode(Reply::Rooms {
            rooms: self.rooms.iter().map(|(&id, room)| RoomSummary {
                id: id.to_string(),
                name: &room.name,
                players: room.players(),
                capacity: room.capacity,
                started: room.started(),
            }).collect(),
        })
    }

    fn broadcast_rooms(&mut self) {
        let list = self.room_list();
        for client in self.clients.values_mut() {
            client.send(list.clone());
        }
    }
}

fn clear_membership(clients: &mut BTreeMap<ClientId, Client>, id: ClientId, membership: Membership) {
    if let Some(client) = clients.get_mut(&id) {
        if client.membership == Some(membership) {
            client.membership = None;
        }
    }
}

fn checked_name(name: String) -> Result<String, &'static str> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_NAME_CHARS || trimmed.chars().any(char::is_control) {
        return Err("Names must have 1–80 characters and no control characters");
    }
    if trimmed.len() == name.len() { Ok(name) } else { Ok(trimmed.to_owned()) }
}

fn encode(reply: Reply<'_>) -> Message {
    Message::Text(serde_json::to_string(&reply).unwrap().into())
}

pub(crate) async fn handler(ws: WebSocketUpgrade, State(state): State<Shared>) -> impl IntoResponse {
    ws.max_message_size(8 * 1024).on_upgrade(move |socket| serve(socket, state))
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
