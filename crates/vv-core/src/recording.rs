use std::fmt;

use serde::{Deserialize, Serialize};

use crate::protocol::MAX_IDENTITY_BYTES;
use crate::world::{
    DEFAULT_YEARS_PER_SECOND, MAP_HALF_SIZE, MAX_AI_COUNT, MAX_GATE_COUNT, MAX_MAP_HALF_SIZE,
    MAX_PLANET_RARITY, MAX_PULSAR_COUNT, MAX_STAR_DENSITY, MAX_WALL_CLOSE_SPEED,
    MAX_YEARS_PER_SECOND, MIN_AI_COUNT, MIN_GATE_COUNT, MIN_MAP_HALF_SIZE, MIN_PLANET_RARITY,
    MIN_STAR_DENSITY, MIN_YEARS_PER_SECOND, WALL_CLOSE_SPEED,
};
use crate::{Command, GameWorld, MatchConfig, RouteStop, ShipId};

const FORMAT_VERSION: u32 = 2;
// Playback ticks cross the WASM/JavaScript boundary as exact integers.
const MAX_SAFE_TICK: u64 = (1 << 53) - 1;
const MAX_COMMAND_ITEMS: usize = 256;
const MAX_CONTROL_VALUE: f64 = 1e9;
const MAX_CHECKPOINT_INTERVALS: u64 = 64;
const MIN_CHECKPOINT_INTERVAL: u64 = 15 * 60;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Recording {
    version: u32,
    config: MatchConfig,
    end_tick: u64,
    inputs: Vec<TimedInput>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct TimedInput {
    /// The input was applied after completing this tick and before stepping the next.
    tick: u64,
    ship_id: ShipId,
    action: Action,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Command { command: Command },
    Identity { name: String, color: String },
    Controller { is_human: bool },
}

impl Action {
    fn apply(&self, world: &mut GameWorld, id: ShipId) {
        match self {
            Self::Command { command } => world.apply_command(id, command.clone()),
            Self::Identity { name, color } => {
                let meta = &mut world.metas[id as usize];
                meta.name.clone_from(name);
                meta.color.clone_from(color);
            }
            Self::Controller { is_human } => {
                let meta = &mut world.metas[id as usize];
                meta.is_human = *is_human;
                meta.personality = (!*is_human).then(|| GameWorld::ai_personality(id));
            }
        }
    }
}

/// A live world whose external inputs are captured at their authoritative tick.
/// Callers must authorize inputs; the same setters are available to both adapters.
/// Internally generated AI decisions are reproduced from the seed, not recorded.
pub struct RecordedMatch {
    world: GameWorld,
    recording: Recording,
}

impl RecordedMatch {
    pub fn new(config: MatchConfig) -> Self {
        let config = normalize_config(config);
        let world = GameWorld::new(config.clone());
        Self {
            world,
            recording: Recording {
                version: FORMAT_VERSION,
                config,
                end_tick: 0,
                inputs: Vec::new(),
            },
        }
    }

    pub fn world(&self) -> &GameWorld {
        &self.world
    }

    pub fn step_ticks(&mut self, ticks: u32) {
        self.world.step_ticks(ticks);
        self.recording.end_tick = self.world.tick;
    }

    pub fn apply_command(&mut self, ship_id: ShipId, command: Command) {
        if valid_command(&self.world, &command) {
            self.apply(ship_id, Action::Command { command });
        }
    }

    /// Returning a ship to AI restores its roster personality without changing its name or color.
    pub fn set_ship_controller(&mut self, ship_id: ShipId, is_human: bool) {
        if self.world.metas.get(ship_id as usize).is_some_and(|meta| meta.is_human != is_human) {
            self.apply(ship_id, Action::Controller { is_human });
        }
    }

    pub fn set_ship_identity(&mut self, ship_id: ShipId, mut name: String, mut color: String) {
        truncate_identity(&mut name);
        truncate_identity(&mut color);
        if self.world.metas.get(ship_id as usize).is_some_and(|meta| {
            meta.name != name || meta.color != color
        }) {
            self.apply(ship_id, Action::Identity { name, color });
        }
    }

    fn apply(&mut self, ship_id: ShipId, action: Action) {
        if ship_id as usize >= self.world.metas.len() || self.world.is_finished() {
            return;
        }
        action.apply(&mut self.world, ship_id);
        self.recording.inputs.push(TimedInput {
            tick: self.world.tick,
            ship_id,
            action,
        });
    }

    /// Serialize a finished match. Live matches do not yet have a recording to export.
    pub fn recording_bytes(&self) -> Option<Vec<u8>> {
        if !self.world.is_finished() || self.recording.end_tick > MAX_SAFE_TICK {
            return None;
        }
        serde_json::to_vec(&self.recording).ok()
    }
}

#[derive(Debug)]
pub enum RecordingError {
    InvalidFormat(serde_json::Error),
    UnsupportedVersion(u32),
    InvalidConfig,
    InvalidTimeline,
    InvalidInput(usize),
}

impl fmt::Display for RecordingError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidFormat(error) => write!(formatter, "invalid recording: {error}"),
            Self::UnsupportedVersion(version) => write!(formatter, "unsupported recording version {version}"),
            Self::InvalidConfig => formatter.write_str("invalid recording match configuration"),
            Self::InvalidTimeline => formatter.write_str("invalid recording tick extent or order"),
            Self::InvalidInput(index) => write!(formatter, "invalid recording input at index {index}"),
        }
    }
}

