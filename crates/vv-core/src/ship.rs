use crate::catalog::{BlueprintId, FacilityKind, ResourcePool, TechId, TECH_COUNT};
use crate::math::Vec2;
use crate::npc::NonCivId;
use serde::{Deserialize, Serialize};

pub type ShipId = u16;

pub const FACILITY_SLOTS: usize = 6;
pub const BASE_FUEL_CAP: f64 = 200.0;
pub const BASE_BIOMASS_CAP: f64 = 200.0;
pub const BASE_MINERAL_CAP: f64 = 220.0;
pub const BASE_POP_CAP: f64 = 60.0;
pub const BASE_POP_GROWTH_RATE: f64 = 0.28;
pub const BASE_FACTORY_WORK_RATE: f64 = 1.8;
/// Unequipping a module takes 75% of its equip duration.
pub const UNEQUIP_TIME_RATIO: f64 = 0.75;
/// Dismantling a module in the ship fabricator recovers 1/3 of its build cost.
pub const DISMANTLE_REFUND_RATIO: f64 = 1.0 / 3.0;
/// Dismantling work cost relative to build_work (blocks the ship fabricator queue).
pub const DISMANTLE_WORK_RATIO: f64 = 0.5;
/// Rate (in pop/yr) at which hibernating crew wake/activate (much slower than job moves/hibernation).
pub const CREW_ACTIVATE_RATE: f64 = 1.0;
/// Rate (in pop/yr) at which active crew move between jobs/standby or enter hibernation.
pub const CREW_TRANSFER_RATE: f64 = 2.0;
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

/// Harvest efficiency factor bounds and exponential ramp rate while inside a body's
/// inner proximity threshold. Leaving the threshold or switching bodies hard-resets to MIN.
pub const HARVEST_EFF_MIN: f64 = 0.5;
pub const HARVEST_EFF_MAX: f64 = 2.0;
/// Proximity time (simulation years) to double harvest efficiency: 0.5x -> 1.0x in 5 yr, -> 2.0x in 10 yr.
pub const HARVEST_EFF_DOUBLING_TIME: f64 = 5.0;
pub const HARVEST_EFF_MAX_TIME: f64 = HARVEST_EFF_DOUBLING_TIME * 2.0;

/// Tracks continuous proximity dwell on a single celestial body for exponential harvest ramp-up.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct HarvestRamp {
    pub body_id: Option<u16>,
    pub elapsed: f64,
}

impl HarvestRamp {
    #[inline]
    pub fn reset(&mut self) {
        self.body_id = None;
        self.elapsed = 0.0;
    }

    /// Advance ramp while inside `in_range_body`'s proximity threshold. Leaving range or
    /// switching bodies immediately hard-resets efficiency back to `HARVEST_EFF_MIN`.
    #[inline]
    pub fn update(&mut self, in_range_body: Option<u16>, dt: f64) -> f64 {
        match in_range_body {
            Some(id) => {
                if self.body_id == Some(id) {
                    self.elapsed = (self.elapsed + dt).min(HARVEST_EFF_MAX_TIME);
                } else {
                    self.body_id = Some(id);
                    self.elapsed = dt.min(HARVEST_EFF_MAX_TIME);
                }
                self.factor()
            }
            None => {
                self.reset();
                HARVEST_EFF_MIN
            }
        }
    }

    #[inline]
    pub fn factor(self) -> f64 {
        if self.body_id.is_none() || self.elapsed <= 0.0 {
            HARVEST_EFF_MIN
        } else {
            (HARVEST_EFF_MIN * crate::math::exp2(self.elapsed / HARVEST_EFF_DOUBLING_TIME))
                .clamp(HARVEST_EFF_MIN, HARVEST_EFF_MAX)
        }
    }
}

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
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ModuleItem {
    pub item_id: u32,
    pub blueprint: BlueprintId,
}

