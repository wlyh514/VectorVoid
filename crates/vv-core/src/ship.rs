use crate::catalog::{BlueprintId, FacilityKind, ResourcePool, TechId, TECH_COUNT};
use crate::math::Vec2;
use crate::npc::NonCivId;
use serde::{Deserialize, Serialize};

pub type ShipId = u16;

pub const FACILITY_SLOTS: usize = 16;
pub const BASE_FUEL_CAP: f64 = 120.0;
pub const BASE_BIOMASS_CAP: f64 = 120.0;
pub const BASE_MINERAL_CAP: f64 = 120.0;
pub const BASE_POP_CAP: f64 = 80.0;
pub const BASE_MAX_HP: f64 = 180.0;
pub const BASE_SENSOR_RANGE: f64 = 1250.0;
/// Lv2 vision multiplier relative to Lv1 sensor range (reveals stars' planets & anomalies).
pub const LV2_SENSOR_MULTIPLIER: f64 = 2.2;
/// Cosmic dust directional attenuation multipliers.
pub const DUST_LV1_VISION_MULT: f64 = 0.1;
pub const DUST_LV2_VISION_MULT: f64 = 0.4;
pub const DEFAULT_CRUISE_SPEED: f64 = 104.0;
pub const MIN_CRUISE_SPEED: f64 = 42.0;
pub const MAX_CRUISE_SPEED: f64 = 158.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiPersonality {
    Warlord,
    Archivist,
    Nomad,
    Sentinel,
    Fabricator,
    Opportunist,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeathReason {
    HullDestroyed,
    StarImpact,
    DeathWall,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShipMeta {
    pub id: ShipId,
    pub name: String,
    pub color: String,
    pub is_human: bool,
    pub personality: Option<AiPersonality>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ShipPhysics {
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
    #[serde(default)]
    pub wormhole_cooldown: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ShipHull {
    pub hp: f64,
    pub max_hp: f64,
    pub taking_wall_damage: bool,
}

/// Non-fungible equippable facility module item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModuleItem {
    pub item_id: u32,
    pub blueprint: BlueprintId,
}

/// Tagged state machine for a facility slot: invalid states are unrepresentable.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum FacilitySlot {
    Empty,
    Equipping {
        module: ModuleItem,
        remaining: f64,
        total: f64,
    },
    Active {
        module: ModuleItem,
        enabled: bool,
    },
}

impl FacilitySlot {
    pub(crate) fn equipping(module: ModuleItem) -> Self {
        let total = module.blueprint.spec().equip_time;
        Self::Equipping {
            module,
            remaining: total,
            total,
        }
    }
    #[inline]
    pub fn is_empty(&self) -> bool {
        matches!(self, Self::Empty)
    }

    #[inline]
    pub fn is_working(&self) -> bool {
        matches!(self, Self::Active { enabled: true, .. })
    }

    #[inline]
    pub fn active_blueprint(&self) -> Option<BlueprintId> {
        match self {
            Self::Active {
                module,
                enabled: true,
            } => Some(module.blueprint),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct ResourceFlows {
    pub fuel_in_solar: f64,
    pub fuel_in_planet: f64,
    pub fuel_in_debris: f64,
    pub fuel_out_engines: f64,
    pub fuel_out_facilities: f64,
    pub fuel_out_weapons: f64,
    pub biomass_in_planet: f64,
    pub biomass_in_debris: f64,
    pub biomass_out_crew: f64,
    pub mineral_in_rocky: f64,
    pub mineral_in_ringed: f64,
    pub mineral_in_debris: f64,
    pub factory_mineral_rate: f64,
    pub factory_fuel_rate: f64,
    pub factory_biomass_rate: f64,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct EconomyRates {
    pub fuel_net: f64,
    pub biomass_net: f64,
    pub mineral_net: f64,
    pub pop_growth: f64,
    pub research_rate: f64,
    pub pulsar_bonus: f64,
    pub active_population: f64,
    pub workers_per_slot: f64,
    pub refueling_star: Option<u16>,
    pub extracting_planet: Option<u16>,
    pub looting_debris: Option<u32>,
    pub docking_gate: Option<u8>,
    pub flows: ResourceFlows,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct FactoryJob {
    pub blueprint: BlueprintId,
    // Upgrades change the output, not the amount eligible for a refund.
    pub paid_for: BlueprintId,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShipEconomy {
    pub resources: ResourcePool,
    pub caps: ResourcePool,
    pub population: f64,
    pub max_population: f64,
    pub active_ratio: f64,
    pub biomass_depleted: bool,
    pub slots: [FacilitySlot; FACILITY_SLOTS],
    pub inventory: Vec<ModuleItem>,
    pub auto_equip: bool,
    pub factory_queue: Vec<FactoryJob>,
    pub factory_progress: f64,
    pub active_special_project: Option<u32>,
    pub rates: EconomyRates,
}

impl ShipEconomy {
    pub(crate) fn upgrade_facilities(&mut self, tech: &ShipTech) {
        for slot in &mut self.slots {
            match slot {
                FacilitySlot::Active { module, .. } | FacilitySlot::Equipping { module, .. } => {
                    module.blueprint = tech.current_blueprint(module.blueprint);
                }
                FacilitySlot::Empty => {}
            }
        }
        for module in &mut self.inventory {
            module.blueprint = tech.current_blueprint(module.blueprint);
        }
        for job in &mut self.factory_queue {
            job.blueprint = tech.current_blueprint(job.blueprint);
        }
        self.recompute_caps();
    }

    pub fn active_slot_count(&self) -> usize {
        self.slots.iter().filter(|s| s.is_working()).count()
    }

    pub fn research_station_count(&self) -> usize {
        self.slots
            .iter()
            .filter(|s| {
                s.active_blueprint()
                    .map(|bp| bp.spec().kind == FacilityKind::Research)
                    .unwrap_or(false)
            })
            .count()
    }

    pub fn recompute_caps(&mut self) {
        let mut caps = ResourcePool::new(BASE_FUEL_CAP, BASE_BIOMASS_CAP, BASE_MINERAL_CAP);
        let mut pop_cap = BASE_POP_CAP;
        for slot in &self.slots {
            if let FacilitySlot::Active { module, .. } = slot {
                let spec = module.blueprint.spec();
                caps.fuel += spec.storage_bonus.fuel;
                caps.biomass += spec.storage_bonus.biomass;
                caps.mineral += spec.storage_bonus.mineral;
                pop_cap += spec.pop_cap_bonus;
            }
        }
        self.caps = caps;
        self.max_population = pop_cap;
        self.resources.fuel = self.resources.fuel.min(caps.fuel);
        self.resources.biomass = self.resources.biomass.min(caps.biomass);
        self.resources.mineral = self.resources.mineral.min(caps.mineral);
        self.population = self.population.min(pop_cap);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShipTech {
    pub completed_mask: u32,
    pub progress: [f64; TECH_COUNT],
    pub active_projects: Vec<TechId>,
}

impl Default for ShipTech {
    fn default() -> Self {
        Self {
            completed_mask: 0,
            progress: [0.0; TECH_COUNT],
            active_projects: Vec::new(),
        }
    }
}

impl ShipTech {
    #[inline]
    pub fn has(&self, id: TechId) -> bool {
        (self.completed_mask & id.bit()) != 0
    }

    #[inline]
    pub fn can_research(&self, id: TechId) -> bool {
        if self.has(id) {
            return false;
        }
        let spec = id.spec();
        if !spec.researchable {
            return false;
        }
        if let Some(a) = spec.prereq_a {
            if !self.has(a) {
                return false;
            }
        }
        if let Some(b) = spec.prereq_b {
            if !self.has(b) {
                return false;
            }
        }
        true
    }

    #[inline]
    pub fn blueprint_unlocked(&self, bp: BlueprintId) -> bool {
        bp.spec().unlock_tech.is_none_or(|t| self.has(t)) && self.current_blueprint(bp) == bp
    }

    pub(crate) fn current_blueprint(&self, bp: BlueprintId) -> BlueprintId {
        let base = bp.spec();
        crate::catalog::BLUEPRINTS.iter()
            .filter(|spec| spec.kind == base.kind && spec.tier > base.tier
                && spec.unlock_tech.is_none_or(|t| self.has(t)))
            .max_by_key(|spec| spec.tier)
            .map_or(bp, |spec| spec.id)
    }

    pub fn sensor_bonus(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.sensor_bonus;
            }
        }
        bonus
    }

    pub fn fuel_efficiency_mult(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.fuel_efficiency_bonus;
            }
        }
        1.0 / (1.0 + bonus)
    }

    pub fn solar_refuel_mult(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.solar_refuel_bonus;
            }
        }
        1.0 + bonus
    }

    pub fn bio_efficiency_mult(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.bio_efficiency_bonus;
            }
        }
        1.0 / (1.0 + bonus)
    }

    pub fn mining_mult(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.mining_bonus;
            }
        }
        1.0 + bonus
    }

    pub fn max_hp_bonus(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.max_hp_bonus;
            }
        }
        bonus
    }

    pub fn research_mult(&self) -> f64 {
        let mut bonus = 0.0;
        for spec in &crate::catalog::TECHS {
            if self.has(spec.id) {
                bonus += spec.research_bonus;
            }
        }
        1.0 + bonus
    }

    #[inline]
    pub fn has_wormhole_travel(&self) -> bool {
        self.has(TechId::WormholeStabilization)
    }

    #[inline]
    pub fn has_wormhole_vision(&self) -> bool {
        self.has(TechId::DeepScanArray)
    }
}

