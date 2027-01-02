use crate::catalog::{
    BlueprintId, ResourcePool, SpecialProjectKind, SpecialRewardKind, TechId, TECH_COUNT,
};
use crate::combat::{CombatTracer, ProjectileKind, SalvageItemKind};
use crate::math::Vec2;
use crate::npc::{NonCivId, NonCivKind};
use crate::physics::RoutePreview;
use crate::ship::{
    DeathReason, EconomyRates, FacilityMode, FacilitySlot, ModuleItem, NavMode, RouteStop, ShipId,
    FACILITY_SLOTS,
};
use crate::world::{
    DeathWalls, DustCloud, GalaxyConfig, GateStatus, PlanetKind, ProjectHost, StarStyle,
    DEFAULT_YEARS_PER_SECOND, MAP_HALF_SIZE, MAX_AI_COUNT, MAX_GATE_COUNT, MAX_MAP_HALF_SIZE,
    MAX_PLANET_RARITY, MAX_PULSAR_COUNT, MAX_STAR_DENSITY, MAX_WALL_CLOSE_SPEED,
    MAX_YEARS_PER_SECOND, MIN_AI_COUNT, MIN_GATE_COUNT, MIN_MAP_HALF_SIZE, MIN_PLANET_RARITY,
    MIN_STAR_DENSITY, MIN_YEARS_PER_SECOND, WALL_CLOSE_SPEED,
};
use serde::{Deserialize, Serialize};

pub(crate) const MAX_IDENTITY_BYTES: usize = 1024;
const MIN_RESEARCH_PROGRESS_MULTIPLIER: f64 = 0.1;
const MAX_RESEARCH_PROGRESS_MULTIPLIER: f64 = 10.0;

