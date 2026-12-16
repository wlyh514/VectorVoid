use prost::bytes::Bytes;
use std::{collections::BTreeMap, time::Duration};
use tokio::time::Instant;
use vv_core::{Command, MatchConfig, PlayerView, RecordedMatch, ShipId, ViewHistory};
use vv_server::{
    sampling::ViewSampler,
    wire::{self, inspect_target},
    StreamState,
};

const FINISHED_GRACE: Duration = Duration::from_secs(15);
const MAX_SPECTATORS: usize = 16;

type PeerId = u64;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Role {
    Pilot(ShipId),
    Spectator,
}

impl Role {
    fn anchor(self) -> ShipId {
        match self {
            Self::Pilot(id) => id,
            Self::Spectator => 0,
        }
    }
}

#[derive(Clone, Copy)]
enum Inspection {
    Map(ShipId),
    Civ(ShipId),
}

struct Peer {
    role: Role,
    inspection: Inspection,
}

pub struct Terminal {
    pub expires_at: Instant,
    recording: Bytes,
}

pub struct Match {
    pub id: PeerId,
    pub epoch: u32,
    pub game: RecordedMatch,
    pub terminal: Option<Terminal>,
    peers: BTreeMap<PeerId, Peer>,
}

impl Match {
    pub fn new(id: PeerId, config: MatchConfig) -> Self {
        let mut game = RecordedMatch::new(config);
        game.set_ship_controller(0, false);
        Self {
            id,
            epoch: 1,
            game,
            terminal: None,
            peers: BTreeMap::new(),
        }
    }

    pub fn client_count(&self) -> usize {
        self.peers.len()
    }

    fn is_host(&self, id: PeerId) -> bool {
        self.terminal.is_none()
            && self.peers.first_key_value().is_some_and(|(&host, _)| id == host)
    }

    fn is_active(&self, id: ShipId) -> bool {
        let ship = &self.game.world().physics[id as usize];
        ship.alive && !ship.extracted
    }