impl std::error::Error for RecordingError {}

/// Deterministic playback starts at tick zero and consumes only recorded inputs.
/// Checkpoints are built lazily as ticks are replayed, never trusted from a file.
pub struct Playback {
    recording: Recording,
    cursor: Cursor,
    checkpoints: Vec<Cursor>,
    checkpoint_interval: u64,
}

#[derive(Clone)]
struct Cursor {
    world: GameWorld,
    next_input: usize,
}

impl Cursor {
    fn apply_inputs(&mut self, inputs: &[TimedInput]) {
        while let Some(input) = inputs.get(self.next_input) {
            if input.tick != self.world.tick {
                break;
            }
            input.action.apply(&mut self.world, input.ship_id);
            self.next_input += 1;
        }
    }
}

impl Playback {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, RecordingError> {
        let recording: Recording = serde_json::from_slice(bytes).map_err(RecordingError::InvalidFormat)?;
        if recording.version != FORMAT_VERSION {
            return Err(RecordingError::UnsupportedVersion(recording.version));
        }
        if !recording.config.is_valid() {
            return Err(RecordingError::InvalidConfig);
        }
        if recording.end_tick == 0 || recording.end_tick > MAX_SAFE_TICK {
            return Err(RecordingError::InvalidTimeline);
        }
        let world = GameWorld::new(recording.config.clone());
        validate_inputs(&recording, &world)?;
        let mut cursor = Cursor { world, next_input: 0 };
        cursor.apply_inputs(&recording.inputs);
        let checkpoint_interval = recording.end_tick.div_ceil(MAX_CHECKPOINT_INTERVALS)
            .max(MIN_CHECKPOINT_INTERVAL);
        let checkpoints = vec![cursor.clone()];
        Ok(Self { recording, cursor, checkpoints, checkpoint_interval })
    }

    pub fn world(&self) -> &GameWorld {
        &self.cursor.world
    }

    pub fn end_tick(&self) -> u64 {
        self.recording.end_tick
    }

    pub fn step_ticks(&mut self, ticks: u32) {
        self.seek(self.world().tick.saturating_add(u64::from(ticks)));
    }

    pub fn seek(&mut self, tick: u64) {
        loop {
            self.seek_toward(tick, u32::MAX);
            if self.world().tick == tick.min(self.end_tick()) {
                break;
            }
        }
    }

    /// Restore the nearest useful checkpoint, then run at most `budget` simulation ticks.
    /// Apply all inputs at a reached tick, even if they arrived during a pause there.
    pub fn seek_toward(&mut self, tick: u64, budget: u32) {
        let target = tick.min(self.end_tick());
        let current = self.world().tick;
        if target < current || target / self.checkpoint_interval > current / self.checkpoint_interval {
            let after = self.checkpoints.partition_point(|entry| entry.world.tick <= target);
            let checkpoint = &self.checkpoints[after - 1];
            if target < current || checkpoint.world.tick > current {
                self.cursor = checkpoint.clone();
            }
        }
        let stop = target.min(self.world().tick + u64::from(budget));
        while self.world().tick < stop {
            let current = self.world().tick;
            let next_checkpoint = (current / self.checkpoint_interval + 1) * self.checkpoint_interval;
            let next_input = self.recording.inputs.get(self.cursor.next_input).map_or(stop, |e| e.tick);
            let next = stop.min(next_checkpoint).min(next_input);
            self.cursor.world.step_ticks((next - current) as u32);
            if self.world().is_finished() {
                // A forged extent must not keep replay trying to step a frozen world.
                self.recording.end_tick = self.world().tick;
                break;
            }
            self.cursor.apply_inputs(&self.recording.inputs);
            if next == next_checkpoint && self.checkpoints.last().unwrap().world.tick < next {
                self.checkpoints.push(self.cursor.clone());
            }
        }
    }
}