/// Three operational states for an installed facility slot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FacilityMode {
    /// Shut off: target workers = 0, no fuel upkeep or output while offline.
    Off,
    /// Normal (implicit): shares remaining active crew after prioritized facilities are filled.
    Normal,
    /// Prioritized: filled first up to workstation capacity before normal facilities.
    Prioritized,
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
    Unequipping {
        module: ModuleItem,
        remaining: f64,
        total: f64,
    },
    Active {
        module: ModuleItem,
        mode: FacilityMode,
        workers: f64,
        target_workers: f64,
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

    pub(crate) fn unequipping(module: ModuleItem) -> Self {
        let total = module.blueprint.spec().unequip_time();
        Self::Unequipping {
            module,
            remaining: total,
            total,
        }
    }

    pub(crate) fn unequipping_partial(module: ModuleItem, elapsed_equip: f64) -> Self {
        let total = (elapsed_equip * UNEQUIP_TIME_RATIO).max(0.05);
        Self::Unequipping {
            module,
            remaining: total,
            total,
        }
    }

    pub(crate) fn active(module: ModuleItem, mode: FacilityMode) -> Self {
        Self::Active {
            module,
            mode,
            workers: 0.0,
            target_workers: 0.0,
        }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        matches!(self, Self::Empty)
    }

    #[inline]
    pub fn is_working(&self) -> bool {
        matches!(
            self,
            Self::Active {
                mode: FacilityMode::Normal | FacilityMode::Prioritized,
                ..
            }
        )
    }

    #[inline]
    pub fn mode(&self) -> Option<FacilityMode> {
        match self {
            Self::Active { mode, .. } => Some(*mode),
            _ => None,
        }
    }

    #[inline]
    pub fn workers(&self) -> f64 {
        match self {
            Self::Active { workers, .. } => *workers,
            _ => 0.0,
        }
    }

    #[inline]
    pub fn active_blueprint(&self) -> Option<BlueprintId> {
        match self {
            Self::Active {
                module,
                mode: FacilityMode::Normal | FacilityMode::Prioritized,
                ..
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
    pub mineral_out_repair: f64,
    pub mineral_out_weapons: f64,
    pub factory_mineral_rate: f64,
    pub factory_fuel_rate: f64,
    pub factory_biomass_rate: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct EconomyRates {
    pub fuel_net: f64,
    pub biomass_net: f64,
    pub mineral_net: f64,
    pub pop_growth: f64,
    pub research_rate: f64,
    pub pulsar_bonus: f64,
    pub active_population: f64,
    pub target_active_population: f64,
    pub workers_per_slot: f64,
    pub refueling_star: Option<u16>,
    pub extracting_planet: Option<u16>,
    pub looting_debris: Option<u32>,
    pub docking_gate: Option<u8>,
    pub star_harvest_efficiency: f64,
    pub star_harvest_ramping: bool,
    pub planet_harvest_efficiency: f64,
    pub planet_harvest_ramping: bool,
    pub flows: ResourceFlows,
}

impl Default for EconomyRates {
    fn default() -> Self {
        Self {
            fuel_net: 0.0,
            biomass_net: 0.0,
            mineral_net: 0.0,
            pop_growth: 0.0,
            research_rate: 0.0,
            pulsar_bonus: 0.0,
            active_population: 0.0,
            target_active_population: 0.0,
            workers_per_slot: 0.0,
            refueling_star: None,
            extracting_planet: None,
            looting_debris: None,
            docking_gate: None,
            star_harvest_efficiency: HARVEST_EFF_MIN,
            star_harvest_ramping: false,
            planet_harvest_efficiency: HARVEST_EFF_MIN,
            planet_harvest_ramping: false,
            flows: ResourceFlows::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FactoryJob {
    Build {
        blueprint: BlueprintId,
        // Upgrades change the output, not the amount eligible for a refund.
        paid_for: BlueprintId,
    },
    Dismantle {
        module: ModuleItem,
    },
}

impl FactoryJob {
    #[inline]
    pub fn work_required(&self) -> f64 {
        match *self {
            Self::Build { blueprint, .. } => blueprint.spec().build_work,
            Self::Dismantle { module } => module.blueprint.spec().dismantle_work(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShipEconomy {
    pub resources: ResourcePool,
    pub caps: ResourcePool,
    pub population: f64,
    pub max_population: f64,
    pub active_ratio: f64,
    pub standby_crew: f64,
    pub biomass_depleted: bool,
    pub slots: [FacilitySlot; FACILITY_SLOTS],
    pub inventory: Vec<ModuleItem>,
    pub auto_equip: bool,
    pub factory_queue: Vec<FactoryJob>,
    pub factory_progress: f64,
    pub active_special_project: Option<u32>,
    #[serde(default)]
    pub star_harvest_ramp: HarvestRamp,
    #[serde(default)]
    pub planet_harvest_ramp: HarvestRamp,
    pub rates: EconomyRates,
}

fn distribute_waterfill(
    caps: &[f64; FACILITY_SLOTS],
    mask: &[bool; FACILITY_SLOTS],
    mut budget: f64,
    out: &mut [f64; FACILITY_SLOTS],
) -> f64 {
    for _ in 0..FACILITY_SLOTS {
        if budget <= 1e-12 {
            break;
        }
        let mut count = 0usize;
        for s in 0..FACILITY_SLOTS {
            if mask[s] && out[s] + 1e-12 < caps[s] {
                count += 1;
            }
        }
        if count == 0 {
            break;
        }
        let share = budget / count as f64;
        let mut spent = 0.0;
        for s in 0..FACILITY_SLOTS {
            if mask[s] && out[s] + 1e-12 < caps[s] {
                let give = (caps[s] - out[s]).min(share);
                out[s] += give;
                spent += give;
            }
        }
        budget = (budget - spent).max(0.0);
        if spent <= 1e-12 {
            break;
        }
    }
    budget
}

impl ShipEconomy {
    pub(crate) fn upgrade_facilities(&mut self, tech: &ShipTech) {
        for slot in &mut self.slots {
            match slot {
                FacilitySlot::Active { module, .. }
                | FacilitySlot::Equipping { module, .. }
                | FacilitySlot::Unequipping { module, .. } => {
                    module.blueprint = tech.current_blueprint(module.blueprint);
                }
                FacilitySlot::Empty => {}
            }
        }
        for module in &mut self.inventory {
            module.blueprint = tech.current_blueprint(module.blueprint);
        }
        for job in &mut self.factory_queue {
            if let FactoryJob::Build { blueprint, .. } = job {
                *blueprint = tech.current_blueprint(*blueprint);
            }
        }
        self.recompute_caps();
        self.recompute_worker_targets();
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
        let caps = ResourcePool::new(BASE_FUEL_CAP, BASE_BIOMASS_CAP, BASE_MINERAL_CAP);
        let pop_cap = BASE_POP_CAP;
        self.caps = caps;
        self.max_population = pop_cap;
        self.resources.fuel = self.resources.fuel.min(caps.fuel);
        self.resources.biomass = self.resources.biomass.min(caps.biomass);
        self.resources.mineral = self.resources.mineral.min(caps.mineral);
        let prev_pop = self.population;
        self.population = self.population.min(pop_cap);
        self.rescale_active_ratio_for_pop_change(prev_pop);
    }

    /// Preserve the desired active crew headcount when total population changes so the ratio
    /// slider knob moves along the `0..population` track instead of silently waking extra crew.
    pub fn rescale_active_ratio_for_pop_change(&mut self, prev_pop: f64) {
        if (self.population - prev_pop).abs() <= 1e-12 {
            return;
        }
        if self.population <= 1e-12 {
            self.active_ratio = 0.0;
        } else if prev_pop > 1e-12 {
            let target_count = prev_pop * self.active_ratio;
            self.active_ratio = (target_count / self.population).clamp(0.0, 1.0);
        }
        self.recompute_worker_targets();
    }

    /// Add `delta` population (clamped to `0..=max_population`), updating `active_ratio` so
    /// target active crew stays constant and returning the actual population delta applied.
    pub fn add_population(&mut self, delta: f64) -> f64 {
        let prev = self.population;
        self.population = (self.population + delta).clamp(0.0, self.max_population);
        self.rescale_active_ratio_for_pop_change(prev);
        self.population - prev
    }

    /// Recompute each active slot's target workers according to `Off` / `Prioritized` / `Normal`
    /// rules and the active crew budget (`population * active_ratio`).
    /// Returns the target unassigned active crew (any active crew beyond open workstation demand).
    pub fn recompute_worker_targets(&mut self) -> f64 {
        let budget = if self.biomass_depleted || self.active_ratio <= 0.0 {
            0.0
        } else {
            (self.population * self.active_ratio).clamp(0.0, self.population)
        };

        let mut caps = [0.0f64; FACILITY_SLOTS];
        let mut prio_mask = [false; FACILITY_SLOTS];
        let mut norm_mask = [false; FACILITY_SLOTS];
        let mut targets = [0.0f64; FACILITY_SLOTS];

        for (s, slot) in self.slots.iter().enumerate() {
            if let FacilitySlot::Active { module, mode, .. } = *slot {
                let cap = f64::from(module.blueprint.spec().workstations);
                caps[s] = cap;
                match mode {
                    FacilityMode::Off => {}
                    FacilityMode::Prioritized => {
                        prio_mask[s] = true;
                    }
                    FacilityMode::Normal => {
                        norm_mask[s] = true;
                    }
                }
            }
        }

        let rem = distribute_waterfill(&caps, &prio_mask, budget, &mut targets);
        let _ = distribute_waterfill(&caps, &norm_mask, rem, &mut targets);

        let mut target_sum = 0.0;
        for (s, slot) in self.slots.iter_mut().enumerate() {
            if let FacilitySlot::Active {
                ref mut target_workers,
                ..
            } = slot
            {
                *target_workers = targets[s];
                target_sum += targets[s];
            }
        }

        let target_standby = (budget - target_sum).max(0.0);
        self.rates.target_active_population = target_sum + target_standby;
        self.refresh_active_crew_rates();
        target_standby
    }

    /// Snap current workers directly to their target values (used at ship spawn).
    pub fn snap_workers_to_targets(&mut self) {
        let target_standby = self.recompute_worker_targets();
        for slot in &mut self.slots {
            if let FacilitySlot::Active {
                ref mut workers,
                target_workers,
                ..
            } = slot
            {
                *workers = *target_workers;
            }
        }
        self.standby_crew = target_standby;
        self.refresh_active_crew_rates();
    }

    /// Advance crew activation (slow: `CREW_ACTIVATE_RATE`), inter-job/standby reassignment and
    /// hibernation (fast: `CREW_TRANSFER_RATE`).
    pub fn step_crew_transfer(&mut self, dt: f64) {
        let target_standby = self.recompute_worker_targets();
        let target_active = self.rates.target_active_population;

        if self.biomass_depleted {
            for slot in &mut self.slots {
                if let FacilitySlot::Active {
                    ref mut workers, ..
                } = slot
                {
                    *workers = 0.0;
                }
            }
            self.standby_crew = 0.0;
            self.refresh_active_crew_rates();
            return;
        }

        let fast_step = CREW_TRANSFER_RATE * dt;
        let wake_step = CREW_ACTIVATE_RATE * dt;

        // 1. Departures from overstaffed active pools at `CREW_TRANSFER_RATE`:
        // Off slots + excess standby first, then Normal excess, then Prioritized excess.
        let mut dep_rem = fast_step;
        let mut departed = 0.0;
        // Tier 0: Off slots and standby excess.
        {
            let mut tier_excess = (self.standby_crew - target_standby).max(0.0);
            for slot in &self.slots {
                if let FacilitySlot::Active {
                    mode: FacilityMode::Off,
                    workers,
                    target_workers,
                    ..
                } = *slot
                {
                    tier_excess += (workers - target_workers).max(0.0);
                }
            }
            if tier_excess > 1e-12 && dep_rem > 1e-12 {
                let take = dep_rem.min(tier_excess);
                let frac = take / tier_excess;
                let st_before = self.standby_crew;
                let st_ex = (st_before - target_standby).max(0.0);
                self.standby_crew = (st_before - st_ex * frac).max(target_standby);
                departed += st_before - self.standby_crew;
                for slot in &mut self.slots {
                    if let FacilitySlot::Active {
                        mode: FacilityMode::Off,
                        ref mut workers,
                        target_workers,
                        ..
                    } = slot
                    {
                        let before = *workers;
                        let ex = (before - *target_workers).max(0.0);
                        *workers = (before - ex * frac).max(*target_workers);
                        departed += before - *workers;
                    }
                }
                dep_rem = (dep_rem - take).max(0.0);
            }
        }
        // Tier 1 & 2: Normal excess, then Prioritized excess.
        for tier_mode in [FacilityMode::Normal, FacilityMode::Prioritized] {
            if dep_rem <= 1e-12 {
                break;
            }
            let mut tier_excess = 0.0;
            for slot in &self.slots {
                if let FacilitySlot::Active {
                    mode,
                    workers,
                    target_workers,
                    ..
                } = *slot
                {
                    if mode == tier_mode {
                        tier_excess += (workers - target_workers).max(0.0);
                    }
                }
            }
            if tier_excess > 1e-12 {
                let take = dep_rem.min(tier_excess);
                let frac = take / tier_excess;
                for slot in &mut self.slots {
                    if let FacilitySlot::Active {
                        mode,
                        ref mut workers,
                        target_workers,
                        ..
                    } = slot
                    {
                        if *mode == tier_mode {
                            let before = *workers;
                            let ex = (before - *target_workers).max(0.0);
                            *workers = (before - ex * frac).max(*target_workers);
                            departed += before - *workers;
                        }
                    }
                }
                dep_rem = (dep_rem - take).max(0.0);
            }
        }

        // 2. Arrivals: already-awake departed crew move into deficits at fast `CREW_TRANSFER_RATE`,
        // leftover departed crew hibernate, and additional hibernating crew wake slowly at `CREW_ACTIVATE_RATE`.
        let mut active_after_dep = self.standby_crew;
        let mut total_deficit = (target_standby - self.standby_crew).max(0.0);
        for slot in &self.slots {
            active_after_dep += slot.workers();
            if let FacilitySlot::Active {
                workers,
                target_workers,
                ..
            } = *slot
            {
                total_deficit += (target_workers - workers).max(0.0);
            }
        }
        let max_keep = (self.population - active_after_dep).max(0.0);
        let reassigned = departed.min(total_deficit).min(max_keep);
        let active_after_reassign = active_after_dep + reassigned;
        let wake_need = (target_active - active_after_reassign)
            .max(0.0)
            .min((total_deficit - reassigned).max(0.0));
        let headroom = (self.population - active_after_reassign).max(0.0);
        let woken = wake_need.min(wake_step).min(headroom);
        let mut arr_rem = reassigned + woken;

        for tier_mode in [FacilityMode::Prioritized, FacilityMode::Normal] {
            if arr_rem <= 1e-12 {
                break;
            }
            let mut tier_deficit = 0.0;
            for slot in &self.slots {
                if let FacilitySlot::Active {
                    mode,
                    workers,
                    target_workers,
                    ..
                } = *slot
                {
                    if mode == tier_mode {
                        tier_deficit += (target_workers - workers).max(0.0);
                    }
                }
            }
            if tier_deficit > 1e-12 {
                let give = arr_rem.min(tier_deficit);
                let frac = give / tier_deficit;
                for slot in &mut self.slots {
                    if let FacilitySlot::Active {
                        mode,
                        ref mut workers,
                        target_workers,
                        ..
                    } = slot
                    {
                        if *mode == tier_mode {
                            let def = (*target_workers - *workers).max(0.0);
                            *workers = (*workers + def * frac).min(*target_workers);
                        }
                    }
                }
                arr_rem = (arr_rem - give).max(0.0);
            }
        }
        if arr_rem > 1e-12 && self.standby_crew < target_standby {
            let add = arr_rem.min(target_standby - self.standby_crew);
            self.standby_crew = (self.standby_crew + add).min(target_standby);
        }

        // Snap dust so steady-state slots stop mutating.
        for slot in &mut self.slots {
            if let FacilitySlot::Active {
                ref mut workers,
                target_workers,
                ..
            } = slot
            {
                if (*workers - *target_workers).abs() < 1e-9 {
                    *workers = *target_workers;
                }
            }
        }
        if (self.standby_crew - target_standby).abs() < 1e-9 {
            self.standby_crew = target_standby;
        }

        self.refresh_active_crew_rates();
    }

    pub fn refresh_active_crew_rates(&mut self) {
        let mut total_assigned = 0.0;
        let mut working_assigned = 0.0;
        let mut working_slots = 0usize;
        for slot in &self.slots {
            if let FacilitySlot::Active { mode, workers, .. } = *slot {
                total_assigned += workers;
                if mode != FacilityMode::Off {
                    working_assigned += workers;
                    working_slots += 1;
                }
            }
        }
        self.rates.active_population = total_assigned + self.standby_crew;
        self.rates.workers_per_slot = if working_slots > 0 {
            working_assigned / working_slots as f64
        } else {
            0.0
        };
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
    /// First staffed, enabled mount off cooldown. The caller checks the shot cost.
    pub(crate) fn ready_slot(
        &self,
        econ: &ShipEconomy,
        kind: FacilityKind,
    ) -> Option<(usize, BlueprintId)> {
        econ.slots.iter().enumerate().find_map(|(i, slot)| {
            let bp = slot.active_blueprint()?;
            (self.cooldowns[i] <= 0.0 && slot.workers() >= 1.0 && bp.spec().kind == kind)
                .then_some((i, bp))
        })
    }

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