/// Tagged navigation route stops: supports waypoints, orbiting stars/planets, docking gates, following ships, looting debris.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RouteStop {
    Waypoint {
        x: f64,
        y: f64,
    },
    OrbitStar {
        star_id: u16,
        radius: f64,
        direction: i8,
    },
    OrbitPlanet {
        planet_id: u16,
        radius: f64,
        direction: i8,
    },
    DockGate {
        gate_id: u8,
    },
    FollowShip {
        target_id: ShipId,
        stand_off: f64,
    },
    LootDebris {
        debris_id: u32,
    },
    EnterWormhole {
        wormhole_id: u16,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NavMode {
    Manual,
    Autopilot,
    Orbiting,
    Following,
}

/// Pre-computed locked orbital / formation-following state.
/// Autopilot transitions a ship into this state once position & velocity match.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OrbitFollowLock {
    OrbitStar {
        star_id: u16,
        radius: f64,
        direction: i8,
        angle: f64,
        angular_rate: f64,
        fuel_per_sec: f64,
    },
    OrbitPlanet {
        planet_id: u16,
        radius: f64,
        direction: i8,
        angle: f64,
        angular_rate: f64,
        fuel_per_sec: f64,
    },
    FollowShip {
        target_id: ShipId,
        stand_off: f64,
        bearing: f64,
        fuel_per_sec: f64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShipNav {
    pub mode: NavMode,
    pub cruise_speed: f64,
    pub route: Vec<RouteStop>,
    pub orbit_captured: bool,
    pub lock: Option<OrbitFollowLock>,
}

impl ShipNav {
    #[inline]
    pub fn enter_manual(&mut self) {
        self.mode = NavMode::Manual;
        self.orbit_captured = false;
        self.lock = None;
    }

    #[inline]
    pub fn enter_autopilot(&mut self) {
        self.mode = NavMode::Autopilot;
        self.orbit_captured = false;
        self.lock = None;
    }

    #[inline]
    pub fn enter_lock(&mut self, lock: OrbitFollowLock) {
        self.mode = match lock {
            OrbitFollowLock::OrbitStar { .. } | OrbitFollowLock::OrbitPlanet { .. } => {
                NavMode::Orbiting
            }
            OrbitFollowLock::FollowShip { .. } => NavMode::Following,
        };
        self.orbit_captured = true;
        self.lock = Some(lock);
    }

    #[inline]
    pub fn lock_matches_route(&self) -> bool {
        let Some(lock) = self.lock else {
            return false;
        };
        let Some(first) = self.route.first() else {
            return false;
        };
        match (self.mode, lock, *first) {
            (
                NavMode::Orbiting,
                OrbitFollowLock::OrbitStar { star_id: a, .. },
                RouteStop::OrbitStar { star_id: b, .. },
            ) => a == b,
            (
                NavMode::Orbiting,
                OrbitFollowLock::OrbitPlanet { planet_id: a, .. },
                RouteStop::OrbitPlanet { planet_id: b, .. },
            ) => a == b,
            (
                NavMode::Following,
                OrbitFollowLock::FollowShip { target_id: a, .. },
                RouteStop::FollowShip { target_id: b, .. },
            ) => a == b,
            _ => false,
        }
    }
}

impl Default for ShipNav {
    fn default() -> Self {
        Self {
            mode: NavMode::Manual,
            cruise_speed: DEFAULT_CRUISE_SPEED,
            route: Vec::new(),
            orbit_captured: false,
            lock: None,
        }
    }
}

/// Tagged combat target so a ship can lock either a rival civilization or a non-civ entity, never both.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CombatTarget {
    Ship { id: ShipId },
    Entity { id: NonCivId },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShipCombat {
    pub target: Option<CombatTarget>,
    pub auto_engage: bool,
    pub cooldowns: [f64; FACILITY_SLOTS],
    pub drone_jamming: f64,
}

impl ShipCombat {
    #[inline]
    pub fn target_ship(&self) -> Option<ShipId> {
        match self.target {
            Some(CombatTarget::Ship { id }) => Some(id),
            _ => None,
        }
    }

    #[inline]
    pub fn target_entity(&self) -> Option<NonCivId> {
        match self.target {
            Some(CombatTarget::Entity { id }) => Some(id),
            _ => None,
        }
    }
}

impl Default for ShipCombat {
    fn default() -> Self {
        Self {
            target: None,
            auto_engage: true,
            cooldowns: [0.0; FACILITY_SLOTS],
            drone_jamming: 0.0,
        }
    }
}

/// Private observations, indexed by rival. Never consult a rival's orders or target lock.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ContactHistory {
    pub last_seen_at: f64,
    pub hit_us_at: Option<f64>,
    pub guardian_hit: Option<(NonCivId, f64)>,
}

#[derive(Debug, Clone)]
pub struct ShipIntel {
    pub sensor_range: f64,
    pub sensor_range_lv2: f64,
    /// Memoized star survey (revealed by Lv2 vision or pulsar): indexed by Star.id.
    pub discovered_stars: Vec<bool>,
    /// Memoized planet survey: indexed by Planet.id. Once seen in Lv2, remembered permanently.
    pub discovered_planets: Vec<bool>,
    /// Last known positions of enemy ships (for FollowShip fallback).
    pub last_seen_ships: Vec<Option<Vec2>>,
    pub(crate) contacts: Vec<ContactHistory>,
}

impl ShipIntel {
    /// Combat runs immediately after the sensor sweep for this tick.
    pub(crate) fn saw_ship_at(&self, id: usize, time: f64) -> bool {
        self.last_seen_ships[id].is_some() && self.contacts[id].last_seen_at == time
    }

    pub fn new(star_count: usize, planet_count: usize, ship_count: usize) -> Self {
        Self {
            sensor_range: BASE_SENSOR_RANGE,
            sensor_range_lv2: BASE_SENSOR_RANGE * LV2_SENSOR_MULTIPLIER,
            discovered_stars: vec![false; star_count],
            discovered_planets: vec![false; planet_count],
            last_seen_ships: vec![None; ship_count],
            contacts: vec![ContactHistory::default(); ship_count],
        }
    }
}