fn validate_inputs(recording: &Recording, world: &GameWorld) -> Result<(), RecordingError> {
    let mut last_tick = 0;
    let mut paused = false;
    for (index, input) in recording.inputs.iter().enumerate() {
        if input.tick < last_tick || input.tick >= recording.end_tick || (paused && input.tick > last_tick) {
            return Err(RecordingError::InvalidTimeline);
        }
        if input.ship_id as usize >= world.metas.len() {
            return Err(RecordingError::InvalidInput(index));
        }
        match &input.action {
            Action::Command { command } => {
                if !valid_command(world, command) {
                    return Err(RecordingError::InvalidInput(index));
                }
                if let Command::SetPaused { paused: next } = command {
                    paused = *next;
                }
            }
            Action::Identity { name, color } if !valid_identity(name, color) => {
                return Err(RecordingError::InvalidInput(index));
            }
            _ => {}
        }
        last_tick = input.tick;
    }
    if paused {
        // A live match could not have advanced to its end tick while paused.
        return Err(RecordingError::InvalidTimeline);
    }
    Ok(())
}

fn valid_identity(name: &str, color: &str) -> bool {
    name.len() <= MAX_IDENTITY_BYTES && color.len() <= MAX_IDENTITY_BYTES
}

fn truncate_identity(value: &mut String) {
    if value.len() > MAX_IDENTITY_BYTES {
        let mut end = MAX_IDENTITY_BYTES;
        while !value.is_char_boundary(end) {
            end -= 1;
        }
        value.truncate(end);
    }
}

fn normalize_config(mut config: MatchConfig) -> MatchConfig {
    // Keep the effective setup used by the simulation, not unclamped adapter inputs.
    let normalize = |value: f64, min: f64, max: f64, default: f64| {
        if value.is_nan() { default } else { value.clamp(min, max) }
    };
    config.ai_count = config.ai_count.clamp(MIN_AI_COUNT, MAX_AI_COUNT);
    config.map_half_size = normalize(config.map_half_size, MIN_MAP_HALF_SIZE, MAX_MAP_HALF_SIZE, MAP_HALF_SIZE);
    config.star_density = normalize(config.star_density, MIN_STAR_DENSITY, MAX_STAR_DENSITY, 1.0);
    config.planet_rarity = normalize(config.planet_rarity, MIN_PLANET_RARITY, MAX_PLANET_RARITY, 1.0);
    config.pulsar_count = config.pulsar_count.min(MAX_PULSAR_COUNT);
    config.gate_count = config.gate_count.clamp(MIN_GATE_COUNT, MAX_GATE_COUNT);
    config.wall_close_speed = normalize(config.wall_close_speed, 0.0, MAX_WALL_CLOSE_SPEED, WALL_CLOSE_SPEED);
    config.years_per_second = normalize(config.years_per_second, MIN_YEARS_PER_SECOND, MAX_YEARS_PER_SECOND, DEFAULT_YEARS_PER_SECOND);
    config.research_progress_multiplier = config.effective_research_progress_multiplier();
    truncate_identity(&mut config.player_name);
    truncate_identity(&mut config.player_color);
    config
}