fn default_map_half_size() -> f64 {
    MAP_HALF_SIZE
}
fn default_unit_scale() -> f64 {
    1.0
}
fn default_pulsar_count() -> usize {
    3
}
fn default_gate_count() -> usize {
    1
}
fn default_wall_close_speed() -> f64 {
    WALL_CLOSE_SPEED
}
fn default_years_per_second() -> f64 {
    DEFAULT_YEARS_PER_SECOND
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchConfig {
    pub seed: u64,
    pub player_name: String,
    pub player_color: String,
    pub ai_count: usize,
    #[serde(default = "default_map_half_size")]
    pub map_half_size: f64,
    #[serde(default = "default_unit_scale")]
    pub star_density: f64,
    #[serde(default = "default_unit_scale")]
    pub planet_rarity: f64,
    #[serde(default = "default_pulsar_count")]
    pub pulsar_count: usize,
    #[serde(default = "default_gate_count")]
    pub gate_count: usize,
    #[serde(default = "default_wall_close_speed")]
    pub wall_close_speed: f64,
    #[serde(default = "default_years_per_second")]
    pub years_per_second: f64,
    #[serde(default = "default_unit_scale")]
    pub research_progress_multiplier: f64,
}

impl MatchConfig {
    pub(crate) fn effective_research_progress_multiplier(&self) -> f64 {
        if self.research_progress_multiplier.is_nan() {
            default_unit_scale()
        } else {
            self.research_progress_multiplier.clamp(
                MIN_RESEARCH_PROGRESS_MULTIPLIER,
                MAX_RESEARCH_PROGRESS_MULTIPLIER,
            )
        }
    }

    /// Whether the setup can be used without clamping settings or truncating identities.
    pub fn is_valid(&self) -> bool {
        (MIN_AI_COUNT..=MAX_AI_COUNT).contains(&self.ai_count)
            && (MIN_MAP_HALF_SIZE..=MAX_MAP_HALF_SIZE).contains(&self.map_half_size)
            && (MIN_STAR_DENSITY..=MAX_STAR_DENSITY).contains(&self.star_density)
            && (MIN_PLANET_RARITY..=MAX_PLANET_RARITY).contains(&self.planet_rarity)
            && self.pulsar_count <= MAX_PULSAR_COUNT
            && (MIN_GATE_COUNT..=MAX_GATE_COUNT).contains(&self.gate_count)
            && (0.0..=MAX_WALL_CLOSE_SPEED).contains(&self.wall_close_speed)
            && (MIN_YEARS_PER_SECOND..=MAX_YEARS_PER_SECOND).contains(&self.years_per_second)
            && (MIN_RESEARCH_PROGRESS_MULTIPLIER..=MAX_RESEARCH_PROGRESS_MULTIPLIER)
                .contains(&self.research_progress_multiplier)
            && self.player_name.len() <= MAX_IDENTITY_BYTES
            && self.player_color.len() <= MAX_IDENTITY_BYTES
    }

    pub fn galaxy_config(&self) -> GalaxyConfig {
        GalaxyConfig {
            map_half_size: self.map_half_size,
            star_density: self.star_density,
            planet_rarity: self.planet_rarity,
            pulsar_count: self.pulsar_count,
            gate_count: self.gate_count,
            wall_close_speed: self.wall_close_speed,
        }
    }
}

impl Default for MatchConfig {
    fn default() -> Self {
        Self {
            seed: 42071,
            player_name: "Vanguard".to_string(),
            player_color: "#74e2f2".to_string(),
            ai_count: 12,
            map_half_size: MAP_HALF_SIZE,
            star_density: 1.0,
            planet_rarity: 1.0,
            pulsar_count: 3,
            gate_count: 1,
            wall_close_speed: WALL_CLOSE_SPEED,
            years_per_second: DEFAULT_YEARS_PER_SECOND,
            research_progress_multiplier: default_unit_scale(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    SetManualThrust {
        x: f64,
        y: f64,
    },
    CutThrust,
    SetCruiseSpeed {
        speed: f64,
    },
    SetRoute {
        stops: Vec<RouteStop>,
    },
    PushRouteStop {
        stop: RouteStop,
    },
    ClearRoute,
    SetActivePopRatio {
        ratio: f64,
    },
    EquipModule {
        slot_index: usize,
        item_id: u32,
    },
    UnequipSlot {
        slot_index: usize,
    },
    SetSlotMode {
        slot_index: usize,
        mode: FacilityMode,
    },
    SetAutoEquip {
        enabled: bool,
    },
    QueueFactory {
        blueprint: BlueprintId,
    },
    DismantleModule {
        item_id: u32,
    },
    CancelFactoryQueue {
        queue_index: usize,
    },
    SetDebrisSalvageOrder {
        debris_id: u32,
        order: Vec<u32>,
    },
    SetResearchProjects {
        projects: Vec<TechId>,
    },
    SetTargetShip {
        target_id: Option<ShipId>,
    },
    SetTargetEntity {
        target_id: Option<NonCivId>,
    },
    SetAutoEngage {
        enabled: bool,
    },
    /// Initial world velocity in km/year, limited by the launcher's aim radius.
    LaunchTorpedo {
        vx: f64,
        vy: f64,
    },
    Teleport {
        x: f64,
        y: f64,
    },
    SpawnBlackhole {
        x: f64,
        y: f64,
    },
    StartSpecialProject {
        project_id: u32,
    },
    CancelSpecialProject,
    SetPaused {
        paused: bool,
    },
    SetGameSpeed {
        speed: f64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum MatchState {
    Running,
    Paused,
    Extracted { winner_id: ShipId },
    Defeated { reason: DeathReason },
}

/// Structured game events (translatable on frontend via i18n keys + params).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GameEvent {
    TechCompleted {
        time: f64,
        tech: TechId,
    },
    ModuleBuilt {
        time: f64,
        blueprint: BlueprintId,
    },
    BiomassDepleted {
        time: f64,
    },
    GateActivated {
        time: f64,
        gate_name: String,
    },
    ShipDestroyed {
        time: f64,
        ship_name: String,
        reason: DeathReason,
    },
    ShipExtracted {
        time: f64,
        ship_name: String,
    },
    LootSalvaged {
        time: f64,
        blueprint: BlueprintId,
    },
    TechSalvaged {
        time: f64,
        tech: TechId,
    },
    ModuleDismantled {
        time: f64,
        blueprint: BlueprintId,
    },
    UnderAttack {
        time: f64,
        attacker_name: String,
        weapon: ProjectileKind,
    },
    WallWarning {
        time: f64,
    },
    SpecialProjectCompleted {
        time: f64,
        project_kind: SpecialProjectKind,
        reward: SpecialRewardKind,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StarView {
    pub id: u16,
    pub name: String,
    pub pos: Vec2,
    pub radius: f64,
    pub mu: f64,
    pub style: StarStyle,
    pub is_pulsar: bool,
    pub exposure_radius: f64,
    pub seed: u32,
    pub surveyed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanetView {
    pub id: u16,
    pub star_id: u16,
    pub name: String,
    pub kind: PlanetKind,
    pub pos: Vec2,
    pub radius: f64,
    pub orbit_range: f64,
    pub seed: u32,
    pub currently_visible: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WarpGateView {
    pub id: u8,
    pub name: String,
    pub pos: Vec2,
    /// None when outside sensor range (status hidden behind fog of war!).
    pub status: Option<GateStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WormholeView {
    pub id: u16,
    pub partner_id: u16,
    pub name: String,
    pub pos: Vec2,
    pub radius: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FactoryJobView {
    Build { blueprint: BlueprintId },
    Dismantle { item_id: u32, blueprint: BlueprintId },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OwnShipView {
    pub id: ShipId,
    pub name: String,
    pub color: String,
    pub pos: Vec2,
    pub vel: Vec2,
    pub thrust: Vec2,
    pub heading: f64,
    pub engine_power: f64,
    pub gravity: Vec2,
    pub drive_penalty: Vec2,
    pub net_accel: Vec2,
    pub alive: bool,
    pub extracted: bool,
    pub death_reason: Option<DeathReason>,
    pub hp: f64,
    pub max_hp: f64,
    pub taking_wall_damage: bool,
    pub sensor_range: f64,
    pub sensor_range_lv2: f64,
    pub resources: ResourcePool,
    pub caps: ResourcePool,
    pub population: f64,
    pub max_population: f64,
    pub active_ratio: f64,
    pub biomass_depleted: bool,
    pub slots: [FacilitySlot; FACILITY_SLOTS],
    pub weapon_cooldowns: [f64; FACILITY_SLOTS],
    pub inventory: Vec<ModuleItem>,
    pub auto_equip: bool,
    pub factory_queue: Vec<FactoryJobView>,
    pub factory_progress: f64,
    pub active_special_project: Option<u32>,
    pub rates: EconomyRates,
    pub completed_tech_mask: u32,
    pub tech_progress: [f64; TECH_COUNT],
    pub active_projects: Vec<TechId>,
    pub max_research_projects: usize,
    pub nav_mode: NavMode,
    pub cruise_speed: f64,
    pub route: Vec<RouteStop>,
    pub orbit_captured: bool,
    pub target_ship: Option<ShipId>,
    pub target_entity: Option<NonCivId>,
    pub auto_engage: bool,
    pub drone_jamming: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContactShipView {
    pub id: ShipId,
    pub name: String,
    pub color: String,
    pub pos: Vec2,
    pub vel: Vec2,
    pub heading: f64,
    pub engine_power: f64,
    pub hp: f64,
    pub max_hp: f64,
    pub drone_jamming: f64,
    pub exposed_by_pulsar: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NonCivEntityView {
    pub id: NonCivId,
    pub kind: NonCivKind,
    pub name: String,
    pub color: String,
    pub pos: Vec2,
    pub vel: Vec2,
    pub heading: f64,
    pub engine_power: f64,
    pub hp: f64,
    pub max_hp: f64,
    pub drone_jamming: f64,
    pub exposed_by_pulsar: bool,
    pub anchor_gate_id: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorpedoView {
    pub id: u32,
    pub owner: ShipId,
    pub is_friendly: bool,
    pub pos: Vec2,
    pub vel: Vec2,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SalvageItemView {
    pub salvage_id: u32,
    pub item: SalvageItemKind,
    pub salvage_time: f64,
    pub amount: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebrisView {
    pub id: u32,
    pub original_ship_name: String,
    pub color: String,
    pub pos: Vec2,
    pub resources: ResourcePool,
    pub module_count: usize,
    pub salvage_progress: f64,
    pub active_salvage_id: Option<u32>,
    pub items: Vec<SalvageItemView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MiniBlackholeView {
    pub id: u32,
    pub owner: ShipId,
    pub is_friendly: bool,
    pub pos: Vec2,
    pub radius: f64,
    pub remaining: f64,
    pub max_lifetime: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpecialProjectView {
    pub id: u32,
    pub kind: SpecialProjectKind,
    pub host: ProjectHost,
    pub progress: f64,
    pub work_required: f64,
    pub active: bool,
    pub can_work: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CivSummary {
    pub id: ShipId,
    pub name: String,
    pub color: String,
    pub alive: bool,
    pub extracted: bool,
    pub is_self: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerView {
    pub tick: u64,
    pub time: f64,
    pub time_years: f64,
    pub years_per_second: f64,
    pub map_half_size: f64,
    pub match_state: MatchState,
    pub walls: DeathWalls,
    pub self_ship: OwnShipView,
    pub stars: Vec<StarView>,
    /// Includes all discovered (memoized) planets across the galaxy!
    pub planets: Vec<PlanetView>,
    pub gates: Vec<WarpGateView>,
    pub wormholes: Vec<WormholeView>,
    pub contacts: Vec<ContactShipView>,
    pub entities: Vec<NonCivEntityView>,
    pub torpedoes: Vec<TorpedoView>,
    pub blackholes: Vec<MiniBlackholeView>,
    pub tracers: Vec<CombatTracer>,
    pub debris: Vec<DebrisView>,
    pub special_projects: Vec<SpecialProjectView>,
    pub dust_clouds: Vec<DustCloud>,
    pub route_preview: RoutePreview,
    pub events: Vec<GameEvent>,
    pub civs: Vec<CivSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct FogStampView {
    pub x: f32,
    pub y: f32,
    pub radius: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct TracePointView {
    pub x: f32,
    pub y: f32,
    pub time: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TraceSegmentView {
    pub points: Vec<TracePointView>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CivTraceView {
    pub id: ShipId,
    pub is_self: bool,
    pub segments: Vec<TraceSegmentView>,
    pub last_observed_tick: u64,
    pub last_observed_time: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ViewHistory {
    pub tick: u64,
    pub fog_stamps: Vec<FogStampView>,
    pub traces: Vec<CivTraceView>,
}