    pub fn join(
        &mut self,
        id: PeerId,
        spectator: bool,
        identity: Option<(String, String)>,
    ) -> Result<(ShipId, bool), &'static str> {
        // Completed matches accept reconnects for recording delivery, never for pilot seats.
        let role = if spectator || self.terminal.is_some() {
            if self.peers.values().filter(|peer| peer.role == Role::Spectator).count() >= MAX_SPECTATORS {
                return Err("Spectator limit reached");
            }
            Role::Spectator
        } else {
            let ship = self.game.world().metas.iter().map(|meta| meta.id).find(|&ship| {
                self.is_active(ship) && !self.peers.values().any(|peer| peer.role == Role::Pilot(ship))
            }).ok_or("Match full")?;
            self.game.set_ship_controller(ship, true);
            if let Some((name, color)) = identity {
                self.game.set_ship_identity(ship, name, color);
            }
            Role::Pilot(ship)
        };
        self.peers.insert(id, Peer { role, inspection: Inspection::Map(0) });
        Ok((role.anchor(), self.is_host(id)))
    }

    pub fn leave(&mut self, id: PeerId) {
        if let Some(Peer { role: Role::Pilot(ship), .. }) = self.peers.remove(&id) {
            if self.terminal.is_none() {
                self.game.set_ship_controller(ship, false);
            }
        }
    }

    pub fn reset(&mut self, id: PeerId, mut config: MatchConfig) -> bool {
        if !self.is_host(id) || self.terminal.is_some() {
            return false;
        }
        // A reset keeps occupied pilot seats, even if the new configuration asks for fewer slots.
        for peer in self.peers.values() {
            if let Role::Pilot(ship) = peer.role {
                config.ai_count = config.ai_count.max(ship as usize);
            }
        }
        let mut next = RecordedMatch::new(config);
        next.set_ship_controller(0, false);
        for (&client, peer) in &mut self.peers {
            peer.inspection = Inspection::Map(0);
            if let Role::Pilot(ship) = peer.role {
                next.set_ship_controller(ship, true);
                let meta = &self.game.world().metas[ship as usize];
                let identity = if client == id { &next.world().metas[0] } else { meta };
                next.set_ship_identity(ship, identity.name.clone(), identity.color.clone());
            }
        }
        self.game = next;
        self.epoch = self.epoch.wrapping_add(1);
        true
    }

    fn can_inspect(&self, role: Role) -> bool {
        match role {
            Role::Pilot(ship) => !self.is_active(ship),
            Role::Spectator => true,
        }
    }

    pub fn inspect(&mut self, id: PeerId, target: wire::InspectTarget) {
        let Some(peer) = self.peers.get(&id) else { return };
        if !self.can_inspect(peer.role) {
            return;
        }
        let civ_count = self.game.world().metas.len();
        let inspection = match target.kind {
            Some(inspect_target::Kind::Map(_)) => {
                let focus = target.map_focus.unwrap_or(0) as usize;
                if focus >= civ_count {
                    return;
                }
                Inspection::Map(focus as ShipId)
            }
            Some(inspect_target::Kind::Civ(civ)) if (civ as usize) < civ_count => {
                Inspection::Civ(civ as ShipId)
            }
            _ => return,
        };
        self.peers.get_mut(&id).unwrap().inspection = inspection;
    }

    /// Returns whether the authoritative clock should be re-anchored.
    pub fn command(&mut self, id: PeerId, command: Command) -> bool {
        let Some(peer) = self.peers.get(&id) else { return false };
        if self.terminal.is_some() {
            return false;
        }
        let clock = matches!(command, Command::SetPaused { .. } | Command::SetGameSpeed { .. });
        if clock {
            if !self.is_host(id) {
                return false;
            }
        } else if !matches!(peer.role, Role::Pilot(ship) if self.is_active(ship)) {
            return false;
        }
        self.game.apply_command(peer.role.anchor(), command);
        clock
    }

    pub fn step(&mut self, steps: u32) -> u64 {
        let before = self.game.world().tick;
        self.game.step_ticks(steps);
        if self.game.world().is_finished() {
            self.terminal = Some(Terminal {
                expires_at: Instant::now() + FINISHED_GRACE,
                recording: self.game.recording_bytes().map_or_else(Bytes::new, Bytes::from),
            });
        }
        self.game.world().tick - before
    }

    pub fn sample(
        &self,
        id: PeerId,
        sampler: &mut ViewSampler,
        stream: &StreamState,
        send_recording: bool,
        resync: bool,
    ) -> Option<(u32, PlayerView, wire::Viewer, Bytes, Option<ViewHistory>)> {
        let peer = self.peers.get(&id)?;
        let inspect = self.can_inspect(peer.role).then_some(peer.inspection);
        let world = self.game.world();
        let (view, wire_inspect, hist_target, map_focus) = match inspect {
            Some(Inspection::Map(focus)) => (
                world.build_map_inspector_view(focus),
                Some(wire::InspectTarget {
                    kind: Some(inspect_target::Kind::Map(wire::Empty {})),
                    map_focus: (focus != 0).then_some(focus.into()),
                }),
                None,
                focus,
            ),
            Some(Inspection::Civ(ship)) => (
                world.build_inspector_view(Some(ship)),
                Some(wire::InspectTarget {
                    kind: Some(inspect_target::Kind::Civ(ship.into())),
                    map_focus: None,
                }),
                Some(ship),
                ship,
            ),
            None => (
                sampler.sample(world, self.epoch, peer.role.anchor()),
                None,
                Some(peer.role.anchor()),
                peer.role.anchor(),
            ),
        };
        let viewer = wire::Viewer {
            inspect: wire_inspect,
            host: self.is_host(id),
        };
        let recording = if send_recording {
            self.terminal.as_ref().map(|terminal| terminal.recording.clone()).unwrap_or_default()
        } else {
            Bytes::new()
        };
        let history = stream
            .will_send_snapshot(self.epoch, &viewer, !recording.is_empty(), resync)
            .then(|| world.build_view_history(hist_target, map_focus));
        Some((self.epoch, view, viewer, recording, history))
    }
}