fn valid_command(world: &GameWorld, command: &Command) -> bool {
    let number = |value: f64| value.abs() <= MAX_CONTROL_VALUE;
    let ship = |id: ShipId| (id as usize) < world.metas.len();
    let valid_stop = |stop: &RouteStop| match *stop {
        RouteStop::Waypoint { x, y } => number(x) && number(y),
        RouteStop::OrbitStar { star_id, radius, .. } => {
            (star_id as usize) < world.galaxy.stars.len() && number(radius)
        }
        RouteStop::OrbitPlanet { planet_id, radius, .. } => {
            (planet_id as usize) < world.galaxy.planets.len() && number(radius)
        }
        RouteStop::DockGate { gate_id } => (gate_id as usize) < world.galaxy.gates.len(),
        RouteStop::FollowShip { target_id, stand_off } => ship(target_id) && number(stand_off),
        // Dynamic debris IDs may legitimately refer to a field that has since been salvaged.
        RouteStop::LootDebris { .. } => true,
        RouteStop::EnterWormhole { wormhole_id } => {
            (wormhole_id as usize) < world.galaxy.wormholes.len()
        }
    };
    match command {
        Command::SetRoute { stops } => stops.len() <= MAX_COMMAND_ITEMS && stops.iter().all(valid_stop),
        Command::PushRouteStop { stop } => valid_stop(stop),
        Command::SetTargetShip { target_id } => target_id.is_none_or(ship),
        // Dynamic non-civ entity IDs may legitimately refer to an entity that has since been destroyed or respawned.
        Command::SetTargetEntity { .. } => true,
        Command::SetManualThrust { x, y } => number(*x) && number(*y),
        Command::LaunchTorpedo { vx, vy } => number(*vx) && number(*vy),
        Command::Teleport { x, y } | Command::SpawnBlackhole { x, y } => number(*x) && number(*y),
        Command::StartSpecialProject { .. } | Command::CancelSpecialProject => true,
        Command::SetCruiseSpeed { speed } | Command::SetGameSpeed { speed } => number(*speed),
        Command::SetActivePopRatio { ratio } => number(*ratio),
        Command::SetResearchProjects { projects } => projects.len() <= MAX_COMMAND_ITEMS,
        Command::SetDebrisSalvageOrder { order, .. } => order.len() <= MAX_COMMAND_ITEMS,
        Command::CutThrust
        | Command::ClearRoute
        | Command::EquipModule { .. }
        | Command::UnequipSlot { .. }
        | Command::SetSlotMode { .. }
        | Command::SetAutoEquip { .. }
        | Command::QueueFactory { .. }
        | Command::DismantleModule { .. }
        | Command::CancelFactoryQueue { .. }
        | Command::SetAutoEngage { .. }
        | Command::SetPaused { .. } => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, to_value, to_vec, Value};

    fn small_config() -> MatchConfig {
        MatchConfig {
            ai_count: MIN_AI_COUNT,
            map_half_size: MIN_MAP_HALF_SIZE,
            wall_close_speed: MAX_WALL_CLOSE_SPEED,
            pulsar_count: 0,
            ..MatchConfig::default()
        }
    }

    fn views(world: &GameWorld) -> [Value; 3] {
        [None, Some(0), Some(1)].map(|target| to_value(world.build_inspector_view(target)).unwrap())
    }

    #[test]
    fn finished_recording_replays_inputs_controller_changes_and_exact_tick_boundaries() {
        let mut live = RecordedMatch::new(small_config());
        let starter_routes = [live.world().navs[0].route.clone(), live.world().navs[1].route.clone()];
        assert!(live.recording_bytes().is_none());

        live.set_ship_controller(1, true);
        live.set_ship_identity(1, "Guest".into(), "#ace000".into());
        live.apply_command(1, Command::SetActivePopRatio { ratio: 0.42 });
        let initial = views(live.world());
        live.step_ticks(29);
        let before_inputs = views(live.world());

        // External inputs at tick 29 must apply before the AI decision at tick 30.
        live.apply_command(0, Command::SetPaused { paused: true });
        live.apply_command(1, Command::SetActivePopRatio { ratio: 0.11 });
        live.step_ticks(50);
        assert_eq!(live.world().tick, 29);
        live.set_ship_controller(1, false);
        live.set_ship_identity(1, "Reclaimed".into(), "#fed000".into());
        live.apply_command(1, Command::SetActivePopRatio { ratio: 0.37 });
        live.apply_command(0, Command::SetGameSpeed { speed: 1.712987654321789 });
        live.apply_command(0, Command::SetPaused { paused: false });
        let after_inputs = views(live.world());
        assert_eq!(live.world().economies[1].active_ratio, 0.37);
        live.step_ticks(1);
        let after_ai = views(live.world());
        assert_eq!(live.world().tick, 30);
        live.step_ticks(1);

        live.set_ship_controller(1, true);
        live.set_ship_identity(1, "Returned".into(), "#ad0000".into());
        for (id, stops) in starter_routes.into_iter().enumerate() {
            live.apply_command(id as ShipId, Command::SetRoute { stops });
        }
        live.step_ticks(870);
        let after_first_checkpoint = views(live.world());
        assert_eq!(live.world().tick, 901);
        live.step_ticks(12_000);
        assert!(live.world().is_finished());
        let final_tick = live.world().tick;
        let terminal = views(live.world());
        live.set_ship_identity(1, "Too late".into(), "#000".into());
        live.step_ticks(60);
        assert_eq!(views(live.world()), terminal);

        let mut replay = Playback::from_bytes(&live.recording_bytes().unwrap()).unwrap();
        assert_eq!(replay.end_tick(), final_tick);
        assert_eq!(replay.world().tick, 0);
        assert_eq!(views(replay.world()), initial);
        replay.seek_toward(29, 7);
        assert_eq!(replay.world().tick, 7);
        replay.seek(28);
        assert_eq!(replay.world().metas[1].name, "Guest");
        // The snapshot just before applying tick 29's inputs is not a replay position.
        replay.step_ticks(1);
        assert_ne!(views(replay.world()), before_inputs);
        assert_eq!(views(replay.world()), after_inputs);
        assert!(!replay.world().metas[1].is_human);
        replay.step_ticks(1);
        assert_eq!(replay.world().tick, 30);
        assert_eq!(views(replay.world()), after_ai);
        replay.step_ticks(1);
        assert!(replay.world().metas[1].is_human);
        assert_eq!(replay.world().metas[1].name, "Returned");
        assert_eq!(replay.world().tick, 31);
        replay.seek(u64::MAX);
        assert_eq!(replay.world().tick, final_tick);
        assert_eq!(views(replay.world()), terminal);
        replay.seek_toward(901, 1);
        assert_eq!(replay.world().tick, 901);
        assert_eq!(views(replay.world()), after_first_checkpoint);
        replay.seek(0);
        assert_eq!(views(replay.world()), initial);
    }

    #[test]
    fn playback_rejects_incompatible_config_and_malformed_timeline() {
        let command = json!({"kind": "command", "command": {"type": "cut_thrust"}});
        let event = |tick: u64, ship_id: ShipId, action: &Value| {
            json!({"tick": tick, "ship_id": ship_id, "action": action})
        };
        let file = |inputs: Value| json!({
            "version": FORMAT_VERSION,
            "config": small_config(),
            "end_tick": 60,
            "inputs": inputs,
        });
        let load = |file: &Value| Playback::from_bytes(&to_vec(file).unwrap());

        let mut invalid = file(json!([]));
        invalid["config"]["map_half_size"] = json!(1e30);
        assert!(matches!(load(&invalid), Err(RecordingError::InvalidConfig)));
        invalid = file(json!([]));
        invalid["version"] = json!(FORMAT_VERSION + 1);
        assert!(matches!(load(&invalid), Err(RecordingError::UnsupportedVersion(_))));
        invalid = file(json!([]));
        invalid["end_tick"] = json!(MAX_SAFE_TICK + 1);
        assert!(matches!(load(&invalid), Err(RecordingError::InvalidTimeline)));
        assert!(matches!(
            load(&file(json!([event(20, 0, &command), event(19, 0, &command)]))),
            Err(RecordingError::InvalidTimeline)
        ));
        assert!(matches!(
            load(&file(json!([event(60, 0, &command)]))),
            Err(RecordingError::InvalidTimeline)
        ));
        assert!(matches!(
            load(&file(json!([event(1, 2, &command)]))),
            Err(RecordingError::InvalidInput(0))
        ));

        let bad_stop = json!({"kind": "command", "command": {
            "type": "push_route_stop",
            "stop": {"kind": "orbit_planet", "planet_id": u16::MAX, "radius": 200.0, "direction": 1},
        }});
        assert!(matches!(
            load(&file(json!([event(1, 0, &bad_stop)]))),
            Err(RecordingError::InvalidInput(0))
        ));
        let pause = json!({"kind": "command", "command": {"type": "set_paused", "paused": true}});
        assert!(matches!(
            load(&file(json!([event(1, 0, &pause), event(30, 0, &command)]))),
            Err(RecordingError::InvalidTimeline)
        ));
    }
}
