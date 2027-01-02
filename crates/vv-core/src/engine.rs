use crate::ai::{decide_ai_commands, AiContext};
use crate::catalog::{
    BlueprintId, FacilityKind, ResourceKind, ResourcePool, SpecialProjectQueue, SpecialRewardKind,
    StaticCatalog, TechCategory, TechId, ALL_TECHS, BLUEPRINTS, SPECIAL_PROJECTS, TECHS, TECH_COUNT,
};
use crate::combat::{
    CombatTracer, DebrisField, MiniBlackhole, ProjectileKind, SalvageItem, SalvageItemKind,
    Torpedo, DEBRIS_LOOT_RADIUS, DEBRIS_RESOURCE_SIPHON_RATE, MINI_BLACKHOLE_MU,
    MINI_BLACKHOLE_RADIUS, TORPEDO_BLAST_RADIUS, TORPEDO_DAMAGE, TORPEDO_LIFETIME,
};
use crate::history::WorldHistory;
use crate::math::{Rng, Vec2, TAU};
use crate::npc::{
    EndgamePackSnapshot, NonCivEntity, NonCivId, GATE_GUARDIANS_PER_GATE,
    NON_CIV_ATTACKER_SENTINEL,
};
use crate::physics::{
    predict_route, step_ship_physics, step_torpedo, DynamicTargets, FULL_GRAVITY_RANGE_SQ,
    GRAVITY_RANGE_SQ, SHIP_RADIUS, SIM_DT,
};
use crate::protocol::{
    CivSummary, Command, ContactShipView, DebrisView, FactoryJobView, GameEvent, MatchConfig,
    MatchState, MiniBlackholeView, NonCivEntityView, OwnShipView, PlanetView, PlayerView,
    SalvageItemView, SpecialProjectView, StarView, TorpedoView, WarpGateView, WormholeView,
};
use crate::ship::{
    AiPersonality, CombatTarget, DeathReason, EconomyRates, FacilityMode, FacilitySlot,
    FactoryJob, HarvestRamp, ModuleItem, NavMode, OrbitFollowLock, RouteStop, ShipCombat,
    ShipEconomy, ShipHull, ShipId, ShipIntel, ShipMeta, ShipNav, ShipPhysics, ShipTech,
    BASE_BIOMASS_CAP, BASE_FACTORY_WORK_RATE, BASE_FUEL_CAP, BASE_MAX_HP, BASE_MINERAL_CAP,
    BASE_POP_CAP, BASE_POP_GROWTH_RATE, BASE_SENSOR_RANGE, CREW_ACTIVATE_RATE, CREW_TRANSFER_RATE,
    DISMANTLE_REFUND_RATIO, DISMANTLE_WORK_RATIO, FACILITY_SLOTS, HARVEST_EFF_MAX, HARVEST_EFF_MIN,
    LV2_SENSOR_MULTIPLIER, MAX_CRUISE_SPEED, MIN_CRUISE_SPEED, UNEQUIP_TIME_RATIO,
};
use crate::world::{
    Galaxy, GateStatus, PlanetKind, ProjectHost, GATE_ACTIVATE_TIME, GATE_DOCK_RADIUS,
    GATE_EXTRACT_RADIUS, MAP_HALF_SIZE, MAX_AI_COUNT, MAX_YEARS_PER_SECOND, MIN_AI_COUNT,
    MIN_YEARS_PER_SECOND, PLANET_EXTRACT_RANGE_BONUS, PLANET_EXTRACT_RANGE_FACTOR,
    PLANET_HARVEST_RAMP_RATIO, STAR_HARVEST_RAMP_MARGIN, WALL_DPS,
};

pub(crate) const BIOMASS_PER_ACTIVE_POP_SEC: f64 = 0.042;
const PLANET_BIOMASS_EXTRACT_RATE: f64 = 4.6;
const PLANET_MINERAL_EXTRACT_RATE: f64 = 4.2;
const PLANET_RINGED_FUEL_RATE: f64 = 1.4;
const WEAPON_FUEL_RATE_TAU: f64 = 4.0;
const ATTACK_NOTICE_INTERVAL: f64 = 4.0;
const AI_THINK_INTERVAL_TICKS: u64 = 30; // 0.5s decision cadence
const MAX_EVENTS_PER_SHIP: usize = 32;

const AI_ROSTER: &[(&str, &str, AiPersonality)] = &[
    ("Khorne Vector", "#f47272", AiPersonality::Warlord),
    ("Lyra Archive", "#b794ff", AiPersonality::Archivist),
    ("Serein Drift", "#6ee7a8", AiPersonality::Nomad),
    ("Bastion Prime", "#f7be7c", AiPersonality::Sentinel),
    ("Hephaestus Co.", "#f4a261", AiPersonality::Fabricator),
    ("Corsair Dawn", "#38bdf8", AiPersonality::Opportunist),
    ("Nadir Syndicate", "#fb7185", AiPersonality::Warlord),
    ("Orpheus Guild", "#a78bfa", AiPersonality::Archivist),
    ("Zephyr Caravan", "#34d399", AiPersonality::Nomad),
    ("Aegis Citadel", "#fbbf24", AiPersonality::Sentinel),
    ("Vulcan Foundry", "#fb923c", AiPersonality::Fabricator),
    ("Vanguard Echo", "#22d3ee", AiPersonality::Opportunist),
    ("Valkyrie Fang", "#f87171", AiPersonality::Warlord),
    ("Helios Codex", "#c084fc", AiPersonality::Archivist),
    ("Boreal Strider", "#4ade80", AiPersonality::Nomad),
    ("Warden Spire", "#facc15", AiPersonality::Sentinel),
    ("Anvil Works", "#fdba74", AiPersonality::Fabricator),
    ("Swift Meridian", "#67e8f9", AiPersonality::Opportunist),
    ("Crimson Pike", "#ef4444", AiPersonality::Warlord),
    ("Tethys Oracle", "#93c5fd", AiPersonality::Archivist),
    ("Vesper Fleet", "#2dd4bf", AiPersonality::Nomad),
    ("Halcyon Keep", "#fde047", AiPersonality::Sentinel),
    ("Crucible Corp", "#f59e0b", AiPersonality::Fabricator),
    ("Slipstream Nine", "#7dd3fc", AiPersonality::Opportunist),
    ("Raptor Claw", "#ec4899", AiPersonality::Warlord),
    ("Oriel Conclave", "#818cf8", AiPersonality::Archivist),
    ("Mirage Nomads", "#5eead4", AiPersonality::Nomad),
    ("Bulwark Order", "#eab308", AiPersonality::Sentinel),
    ("Dynamo Guild", "#ea580c", AiPersonality::Fabricator),
    ("Rift Runner", "#38bdf8", AiPersonality::Opportunist),
    ("Obsidian Lance", "#e879f9", AiPersonality::Warlord),
    ("Calyx Savants", "#60a5fa", AiPersonality::Archivist),
    ("Kestrel Roamers", "#86efac", AiPersonality::Nomad),
    ("Aurelia Guard", "#fcd34d", AiPersonality::Sentinel),
    ("Forerunner Lab", "#f97316", AiPersonality::Fabricator),
    ("Apex Striker", "#06b6d4", AiPersonality::Opportunist),
    ("Iron Talon", "#fb7185", AiPersonality::Warlord),
    ("Aether Monks", "#c084fc", AiPersonality::Archivist),
    ("Drift Kin", "#4ade80", AiPersonality::Nomad),
    ("Gate Keepers", "#fbbf24", AiPersonality::Sentinel),
];

#[derive(Clone)]
pub struct GameWorld {
    pub tick: u64,
    pub time: f64,
    pub years_per_second: f64,
    research_progress_multiplier: f64,
    pub paused: bool,
    pub galaxy: Galaxy,
    pub rng: Rng,
    pub next_item_id: u32,
    pub next_entity_id: u32,

    // Data-oriented SoA ship tables (indexed densely by ShipId as usize).
    pub metas: Vec<ShipMeta>,
    pub physics: Vec<ShipPhysics>,
    pub hulls: Vec<ShipHull>,
    pub economies: Vec<ShipEconomy>,
    pub techs: Vec<ShipTech>,
    pub navs: Vec<ShipNav>,
    pub combats: Vec<ShipCombat>,
    pub intels: Vec<ShipIntel>,
    pub events: Vec<Vec<GameEvent>>,

    // Dynamic world objects
    pub entities: Vec<NonCivEntity>,
    pub torpedoes: Vec<Torpedo>,
    pub blackholes: Vec<MiniBlackhole>,
    pub tracers: Vec<CombatTracer>,
    pub debris: Vec<DebrisField>,

    // Deterministic per-civ exploration & movement trace history
    history: WorldHistory,

    // Reusable scratch buffers to avoid allocations in hot loops.
    ai_cmd_buf: Vec<Command>,
    debris_pos_buf: Vec<(u32, Vec2, Vec2)>,
    physics_snapshot: Vec<ShipPhysics>,
    visible_bh_buf: Vec<MiniBlackhole>,
}

impl GameWorld {
    pub fn static_catalog() -> StaticCatalog {
        StaticCatalog {
            map_half_size: MAP_HALF_SIZE,
            facility_slots: FACILITY_SLOTS,
            gate_activate_time: GATE_ACTIVATE_TIME,
            gate_dock_radius: GATE_DOCK_RADIUS,
            gate_extract_radius: GATE_EXTRACT_RADIUS,
            base_factory_work_rate: BASE_FACTORY_WORK_RATE,
            base_pop_growth_rate: BASE_POP_GROWTH_RATE,
            crew_activate_rate: CREW_ACTIVATE_RATE,
            crew_transfer_rate: CREW_TRANSFER_RATE,
            star_harvest_ramp_margin: STAR_HARVEST_RAMP_MARGIN,
            planet_extract_range_factor: PLANET_EXTRACT_RANGE_FACTOR,
            planet_extract_range_bonus: PLANET_EXTRACT_RANGE_BONUS,
            planet_harvest_ramp_ratio: PLANET_HARVEST_RAMP_RATIO,
            harvest_eff_min: HARVEST_EFF_MIN,
            harvest_eff_max: HARVEST_EFF_MAX,
            unequip_time_ratio: UNEQUIP_TIME_RATIO,
            dismantle_refund_ratio: DISMANTLE_REFUND_RATIO,
            dismantle_work_ratio: DISMANTLE_WORK_RATIO,
            blueprints: &BLUEPRINTS,
            techs: &TECHS,
            special_projects: &SPECIAL_PROJECTS,
        }
    }

    pub fn new(config: MatchConfig) -> Self {
        let ai_count = config.ai_count.clamp(MIN_AI_COUNT, MAX_AI_COUNT);
        let total_ships = 1 + ai_count;
        let years_per_second = config
            .years_per_second
            .clamp(MIN_YEARS_PER_SECOND, MAX_YEARS_PER_SECOND);
        let galaxy = Galaxy::generate(config.seed, total_ships, config.galaxy_config());
        let mut rng = Rng::new(config.seed ^ 0x517c_c1b7_2722_0a95);

        let mut world = Self {
            tick: 0,
            time: 0.0,
            years_per_second,
            research_progress_multiplier: config.effective_research_progress_multiplier(),
            paused: false,
            galaxy,
            rng: Rng::new(config.seed ^ 0xa076_1d64_78bd_642f),
            next_item_id: 1,
            next_entity_id: 1,
            metas: Vec::with_capacity(total_ships),
            physics: Vec::with_capacity(total_ships),
            hulls: Vec::with_capacity(total_ships),
            economies: Vec::with_capacity(total_ships),
            techs: Vec::with_capacity(total_ships),
            navs: Vec::with_capacity(total_ships),
            combats: Vec::with_capacity(total_ships),
            intels: Vec::with_capacity(total_ships),
            events: Vec::with_capacity(total_ships),
            entities: Vec::new(),
            torpedoes: Vec::new(),
            blackholes: Vec::new(),
            tracers: Vec::new(),
            debris: Vec::new(),
            history: WorldHistory::new(total_ships),
            ai_cmd_buf: Vec::with_capacity(16),
            debris_pos_buf: Vec::with_capacity(16),
            physics_snapshot: Vec::with_capacity(total_ships),
            visible_bh_buf: Vec::with_capacity(8),
        };

        // Spawn human player as ShipId 0.
        world.spawn_ship(
            config.player_name,
            config.player_color,
            true,
            None,
            0,
            &mut rng,
        );

        // Spawn homogeneous AI civilizations.
        for i in 0..ai_count {
            let (name, color, personality) = AI_ROSTER[i % AI_ROSTER.len()];
            world.spawn_ship(
                name.to_string(),
                color.to_string(),
                false,
                Some(personality),
                i + 1,
                &mut rng,
            );
        }

        // Spawn initial Gate Guardian drones patrolling every warp gate.
        let gate_count = world.galaxy.gates.len();
        for g_idx in 0..gate_count {
            world.spawn_gate_guardians(g_idx as u8);
        }

        // Initial sensor sweep so starting system planets are discovered at t=0.
        world.update_intel();
        world.history.record_tick(
            world.tick,
            &world.galaxy,
            &world.physics,
            &world.intels,
            &world.techs,
        );
        world
    }

    pub(crate) fn ai_personality(ship_id: ShipId) -> AiPersonality {
        // Keep the legacy roster for slots 1 and up. Slot 0 gets the initial
        // roster personality when it is not controlled by a player.
        AI_ROSTER[(ship_id as usize).saturating_sub(1) % AI_ROSTER.len()].2
    }

    fn alloc_entity_id(&mut self) -> NonCivId {
        let id = self.next_entity_id;
        self.next_entity_id += 1;
        id
    }

    /// Ensure `gate_id` has a fresh pair of patrolling Gate Guardian drones.
    pub(crate) fn spawn_gate_guardians(&mut self, gate_id: u8) {
        let Some(gate) = self.galaxy.gates.get(gate_id as usize).cloned() else {
            return;
        };
        // Remove any prior guardians for this gate before spawning a fresh pair.
        self.entities
            .retain(|e| e.anchor_gate_id() != Some(gate_id));
        for slot in 0..GATE_GUARDIANS_PER_GATE {
            let id = self.alloc_entity_id();
            self.entities
                .push(NonCivEntity::new_gate_guardian(id, &gate, slot as u8));
        }
    }

    fn alloc_item(&mut self, blueprint: BlueprintId) -> ModuleItem {
        let id = self.next_item_id;
        self.next_item_id += 1;
        ModuleItem {
            item_id: id,
            blueprint,
        }
    }

    fn spawn_ship(
        &mut self,
        name: String,
        color: String,
        is_human: bool,
        personality: Option<AiPersonality>,
        spawn_index: usize,
        rng: &mut Rng,
    ) {
        let id = self.metas.len() as ShipId;
        let star_id = self.galaxy.spawn_star_ids[spawn_index % self.galaxy.spawn_star_ids.len()];
        let star = &self.galaxy.stars[star_id as usize];

        // Start in a clean circular orbit outside the innermost lane of the starter star.
        let angle = rng.range_f64(0.0, TAU);
        let orbit_r = 340.0;
        let radial = Vec2::from_angle(angle);
        let pos = star.pos + radial * orbit_r;
        let speed = (star.mu / orbit_r).sqrt();
        let tangent = Vec2::new(-radial.y, radial.x);
        let vel = tangent * speed;

        let mut slots = [FacilitySlot::Empty; FACILITY_SLOTS];
        let starter_equipped = [
            BlueprintId::ResearchLab,
            BlueprintId::DefenseDrones,
        ];
        for (i, &bp) in starter_equipped.iter().enumerate() {
            let item = self.alloc_item(bp);
            slots[i] = FacilitySlot::active(item, FacilityMode::Normal);
        }

        let mut econ = ShipEconomy {
            resources: ResourcePool::new(92.0, 80.0, 62.0),
            caps: ResourcePool::new(BASE_FUEL_CAP, BASE_BIOMASS_CAP, BASE_MINERAL_CAP),
            population: 24.0,
            max_population: BASE_POP_CAP,
            active_ratio: 0.5,
            standby_crew: 0.0,
            biomass_depleted: false,
            slots,
            inventory: Vec::with_capacity(2),
            auto_equip: true,
            factory_queue: Vec::new(),
            factory_progress: 0.0,
            active_special_project: None,
            star_harvest_ramp: HarvestRamp::default(),
            planet_harvest_ramp: HarvestRamp::default(),
            rates: EconomyRates::default(),
        };

        let mut tech = ShipTech::default();
        // Opening grants must not bypass the extraction race.
        for _ in 0..3 {
            let mut available = [TechId::WidebandSensors; TECH_COUNT];
            let mut count = 0usize;
            for &tid in &ALL_TECHS {
                if tid.spec().category != TechCategory::Extraction && tech.can_research(tid) {
                    available[count] = tid;
                    count += 1;
                }
            }
            if count == 0 {
                break;
            }
            let chosen = available[rng.range_usize(count)];
            tech.completed_mask |= chosen.bit();
            tech.progress[chosen.index()] = chosen.spec().cost;
        }

        econ.upgrade_facilities(&tech);
        econ.snap_workers_to_targets();

        // Draw two different cargo modules after applying the starting tech grants.
        let mut unlocked = [BlueprintId::ResearchLab; BLUEPRINTS.len()];
        let mut count = 0;
        for spec in &BLUEPRINTS {
            if tech.blueprint_unlocked(spec.id) {
                unlocked[count] = spec.id;
                count += 1;
            }
        }
        for _ in 0..2 {
            let pick = rng.range_usize(count);
            econ.inventory.push(self.alloc_item(unlocked[pick]));
            count -= 1;
            unlocked[pick] = unlocked[count];
        }

        // Pick an initial available research project so labs tick immediately.
        let initial_pref = [
            TechId::WidebandSensors,
            TechId::IonInjectors,
            TechId::AncientCipher,
        ];
        if let Some(first_proj) = initial_pref
            .into_iter()
            .find(|&tid| tech.can_research(tid))
            .or_else(|| ALL_TECHS.into_iter().find(|&tid| tech.can_research(tid)))
        {
            tech.active_projects.push(first_proj);
        }
        let starting_max_hp = BASE_MAX_HP + tech.max_hp_bonus();

        let mut nav = ShipNav::default();
        // Start with gentle star orbit engaged on starter star so ships don't drift off unguided.
        nav.mode = NavMode::Autopilot;
        nav.route.push(RouteStop::OrbitStar {
            star_id,
            radius: orbit_r,
            direction: 1,
        });

        self.metas.push(ShipMeta {
            id,
            name,
            color,
            is_human,
            personality,
        });
        self.physics.push(ShipPhysics {
            pos,
            vel,
            thrust: Vec2::ZERO,
            heading: vel.angle(),
            engine_power: 0.0,
            gravity: Vec2::ZERO,
            drive_penalty: Vec2::ZERO,
            net_accel: Vec2::ZERO,
            alive: true,
            extracted: false,
            death_reason: None,
            wormhole_cooldown: 0.0,
        });
        self.hulls.push(ShipHull {
            hp: starting_max_hp,
            max_hp: starting_max_hp,
            taking_wall_damage: false,
        });
        self.economies.push(econ);
        self.techs.push(tech);
        self.navs.push(nav);
        self.combats.push(ShipCombat::default());
        self.intels.push(ShipIntel::new(
            self.galaxy.stars.len(),
            self.galaxy.planets.len(),
            self.galaxy.spawn_star_ids.len().max(8),
        ));
        self.events.push(Vec::with_capacity(MAX_EVENTS_PER_SHIP));
    }

    fn push_event(&mut self, ship_id: ShipId, event: GameEvent) {
        let log = &mut self.events[ship_id as usize];
        if log.len() >= MAX_EVENTS_PER_SHIP {
            log.remove(0);
        }
        log.push(event);
    }

    fn broadcast_event(&mut self, event: GameEvent) {
        for ship_id in 0..self.metas.len() {
            let log = &mut self.events[ship_id];
            if log.len() >= MAX_EVENTS_PER_SHIP {
                log.remove(0);
            }
            log.push(event.clone());
        }
    }

    pub fn apply_command(&mut self, ship_id: ShipId, cmd: Command) {
        let idx = ship_id as usize;
        if idx >= self.metas.len() {
            return;
        }
        // Pacing is independent of the issuing ship, but cannot change a frozen match.
        if let Command::SetPaused { paused } = cmd {
            if !self.is_finished() {
                self.paused = paused;
            }
            return;
        }
        if let Command::SetGameSpeed { speed } = cmd {
            if speed.is_finite() && !self.is_finished() {
                self.years_per_second = speed.clamp(MIN_YEARS_PER_SECOND, MAX_YEARS_PER_SECOND);
            }
            return;
        }
        if !self.physics[idx].alive || self.physics[idx].extracted {
            return;
        }

        match cmd {
            Command::SetPaused { .. } | Command::SetGameSpeed { .. } => {}
            Command::SetManualThrust { x, y } => {
                if !x.is_finite() || !y.is_finite() {
                    return;
                }
                let t = Vec2::new(x, y).clamped_len(1.0);
                self.physics[idx].thrust = t;
                self.navs[idx].enter_manual();
            }
            Command::CutThrust => {
                self.physics[idx].thrust = Vec2::ZERO;
                self.navs[idx].enter_manual();
            }
            Command::SetCruiseSpeed { speed } => {
                if speed.is_finite() {
                    self.navs[idx].cruise_speed = speed.clamp(MIN_CRUISE_SPEED, MAX_CRUISE_SPEED);
                }
            }
            Command::SetRoute { stops } => {
                self.navs[idx].route = stops;
                if self.navs[idx].route.is_empty() {
                    self.navs[idx].enter_manual();
                } else {
                    self.navs[idx].enter_autopilot();
                }
            }
            Command::PushRouteStop { stop } => {
                let nav = &mut self.navs[idx];
                if nav.route.len() < 12 {
                    // A locked destination has already been reached. Depart
                    // immediately rather than queuing behind a perpetual lock.
                    if nav.lock_matches_route() {
                        nav.route.remove(0);
                    }
                    nav.route.push(stop);
                    nav.enter_autopilot();
                }
            }
            Command::ClearRoute => {
                self.navs[idx].route.clear();
                self.navs[idx].enter_manual();
                self.physics[idx].thrust = Vec2::ZERO;
            }
            Command::SetActivePopRatio { ratio } => {
                if ratio.is_finite() {
                    let clamped = ratio.clamp(0.0, 1.0);
                    let econ = &mut self.economies[idx];
                    if econ.resources.biomass > 0.5 || clamped == 0.0 {
                        econ.active_ratio = clamped;
                        if clamped > 0.0 {
                            econ.biomass_depleted = false;
                        }
                        econ.recompute_worker_targets();
                    }
                }
            }
            Command::EquipModule {
                slot_index,
                item_id,
            } => {
                if slot_index >= FACILITY_SLOTS {
                    return;
                }
                let econ = &mut self.economies[idx];
                // Unequipping takes time, so modules may only be equipped into empty slots.
                if !econ.slots[slot_index].is_empty() {
                    return;
                }
                if let Some(inv_pos) = econ.inventory.iter().position(|m| m.item_id == item_id) {
                    let item = econ.inventory.remove(inv_pos);
                    econ.slots[slot_index] = FacilitySlot::equipping(item);
                    econ.recompute_caps();
                    econ.recompute_worker_targets();
                }
            }
            Command::UnequipSlot { slot_index } => {
                if slot_index >= FACILITY_SLOTS {
                    return;
                }
                let econ = &mut self.economies[idx];
                match econ.slots[slot_index] {
                    FacilitySlot::Empty | FacilitySlot::Unequipping { .. } => {}
                    FacilitySlot::Equipping {
                        module,
                        remaining,
                        total,
                    } => {
                        let elapsed = (total - remaining).max(0.0);
                        if elapsed <= 0.05 {
                            econ.inventory.push(module);
                            econ.slots[slot_index] = FacilitySlot::Empty;
                        } else {
                            econ.slots[slot_index] =
                                FacilitySlot::unequipping_partial(module, elapsed);
                        }
                        econ.recompute_caps();
                        econ.recompute_worker_targets();
                    }
                    FacilitySlot::Active {
                        module, workers, ..
                    } => {
                        if workers > 0.0 {
                            let other_workers: f64 = econ
                                .slots
                                .iter()
                                .enumerate()
                                .filter(|&(i, _)| i != slot_index)
                                .map(|(_, s)| s.workers())
                                .sum();
                            econ.standby_crew = (econ.standby_crew + workers)
                                .min((econ.population - other_workers).max(0.0));
                        }
                        econ.slots[slot_index] = FacilitySlot::unequipping(module);
                        econ.recompute_caps();
                        econ.recompute_worker_targets();
                    }
                }
            }
            Command::SetSlotMode { slot_index, mode } => {
                if slot_index >= FACILITY_SLOTS {
                    return;
                }
                if let FacilitySlot::Active {
                    mode: ref mut slot_mode,
                    ..
                } = self.economies[idx].slots[slot_index]
                {
                    *slot_mode = mode;
                    self.economies[idx].recompute_worker_targets();
                }
            }
            Command::SetAutoEquip { enabled } => {
                self.economies[idx].auto_equip = enabled;
            }
            Command::QueueFactory { blueprint } => {
                if !self.techs[idx].blueprint_unlocked(blueprint) {
                    return;
                }
                let econ = &mut self.economies[idx];
                if econ.factory_queue.len() >= 8 {
                    return;
                }
                let spec = blueprint.spec();
                if econ.resources.spend(&spec.build_cost) {
                    econ.factory_queue.push(FactoryJob::Build {
                        blueprint,
                        paid_for: blueprint,
                    });
                }
            }
            Command::DismantleModule { item_id } => {
                let econ = &mut self.economies[idx];
                if econ.factory_queue.len() >= 8 {
                    return;
                }
                if let Some(inv_pos) = econ.inventory.iter().position(|m| m.item_id == item_id) {
                    let module = econ.inventory.remove(inv_pos);
                    econ.factory_queue.push(FactoryJob::Dismantle { module });
                }
            }
            Command::CancelFactoryQueue { queue_index } => {
                let econ = &mut self.economies[idx];
                if queue_index < econ.factory_queue.len() {
                    let job = econ.factory_queue.remove(queue_index);
                    match job {
                        FactoryJob::Build { paid_for, .. } => {
                            let cost = paid_for.spec().build_cost;
                            let caps = econ.caps;
                            // Refund 80% on cancel.
                            econ.resources
                                .add_clamped(ResourceKind::Fuel, cost.fuel * 0.8, caps.fuel);
                            econ.resources.add_clamped(
                                ResourceKind::Biomass,
                                cost.biomass * 0.8,
                                caps.biomass,
                            );
                            econ.resources.add_clamped(
                                ResourceKind::Mineral,
                                cost.mineral * 0.8,
                                caps.mineral,
                            );
                        }
                        FactoryJob::Dismantle { module } => {
                            econ.inventory.push(module);
                        }
                    }
                    if queue_index == 0 {
                        econ.factory_progress = 0.0;
                    }
                }
            }
            Command::SetDebrisSalvageOrder { debris_id, order } => {
                if let Some(deb) = self.debris.iter_mut().find(|d| d.id == debris_id) {
                    deb.set_order_for(ship_id, &order);
                }
            }
            Command::SetResearchProjects { projects } => {
                if self.research_reserved(idx) {
                    return;
                }
                let tech = &mut self.techs[idx];
                tech.active_projects.clear();
                if let Some(id) = projects.into_iter().find(|&id| tech.can_research(id)) {
                    tech.active_projects.push(id);
                }
            }
            Command::SetTargetShip { target_id } => {
                if let Some(tid) = target_id {
                    if tid == ship_id || (tid as usize) >= self.metas.len() {
                        return;
                    }
                    self.combats[idx].target = Some(CombatTarget::Ship { id: tid });
                } else {
                    self.combats[idx].target = None;
                }
            }
            Command::SetTargetEntity { target_id } => {
                if let Some(eid) = target_id {
                    if !self.entities.iter().any(|e| e.id == eid && e.alive) {
                        return;
                    }
                    self.combats[idx].target = Some(CombatTarget::Entity { id: eid });
                } else {
                    self.combats[idx].target = None;
                }
            }
            Command::SetAutoEngage { enabled } => {
                self.combats[idx].auto_engage = enabled;
            }
            Command::LaunchTorpedo { vx, vy } => {
                let velocity = Vec2::new(vx, vy);
                let speed_sq = velocity.len_sq();
                if !speed_sq.is_finite() || speed_sq == 0.0 {
                    return;
                }
                let econ = &mut self.economies[idx];
                let Some((slot, bp)) = self.combats[idx].ready_slot(econ, FacilityKind::TorpedoLauncher)
                else {
                    return;
                };
                let weapon = bp.spec().weapon.unwrap();
                if econ.resources.fuel < weapon.fuel_per_shot {
                    return;
                }
                econ.resources.fuel -= weapon.fuel_per_shot;
                econ.rates.flows.fuel_out_weapons += weapon.fuel_per_shot / WEAPON_FUEL_RATE_TAU;
                self.combats[idx].cooldowns[slot] = weapon.cooldown;
                self.torpedoes.push(Torpedo {
                    id: self.next_entity_id,
                    owner: ship_id,
                    pos: self.physics[idx].pos,
                    vel: velocity.clamped_len(weapon.range),
                    lifetime: TORPEDO_LIFETIME,
                });
                self.next_entity_id += 1;
            }
            Command::Teleport { x, y } => {
                if !x.is_finite() || !y.is_finite() {
                    return;
                }
                if let Some((slot_i, bp)) =
                    self.combats[idx].ready_slot(&self.economies[idx], FacilityKind::Teleporter)
                {
                    let ability = bp.spec().ability.unwrap();
                    if self.economies[idx].resources.fuel >= ability.fuel_cost {
                        let origin = self.physics[idx].pos;
                        let raw_delta = Vec2::new(x, y) - origin;
                        if raw_delta.len_sq() < 1.0 {
                            return;
                        }
                        let target = origin + raw_delta.clamped_len(ability.range);
                        // Prevent blinking directly inside a star core.
                        let inside_star = self.galaxy.stars.iter().any(|s| {
                            let safe = s.radius + SHIP_RADIUS + 14.0;
                            s.pos.dist_sq(target) < safe * safe
                        });
                        if inside_star {
                            return;
                        }
                        self.economies[idx].resources.fuel -= ability.fuel_cost;
                        self.economies[idx].rates.flows.fuel_out_weapons +=
                            ability.fuel_cost / WEAPON_FUEL_RATE_TAU;
                        self.combats[idx].cooldowns[slot_i] = ability.cooldown;
                        self.physics[idx].pos = target;
                        if matches!(self.navs[idx].mode, NavMode::Orbiting | NavMode::Following) {
                            self.navs[idx].enter_autopilot();
                        }
                        let tracer_id = self.next_entity_id;
                        self.next_entity_id += 1;
                        self.tracers.push(CombatTracer {
                            id: tracer_id,
                            kind: ProjectileKind::TeleportBlink,
                            attacker: ship_id,
                            from: origin,
                            to: target,
                            hit: true,
                            ttl: 0.55,
                            max_ttl: 0.55,
                        });
                    }
                }
            }
            Command::SpawnBlackhole { x, y } => {
                if !x.is_finite() || !y.is_finite() {
                    return;
                }
                if let Some((slot_i, bp)) =
                    self.combats[idx].ready_slot(&self.economies[idx], FacilityKind::BlackholeGenerator)
                {
                    let ability = bp.spec().ability.unwrap();
                    if self.economies[idx].resources.fuel >= ability.fuel_cost {
                        let origin = self.physics[idx].pos;
                        let target = origin + (Vec2::new(x, y) - origin).clamped_len(ability.range);
                        let inside_star = self.galaxy.stars.iter().any(|s| {
                            let safe = s.radius + MINI_BLACKHOLE_RADIUS + 12.0;
                            s.pos.dist_sq(target) < safe * safe
                        });
                        if inside_star {
                            return;
                        }
                        self.economies[idx].resources.fuel -= ability.fuel_cost;
                        self.economies[idx].rates.flows.fuel_out_weapons +=
                            ability.fuel_cost / WEAPON_FUEL_RATE_TAU;
                        self.combats[idx].cooldowns[slot_i] = ability.cooldown;
                        let bh_id = self.next_entity_id;
                        self.next_entity_id += 1;
                        self.blackholes.push(MiniBlackhole {
                            id: bh_id,
                            owner: ship_id,
                            pos: target,
                            radius: MINI_BLACKHOLE_RADIUS,
                            mu: MINI_BLACKHOLE_MU,
                            remaining: ability.duration,
                            max_lifetime: ability.duration,
                        });
                    }
                }
            }
            Command::StartSpecialProject { project_id } => {
                let Some(proj) = self
                    .galaxy
                    .special_projects
                    .iter()
                    .find(|p| p.id == project_id && !p.completed)
                else {
                    return;
                };
                if !self.is_ship_orbiting_project_host(idx, proj.host) {
                    return;
                }
                let queue = proj.kind.spec().queue;
                self.economies[idx].active_special_project = Some(project_id);
                if queue == SpecialProjectQueue::Research {
                    self.techs[idx].active_projects.clear();
                }
            }
            Command::CancelSpecialProject => {
                self.economies[idx].active_special_project = None;
            }
        }
    }

    fn research_reserved(&self, idx: usize) -> bool {
        self.economies[idx].active_special_project.is_some_and(|id| {
            self.galaxy.special_projects.iter().any(|p| {
                p.id == id && p.kind.spec().queue == SpecialProjectQueue::Research
            })
        })
    }

    /// Whether `ship_idx` is currently orbiting the star or planet hosting a special project.
    pub fn is_ship_orbiting_project_host(&self, ship_idx: usize, host: ProjectHost) -> bool {
        let pos = self.physics[ship_idx].pos;
        match host {
            ProjectHost::Star { star_id } => {
                if matches!(
                    self.navs[ship_idx].lock,
                    Some(OrbitFollowLock::OrbitStar { star_id: s, .. }) if s == star_id
                ) {
                    return true;
                }
                let star = &self.galaxy.stars[star_id as usize];
                let orbit_zone = star.radius + 360.0;
                pos.dist_sq(star.pos) <= orbit_zone * orbit_zone
            }
            ProjectHost::Planet { planet_id } => {
                if matches!(
                    self.navs[ship_idx].lock,
                    Some(OrbitFollowLock::OrbitPlanet { planet_id: p, .. }) if p == planet_id
                ) {
                    return true;
                }
                let planet = &self.galaxy.planets[planet_id as usize];
                let star = &self.galaxy.stars[planet.star_id as usize];
                let p_pos = planet.position_at(star.pos, self.time);
                let zone = planet.extract_distance();
                pos.dist_sq(p_pos) <= zone * zone
            }
        }
    }

    /// A match runs until every civilization has been destroyed or extracted.
    pub fn is_finished(&self) -> bool {
        !self.physics.iter().any(|ship| ship.alive && !ship.extracted)
    }

    /// Advance the entire simulation by `steps` fixed ticks (each `SIM_DT = 1/60s`).
    pub fn step_ticks(&mut self, steps: u32) {
        if self.paused {
            return;
        }
        for _ in 0..steps {
            if self.is_finished() {
                break;
            }
            self.step_one_tick();
        }
    }

    // A closed loop has no independent position to anchor a fixed-offset formation.
    // Its members can still rendezvous using ordinary thrust. Ignore inactive routes.
    fn cyclic_followers(&self) -> [bool; MAX_AI_COUNT + 1] {
        let next = |i: usize| {
            let nav = &self.navs[i];
            if !matches!(nav.mode, NavMode::Autopilot | NavMode::Following)
                || !self.physics[i].alive || self.physics[i].extracted
            {
                return None;
            }
            let RouteStop::FollowShip { target_id, .. } = nav.route.first()? else {
                return None;
            };
            let j = *target_id as usize;
            let seen = self.intels[i].last_seen_ships.get(j)?.as_ref()?;
            (seen.dist_sq(self.physics.get(j)?.pos) < 1.0).then_some(j)
        };
        let mut visited_from = [usize::MAX; MAX_AI_COUNT + 1];
        let mut cyclic = [false; MAX_AI_COUNT + 1];
        for start in 0..self.navs.len() {
            let mut i = start;
            while visited_from[i] == usize::MAX {
                visited_from[i] = start;
                let Some(target) = next(i) else { break };
                i = target;
                if visited_from[i] == start {
                    // Mark only the loop, not a one-way follower leading into it.
                    while !cyclic[i] {
                        cyclic[i] = true;
                        i = next(i).expect("every cycle member has a follow target");
                    }
                    break;
                }
            }
        }
        cyclic
    }

    fn step_one_tick(&mut self) {
        let dt = SIM_DT;
        self.tick += 1;
        self.time += dt;

        // 1. Advance 4 Walls of Death.
        self.galaxy
            .walls
            .step(self.time, dt, self.galaxy.wall_min_half);

        // Expire before AI decisions and extraction on the closing tick.
        // When an active gate closes and returns to dormant, respawn its Gate Guardian drones.
        let mut respawn_gates: [Option<u8>; 12] = [None; 12];
        let mut respawn_count = 0usize;
        for gate in &mut self.galaxy.gates {
            if matches!(gate.status, GateStatus::Active { closes_at_tick } if self.tick >= closes_at_tick) {
                gate.status = GateStatus::Dormant;
                if respawn_count < respawn_gates.len() {
                    respawn_gates[respawn_count] = Some(gate.id);
                    respawn_count += 1;
                }
            }
        }
        for gate_id in respawn_gates[..respawn_count].iter().flatten() {
            self.spawn_gate_guardians(*gate_id);
        }

        // Expire dynamic mini blackholes.
        if !self.blackholes.is_empty() {
            self.blackholes.retain_mut(|bh| {
                bh.remaining -= dt;
                bh.remaining > 0.0
            });
        }

        // 2. Periodically run homogeneous AI brains.
        if self.tick % AI_THINK_INTERVAL_TICKS == 0 {
            self.run_ai_decisions();
        }

        // 3. Refresh debris positions buffer for autopilot LootDebris.
        self.debris_pos_buf.clear();
        for d in &self.debris {
            self.debris_pos_buf.push((d.id, d.pos, d.vel));
        }

        // 4. Step physics for every living ship.
        // Step non-Following ships first so ships in locked Following state read their
        // target's exact current-tick position & velocity with zero 1-tick lag.
        let ship_count = self.metas.len();
        let cyclic = self.cyclic_followers();
        let mut deferred = [false; MAX_AI_COUNT + 1];

        for pass in 0..2 {
            if pass == 1 && !deferred[..ship_count].contains(&true) {
                break;
            }
            self.physics_snapshot.clear();
            self.physics_snapshot.extend_from_slice(&self.physics);
            for i in 0..ship_count {
                if !self.physics[i].alive || self.physics[i].extracted {
                    continue;
                }
                if pass == 0 {
                    deferred[i] = self.navs[i].mode == NavMode::Following && !cyclic[i];
                }
                if deferred[i] != (pass == 1) {
                    continue;
                }
                let fuel = self.economies[i].resources.fuel;
                let fuel_eff = self.techs[i].fuel_efficiency_mult();
                let solar_mult = self.techs[i].solar_refuel_mult();
                let wormhole_stabilized = self.techs[i].has_wormhole_travel();
                let targets = DynamicTargets {
                    ships: &self.physics_snapshot,
                    allow_follow_lock: !cyclic[i],
                    last_seen_ships: &self.intels[i].last_seen_ships,
                    debris_positions: &self.debris_pos_buf,
                };

                let out = step_ship_physics(
                    &mut self.physics[i],
                    &mut self.navs[i],
                    fuel,
                    fuel_eff,
                    solar_mult,
                    &mut self.economies[i].star_harvest_ramp,
                    wormhole_stabilized,
                    &self.galaxy,
                    self.time,
                    dt,
                    Some(&targets),
                    &self.blackholes,
                );

                if out.advance_stop && !self.navs[i].route.is_empty() {
                    self.navs[i].route.remove(0);
                    if self.navs[i].route.is_empty() {
                        self.navs[i].enter_manual();
                        self.physics[i].thrust = Vec2::ZERO;
                    } else {
                        self.navs[i].enter_autopilot();
                    }
                }

                let econ = &mut self.economies[i];
                let fuel_cap = econ.caps.fuel;
                let fuel_delta = out.fuel_refilled - out.fuel_spent;
                econ.resources
                    .add_clamped(ResourceKind::Fuel, fuel_delta, fuel_cap);
                econ.rates.fuel_net = fuel_delta / dt;
                econ.rates.refueling_star = out.refueling_star;
                econ.rates.star_harvest_efficiency = out.star_harvest_efficiency;
                econ.rates.star_harvest_ramping = out.star_harvest_ramping;
                econ.rates.pulsar_bonus = out.pulsar_bonus;
                econ.rates.flows.fuel_in_solar = out.fuel_refilled / dt;
                econ.rates.flows.fuel_out_engines = out.fuel_spent / dt;
                econ.rates.flows.fuel_out_weapons *= (1.0 - dt / WEAPON_FUEL_RATE_TAU).max(0.0);
                if econ.rates.flows.fuel_out_weapons < 1e-4 {
                    econ.rates.flows.fuel_out_weapons = 0.0;
                }
                econ.rates.flows.mineral_out_weapons *= (1.0 - dt / WEAPON_FUEL_RATE_TAU).max(0.0);
                if econ.rates.flows.mineral_out_weapons < 1e-4 {
                    econ.rates.flows.mineral_out_weapons = 0.0;
                }

                if out.star_impact {
                    self.kill_ship(i as ShipId, DeathReason::StarImpact);
                    continue;
                }
                let collision_dmg = out.planet_impact_damage + out.blackhole_impact_damage;
                if collision_dmg > 0.0 {
                    self.hulls[i].hp -= collision_dmg;
                    if self.hulls[i].hp <= 0.0 {
                        self.kill_ship(i as ShipId, DeathReason::HullDestroyed);
                        continue;
                    }
                }

                // Death Wall damage check.
                let outside = self.galaxy.walls.is_outside(self.physics[i].pos);
                let was_outside = self.hulls[i].taking_wall_damage;
                self.hulls[i].taking_wall_damage = outside;
                if outside {
                    if !was_outside {
                        self.push_event(i as ShipId, GameEvent::WallWarning { time: self.time });
                    }
                    self.hulls[i].hp -= WALL_DPS * dt;
                    if self.hulls[i].hp <= 0.0 {
                        self.kill_ship(i as ShipId, DeathReason::DeathWall);
                    }
                }
            }
        }

        // 4b. Step autonomous non-civ entities (e.g., Gate Guardian drones).
        self.step_non_civ_entities(dt);

        // 5. Economy, facility equip timers, planet extraction, population, factories, research.
        self.step_economy_and_research(dt);

        // 6. Warp Gates (activation & extraction victory).
        self.step_warp_gates(dt);

        // 7. Intel / Fog of War update.
        self.update_intel();

        // 8. Combat and debris looting.
        self.step_combat_and_loot(dt);

        // 9. Record per-civilization fog sweeps and movement/visibility history.
        self.history.record_tick(
            self.tick,
            &self.galaxy,
            &self.physics,
            &self.intels,
            &self.techs,
        );
    }

    fn run_ai_decisions(&mut self) {
        let ship_count = self.metas.len();
        for i in 0..ship_count {
            let Some(personality) = self.metas[i].personality else {
                continue;
            };
            if !self.physics[i].alive || self.physics[i].extracted {
                continue;
            }
            self.ai_cmd_buf.clear();
            self.visible_bh_buf.clear();
            let pos = self.physics[i].pos;
            let sensor = self.intels[i].sensor_range;
            let wh_vis = self.techs[i].has_wormhole_vision();
            for bh in &self.blackholes {
                if bh.owner == i as ShipId
                    || self.galaxy.can_see_lv1_ex(pos, bh.pos, sensor, wh_vis)
                    || self.galaxy.is_pulsar_exposed(bh.pos)
                {
                    self.visible_bh_buf.push(*bh);
                }
            }
            {
                let ctx = AiContext {
                    ship_id: i as ShipId,
                    personality,
                    time: self.time,
                    galaxy: &self.galaxy,
                    metas: &self.metas,
                    physics: &self.physics,
                    hulls: &self.hulls,
                    economies: &self.economies,
                    techs: &self.techs,
                    navs: &self.navs,
                    combats: &self.combats,
                    intels: &self.intels,
                    entities: &self.entities,
                    debris: &self.debris,
                    visible_blackholes: &self.visible_bh_buf,
                };
                decide_ai_commands(&ctx, &mut self.rng, &mut self.ai_cmd_buf);
            }
            // Drain commands without cloning.
            while let Some(cmd) = self.ai_cmd_buf.pop() {
                self.apply_command(i as ShipId, cmd);
            }
        }
    }

    fn step_economy_and_research(&mut self, dt: f64) {
        let ship_count = self.metas.len();
        for i in 0..ship_count {
            if !self.physics[i].alive || self.physics[i].extracted {
                continue;
            }
            let pos = self.physics[i].pos;
            let bio_eff = self.techs[i].bio_efficiency_mult();
            let mining_mult = self.techs[i].mining_mult();
            let research_tech_mult = self.techs[i].research_mult();
            let hp_bonus = self.techs[i].max_hp_bonus();
            let desired_max_hp = BASE_MAX_HP + hp_bonus;
            let hull = &mut self.hulls[i];
            if (hull.max_hp - desired_max_hp).abs() > 0.1 {
                let delta = desired_max_hp - hull.max_hp;
                hull.max_hp = desired_max_hp;
                if delta > 0.0 {
                    hull.hp = (hull.hp + delta).min(desired_max_hp);
                }
            }
            let damaged_hull = hull.hp < hull.max_hp;

            let econ = &mut self.economies[i];

            // Advance equipping & unequipping timers.
            let mut slot_changed = false;
            let mut unequipped_modules: [Option<ModuleItem>; FACILITY_SLOTS] = [None; FACILITY_SLOTS];
            for (slot_idx, slot) in econ.slots.iter_mut().enumerate() {
                match *slot {
                    FacilitySlot::Equipping {
                        module, remaining, ..
                    } => {
                        let next_rem = remaining - dt;
                        if next_rem <= 0.0 {
                            *slot = FacilitySlot::active(module, FacilityMode::Normal);
                            slot_changed = true;
                        } else if let FacilitySlot::Equipping {
                            remaining: ref mut r,
                            ..
                        } = slot
                        {
                            *r = next_rem;
                        }
                    }
                    FacilitySlot::Unequipping {
                        module, remaining, ..
                    } => {
                        let next_rem = remaining - dt;
                        if next_rem <= 0.0 {
                            *slot = FacilitySlot::Empty;
                            unequipped_modules[slot_idx] = Some(module);
                            slot_changed = true;
                        } else if let FacilitySlot::Unequipping {
                            remaining: ref mut r,
                            ..
                        } = slot
                        {
                            *r = next_rem;
                        }
                    }
                    FacilitySlot::Empty | FacilitySlot::Active { .. } => {}
                }
            }
            for maybe_mod in unequipped_modules.into_iter().flatten() {
                econ.inventory.push(maybe_mod);
            }
            if slot_changed {
                econ.recompute_caps();
                econ.recompute_worker_targets();
            }

            // Planet orbit resource extraction (Biomass from Habitable, Mineral from Rocky, trace Fuel from Ringed).
            // First determine whether the ship is inside any planet's tighter ramp proximity zone.
            let locked_planet_id = match self.navs[i].lock {
                Some(crate::ship::OrbitFollowLock::OrbitPlanet { planet_id, .. }) => {
                    Some(planet_id)
                }
                _ => None,
            };
            let mut ramp_planet = None;
            let mut best_ramp_dist = f64::INFINITY;
            for planet in &self.galaxy.planets {
                let star = &self.galaxy.stars[planet.star_id as usize];
                if (star.pos.x - pos.x).abs() > 1300.0 || (star.pos.y - pos.y).abs() > 1300.0 {
                    continue;
                }
                let p_pos = planet.position_at(star.pos, self.time);
                let dist = p_pos.dist(pos);
                if dist <= planet.harvest_ramp_distance() {
                    let locked_matched = locked_planet_id.is_some() && ramp_planet == locked_planet_id;
                    if locked_planet_id == Some(planet.id)
                        || (!locked_matched && dist < best_ramp_dist)
                    {
                        best_ramp_dist = dist;
                        ramp_planet = Some(planet.id);
                    }
                }
            }
            let planet_eff = econ.planet_harvest_ramp.update(ramp_planet, dt);
            econ.rates.planet_harvest_efficiency = planet_eff;
            econ.rates.planet_harvest_ramping = ramp_planet.is_some();

            let mut biomass_gain = 0.0;
            let mut rocky_mineral_gain = 0.0;
            let mut ringed_mineral_gain = 0.0;
            let mut fuel_planet_gain = 0.0;
            let mut extracting_planet = None;
            let mut best_extract_dist = f64::INFINITY;
            for planet in &self.galaxy.planets {
                let star = &self.galaxy.stars[planet.star_id as usize];
                if (star.pos.x - pos.x).abs() > 1300.0 || (star.pos.y - pos.y).abs() > 1300.0 {
                    continue;
                }
                let p_pos = planet.position_at(star.pos, self.time);
                let dist = p_pos.dist(pos);
                let max_d = planet.extract_distance();
                if dist <= max_d {
                    let proximity = (1.0 - (dist / max_d) * 0.45).clamp(0.4, 1.0);
                    let eff = if ramp_planet == Some(planet.id) {
                        planet_eff
                    } else {
                        HARVEST_EFF_MIN
                    };
                    let locked_matched =
                        locked_planet_id.is_some() && extracting_planet == locked_planet_id;
                    if locked_planet_id == Some(planet.id)
                        || (!locked_matched && dist < best_extract_dist)
                    {
                        best_extract_dist = dist;
                        extracting_planet = Some(planet.id);
                    }
                    match planet.kind {
                        PlanetKind::Habitable => {
                            biomass_gain += PLANET_BIOMASS_EXTRACT_RATE * proximity * eff;
                        }
                        PlanetKind::Rocky => {
                            rocky_mineral_gain +=
                                PLANET_MINERAL_EXTRACT_RATE * mining_mult * proximity * eff;
                        }
                        PlanetKind::Ringed => {
                            fuel_planet_gain += PLANET_RINGED_FUEL_RATE * proximity * eff;
                            ringed_mineral_gain += 0.8 * mining_mult * proximity * eff;
                        }
                    }
                }
            }
            let mineral_gain = rocky_mineral_gain + ringed_mineral_gain;
            econ.rates.extracting_planet = extracting_planet;
            econ.rates.flows.biomass_in_planet = biomass_gain;
            econ.rates.flows.mineral_in_rocky = rocky_mineral_gain;
            econ.rates.flows.mineral_in_ringed = ringed_mineral_gain;
            econ.rates.flows.fuel_in_planet = fuel_planet_gain;

            // Step crew hibernation and inter-facility movement at fixed CREW_TRANSFER_RATE pop/yr.
            econ.step_crew_transfer(dt);

            // Active population & biomass consumption.
            let active_pop = econ.rates.active_population;
            let bio_burn = active_pop * BIOMASS_PER_ACTIVE_POP_SEC * bio_eff;
            let bio_net = biomass_gain - bio_burn;
            let caps = econ.caps;
            econ.resources
                .add_clamped(ResourceKind::Biomass, bio_net * dt, caps.biomass);
            econ.resources
                .add_clamped(ResourceKind::Mineral, mineral_gain * dt, caps.mineral);
            if fuel_planet_gain > 0.0 {
                econ.resources
                    .add_clamped(ResourceKind::Fuel, fuel_planet_gain * dt, caps.fuel);
                econ.rates.fuel_net += fuel_planet_gain;
            }

            let mut bio_just_depleted = false;
            if econ.resources.biomass <= 0.001 && (econ.active_ratio > 0.0 || active_pop > 0.0) {
                // Biomass depletion forces immediate cryo-shutdown of all active population!
                econ.active_ratio = 0.0;
                econ.biomass_depleted = true;
                bio_just_depleted = true;
                econ.step_crew_transfer(0.0);
            }

            // Evaluate per-slot facility outputs using each slot's actual staffed workers.
            let mut raw_research = 0.0;
            let mut hull_repair_hp_rate = 0.0;
            let mut hull_repair_min_rate = 0.0;
            let mut fuel_upkeep = 0.0;
            let mut drone_jamming = 0.0;
            let mut research_stations = 0usize;

            for slot in &econ.slots {
                if let FacilitySlot::Active {
                    module,
                    mode,
                    workers,
                    ..
                } = *slot
                {
                    if mode == FacilityMode::Off {
                        continue;
                    }
                    let spec = module.blueprint.spec();
                    let cap = f64::from(spec.workstations);
                    let staffed_workers = workers.min(cap);
                    if staffed_workers > 0.05 {
                        fuel_upkeep += spec.fuel_upkeep;
                    }
                    raw_research += staffed_workers * spec.research_per_worker;
                    if damaged_hull {
                        if let Some(repair) = spec.hull_repair {
                            let r_cap = f64::from(repair.workstations);
                            let hp_rate = workers.min(r_cap) * repair.hp_per_worker;
                            hull_repair_hp_rate += hp_rate;
                            hull_repair_min_rate += hp_rate * repair.mineral_per_hp;
                        }
                    }
                    if spec.kind == FacilityKind::Research {
                        research_stations += 1;
                    }
                    if let Some(w) = spec.weapon {
                        if spec.kind == FacilityKind::Drones && staffed_workers > 0.5 {
                            let staff_factor = (staffed_workers / cap.max(1.0)).clamp(0.25, 1.0);
                            drone_jamming += w.artillery_jamming * staff_factor;
                        }
                    }
                }
            }

            // Leave a maneuvering reserve so weak solar flux can restart a stranded ship.
            let powered_facilities = econ.resources.fuel >= 0.5 + fuel_upkeep * dt;
            let mut mineral_out_repair = 0.0;
            if powered_facilities {
                econ.resources
                    .add_clamped(ResourceKind::Fuel, -fuel_upkeep * dt, caps.fuel);
                if hull_repair_hp_rate > 0.0 && hull_repair_min_rate > 0.0 {
                    let hp_needed = (hull.max_hp - hull.hp).max(0.0);
                    let desired_hp = (hull_repair_hp_rate * dt).min(hp_needed);
                    let min_per_hp = hull_repair_min_rate / hull_repair_hp_rate;
                    let desired_min = desired_hp * min_per_hp;
                    let scale = if desired_min > 1e-12 {
                        (econ.resources.mineral / desired_min).clamp(0.0, 1.0)
                    } else {
                        1.0
                    };
                    let actual_hp = desired_hp * scale;
                    let actual_min = desired_min * scale;
                    if actual_hp > 0.0 {
                        hull.hp = (hull.hp + actual_hp).min(hull.max_hp);
                        econ.resources.mineral = (econ.resources.mineral - actual_min).max(0.0);
                        mineral_out_repair = actual_min / dt;
                    }
                }
            } else {
                fuel_upkeep = 0.0;
            }
            econ.rates.fuel_net -= fuel_upkeep;
            econ.rates.biomass_net = bio_net;
            econ.rates.mineral_net = mineral_gain - mineral_out_repair;
            econ.rates.flows.fuel_out_facilities = fuel_upkeep;
            econ.rates.flows.biomass_out_crew = bio_burn;
            econ.rates.flows.mineral_out_repair = mineral_out_repair;

            self.combats[i].drone_jamming = drone_jamming.min(0.60);

            // Constant population growth whenever biomass reserves exist.
            if econ.resources.biomass > 1.0 && econ.population < econ.max_population {
                let gained = econ.add_population(BASE_POP_GROWTH_RATE * dt);
                econ.rates.pop_growth = gained / dt;
            } else {
                econ.rates.pop_growth = 0.0;
            }

            // Built-in ship fabricator runs at a constant rate while powered.
            let factory_work = if powered_facilities {
                BASE_FACTORY_WORK_RATE
            } else {
                0.0
            };

            // Check active special project eligibility (must remain orbiting host while uncompleted).
            let mut active_sp_idx: Option<usize> = None;
            let mut active_sp_queue: Option<SpecialProjectQueue> = None;
            if let Some(pid) = econ.active_special_project {
                let valid = self
                    .galaxy
                    .special_projects
                    .iter()
                    .position(|p| p.id == pid && !p.completed);
                if let Some(sp_idx) = valid {
                    let host = self.galaxy.special_projects[sp_idx].host;
                    // Check orbit condition using immutable borrows before mutating economy.
                    let in_orbit = match host {
                        ProjectHost::Star { star_id } => {
                            matches!(
                                self.navs[i].lock,
                                Some(OrbitFollowLock::OrbitStar { star_id: s, .. }) if s == star_id
                            ) || {
                                let star = &self.galaxy.stars[star_id as usize];
                                let r = star.radius + 360.0;
                                pos.dist_sq(star.pos) <= r * r
                            }
                        }
                        ProjectHost::Planet { planet_id } => {
                            matches!(
                                self.navs[i].lock,
                                Some(OrbitFollowLock::OrbitPlanet { planet_id: p, .. }) if p == planet_id
                            ) || {
                                let planet = &self.galaxy.planets[planet_id as usize];
                                let star = &self.galaxy.stars[planet.star_id as usize];
                                let p_pos = planet.position_at(star.pos, self.time);
                                let z = planet.extract_distance();
                                pos.dist_sq(p_pos) <= z * z
                            }
                        }
                    };
                    if in_orbit {
                        active_sp_idx = Some(sp_idx);
                        active_sp_queue = Some(self.galaxy.special_projects[sp_idx].kind.spec().queue);
                    } else {
                        econ.active_special_project = None;
                    }
                } else {
                    econ.active_special_project = None;
                }
            }

            // Factory module production / dismantling (or Manufacture special project when active).
            let mut built_bp: Option<BlueprintId> = None;
            let mut dismantled_bp: Option<BlueprintId> = None;
            let mut completed_sp: Option<usize> = None;
            if active_sp_queue == Some(SpecialProjectQueue::Manufacture) {
                econ.rates.flows.factory_mineral_rate = 0.0;
                econ.rates.flows.factory_fuel_rate = 0.0;
                econ.rates.flows.factory_biomass_rate = 0.0;
                if powered_facilities && factory_work > 0.0 {
                    if let Some(sp_idx) = active_sp_idx {
                        let sp = &mut self.galaxy.special_projects[sp_idx];
                        if i < sp.progress_by_ship.len() {
                            sp.progress_by_ship[i] += factory_work * dt;
                            if sp.progress_by_ship[i] >= sp.kind.spec().work_required {
                                completed_sp = Some(sp_idx);
                            }
                        }
                    }
                }
            } else if powered_facilities && factory_work > 0.0 && !econ.factory_queue.is_empty() {
                let job = econ.factory_queue[0];
                let work_req = job.work_required().max(1.0);
                match job {
                    FactoryJob::Build {
                        blueprint,
                        paid_for,
                    } => {
                        let cost = paid_for.spec().build_cost;
                        let frac_per_sec = factory_work / work_req;
                        econ.rates.flows.factory_mineral_rate = cost.mineral * frac_per_sec;
                        econ.rates.flows.factory_fuel_rate = cost.fuel * frac_per_sec;
                        econ.rates.flows.factory_biomass_rate = cost.biomass * frac_per_sec;
                        econ.factory_progress += factory_work * dt;
                        if econ.factory_progress >= work_req {
                            econ.factory_progress = 0.0;
                            econ.factory_queue.remove(0);
                            built_bp = Some(blueprint);
                        }
                    }
                    FactoryJob::Dismantle { module } => {
                        econ.rates.flows.factory_mineral_rate = 0.0;
                        econ.rates.flows.factory_fuel_rate = 0.0;
                        econ.rates.flows.factory_biomass_rate = 0.0;
                        econ.factory_progress += factory_work * dt;
                        if econ.factory_progress >= work_req {
                            econ.factory_progress = 0.0;
                            econ.factory_queue.remove(0);
                            let refund = module.blueprint.spec().dismantle_yield();
                            let caps = econ.caps;
                            econ.resources
                                .add_clamped(ResourceKind::Fuel, refund.fuel, caps.fuel);
                            econ.resources.add_clamped(
                                ResourceKind::Biomass,
                                refund.biomass,
                                caps.biomass,
                            );
                            econ.resources.add_clamped(
                                ResourceKind::Mineral,
                                refund.mineral,
                                caps.mineral,
                            );
                            dismantled_bp = Some(module.blueprint);
                        }
                    }
                }
            } else {
                econ.rates.flows.factory_mineral_rate = 0.0;
                econ.rates.flows.factory_fuel_rate = 0.0;
                econ.rates.flows.factory_biomass_rate = 0.0;
            }

            // All staffed labs contribute to the same project.
            let pulsar_mult = 1.0 + econ.rates.pulsar_bonus;
            let total_research_rate = if powered_facilities && research_stations > 0 {
                raw_research * research_tech_mult * self.research_progress_multiplier * pulsar_mult
            } else {
                0.0
            };
            econ.rates.research_rate = total_research_rate;

            if bio_just_depleted {
                self.push_event(i as ShipId, GameEvent::BiomassDepleted { time: self.time });
            }
            if let Some(bp) = built_bp {
                let item = self.alloc_item(bp);
                let econ = &mut self.economies[i];
                let empty_slot = if econ.auto_equip {
                    econ.slots.iter_mut().find(|slot| slot.is_empty())
                } else {
                    None
                };
                if let Some(slot) = empty_slot {
                    *slot = FacilitySlot::equipping(item);
                } else {
                    econ.inventory.push(item);
                }
                self.push_event(
                    i as ShipId,
                    GameEvent::ModuleBuilt {
                        time: self.time,
                        blueprint: bp,
                    },
                );
            }
            if let Some(bp) = dismantled_bp {
                self.push_event(
                    i as ShipId,
                    GameEvent::ModuleDismantled {
                        time: self.time,
                        blueprint: bp,
                    },
                );
            }

            if total_research_rate > 0.0 {
                let work = total_research_rate * dt;
                let tech = &mut self.techs[i];
                if active_sp_queue == Some(SpecialProjectQueue::Research) {
                    if let Some(sp_idx) = active_sp_idx {
                        let sp = &mut self.galaxy.special_projects[sp_idx];
                        if i < sp.progress_by_ship.len() {
                            sp.progress_by_ship[i] += work;
                            if sp.progress_by_ship[i] >= sp.kind.spec().work_required {
                                completed_sp = Some(sp_idx);
                            }
                        }
                    }
                } else if let Some(&tid) = tech.active_projects.first() {
                    tech.progress[tid.index()] += work;
                    if tech.progress[tid.index()] >= tid.spec().cost {
                        self.complete_tech(i as ShipId, tid);
                    }
                }
            }

            if let Some(sp_idx) = completed_sp {
                self.complete_special_project(i as ShipId, sp_idx);
            }
        }
    }

    fn complete_special_project(&mut self, ship_id: ShipId, sp_idx: usize) {
        let idx = ship_id as usize;
        if self.galaxy.special_projects[sp_idx].completed {
            return;
        }
        let proj_id = self.galaxy.special_projects[sp_idx].id;
        let kind = self.galaxy.special_projects[sp_idx].kind;
        self.galaxy.special_projects[sp_idx].completed = true;

        // Clear active reference for any civilization working on this project.
        for econ in &mut self.economies {
            if econ.active_special_project == Some(proj_id) {
                econ.active_special_project = None;
            }
        }

        // Roll the transparent loot table deterministically.
        let loot = kind.spec().loot;
        let roll = self.rng.next_f64();
        let mut accum = 0.0;
        let mut reward = loot.last().unwrap().reward;
        for entry in loot {
            accum += entry.probability;
            if roll <= accum {
                reward = entry.reward;
                break;
            }
        }

        let granted_reward = self.grant_special_reward(ship_id, reward);
        self.push_event(
            ship_id,
            GameEvent::SpecialProjectCompleted {
                time: self.time,
                project_kind: kind,
                reward: granted_reward,
            },
        );
        // Apply any immediate max_hp bonus if a tech completed.
        let desired_max_hp = BASE_MAX_HP + self.techs[idx].max_hp_bonus();
        if desired_max_hp > self.hulls[idx].max_hp {
            let delta = desired_max_hp - self.hulls[idx].max_hp;
            self.hulls[idx].max_hp = desired_max_hp;
            self.hulls[idx].hp = (self.hulls[idx].hp + delta).min(desired_max_hp);
        }
    }

    fn complete_tech(&mut self, ship_id: ShipId, tid: TechId) {
        let idx = ship_id as usize;
        let tech = &mut self.techs[idx];
        tech.progress[tid.index()] = tid.spec().cost;
        tech.completed_mask |= tid.bit();
        tech.active_projects.retain(|&t| t != tid);
        if tid.spec().unlocks_blueprint.is_some() {
            self.economies[idx].upgrade_facilities(tech);
        }
        self.push_event(ship_id, GameEvent::TechCompleted { time: self.time, tech: tid });
    }

    fn apply_research_burst(&mut self, ship_id: ShipId, mut amount: f64) {
        let idx = ship_id as usize;
        while amount > 0.01 {
            let target = self.techs[idx]
                .active_projects
                .first()
                .copied()
                .filter(|&t| !self.techs[idx].has(t))
                .or_else(|| {
                    ALL_TECHS
                        .into_iter()
                        .find(|&t| self.techs[idx].can_research(t))
                });
            let Some(tid) = target else { break };
            let cost = tid.spec().cost;
            let cur = self.techs[idx].progress[tid.index()];
            let need = (cost - cur).max(0.0);
            if amount >= need {
                self.complete_tech(ship_id, tid);
                amount -= need;
            } else {
                self.techs[idx].progress[tid.index()] += amount;
                break;
            }
        }
    }

    fn grant_special_reward(
        &mut self,
        ship_id: ShipId,
        reward: SpecialRewardKind,
    ) -> SpecialRewardKind {
        let idx = ship_id as usize;
        match reward {
            SpecialRewardKind::Resources {
                fuel,
                biomass,
                mineral,
                pop,
            } => {
                let econ = &mut self.economies[idx];
                let caps = econ.caps;
                econ.resources.add_clamped(ResourceKind::Fuel, fuel, caps.fuel);
                econ.resources
                    .add_clamped(ResourceKind::Biomass, biomass, caps.biomass);
                econ.resources
                    .add_clamped(ResourceKind::Mineral, mineral, caps.mineral);
                if pop > 0.0 {
                    econ.add_population(pop);
                }
                reward
            }
            SpecialRewardKind::ResearchProgress { amount } => {
                self.apply_research_burst(ship_id, amount);
                reward
            }
            SpecialRewardKind::CompleteTech { preferred } => {
                let chosen = preferred
                    .filter(|&tid| !self.techs[idx].has(tid))
                    .or_else(|| {
                        let mut avail = [TechId::WidebandSensors; TECH_COUNT];
                        let mut count = 0usize;
                        for &tid in &ALL_TECHS {
                            if self.techs[idx].can_research(tid) {
                                avail[count] = tid;
                                count += 1;
                            }
                        }
                        (count > 0).then(|| avail[self.rng.range_usize(count)])
                    });
                if let Some(tid) = chosen {
                    self.complete_tech(ship_id, tid);
                    SpecialRewardKind::CompleteTech {
                        preferred: Some(tid),
                    }
                } else {
                    let fallback = SpecialRewardKind::Resources {
                        fuel: 75.0,
                        biomass: 30.0,
                        mineral: 75.0,
                        pop: 0.0,
                    };
                    self.grant_special_reward(ship_id, fallback)
                }
            }
            SpecialRewardKind::GrantModule { blueprint } => {
                let blueprint = self.techs[idx].current_blueprint(blueprint);
                let item = self.alloc_item(blueprint);
                self.economies[idx].inventory.push(item);
                SpecialRewardKind::GrantModule { blueprint }
            }
            SpecialRewardKind::ComboResourcesAndResearch {
                fuel,
                biomass,
                mineral,
                research,
            } => {
                {
                    let econ = &mut self.economies[idx];
                    let caps = econ.caps;
                    econ.resources.add_clamped(ResourceKind::Fuel, fuel, caps.fuel);
                    econ.resources
                        .add_clamped(ResourceKind::Biomass, biomass, caps.biomass);
                    econ.resources
                        .add_clamped(ResourceKind::Mineral, mineral, caps.mineral);
                }
                self.apply_research_burst(ship_id, research);
                reward
            }
        }
    }

    fn step_warp_gates(&mut self, dt: f64) {
        let ship_count = self.metas.len();
        for econ in &mut self.economies {
            econ.rates.docking_gate = None;
        }

        let mut activated_names: Vec<String> = Vec::new();
        let mut extracted_ships: Vec<ShipId> = Vec::new();

        for gate in &mut self.galaxy.gates {
            // Keep the current crew on the channel while eligible. For a new
            // channel, prefer proximity, not host slot.
            let mut activator = None;
            let mut nearest = f64::INFINITY;
            for i in 0..ship_count {
                let ship = &self.physics[i];
                if !ship.alive || ship.extracted {
                    continue;
                }
                let d2 = ship.pos.dist_sq(gate.pos);
                if d2 > GATE_DOCK_RADIUS * GATE_DOCK_RADIUS {
                    continue;
                }
                self.economies[i].rates.docking_gate = Some(gate.id);
                let sid = i as ShipId;
                if matches!(gate.status, GateStatus::Active { .. }) {
                    if d2 <= GATE_EXTRACT_RADIUS * GATE_EXTRACT_RADIUS {
                        extracted_ships.push(sid);
                    }
                    continue;
                }
                if !self.techs[i].has(TechId::WarpGateActivation)
                    || self.economies[i].rates.active_population < 1.0
                {
                    continue;
                }
                let incumbent = matches!(
                    gate.status,
                    GateStatus::Activating { by_ship, .. } if by_ship == sid
                );
                if incumbent || d2 < nearest {
                    activator = Some(sid);
                    nearest = if incumbent { -1.0 } else { d2 };
                }
            }

            match (gate.status, activator) {
                (GateStatus::Dormant, Some(sid)) => {
                    gate.status = GateStatus::Activating {
                        by_ship: sid,
                        progress: dt,
                    };
                }
                (GateStatus::Activating { by_ship, progress }, Some(sid)) => {
                    let next_prog = if by_ship == sid { progress + dt } else { dt };
                    if next_prog >= GATE_ACTIVATE_TIME {
                        const OPEN_TICKS: u64 = (30.0 / SIM_DT) as u64;
                        gate.status = GateStatus::Active { closes_at_tick: self.tick + OPEN_TICKS };
                        activated_names.push(gate.name.clone());
                    } else {
                        gate.status = GateStatus::Activating {
                            by_ship: sid,
                            progress: next_prog,
                        };
                    }
                }
                (GateStatus::Activating { progress, by_ship }, None) => {
                    let decayed = progress - dt * 0.5;
                    if decayed <= 0.0 {
                        gate.status = GateStatus::Dormant;
                    } else {
                        gate.status = GateStatus::Activating {
                            by_ship,
                            progress: decayed,
                        };
                    }
                }
                _ => {}
            }
        }

        for gname in activated_names {
            self.broadcast_event(GameEvent::GateActivated {
                time: self.time,
                gate_name: gname,
            });
        }
        for sid in extracted_ships {
            let idx = sid as usize;
            if self.physics[idx].extracted {
                continue;
            }
            self.physics[idx].extracted = true;
            self.physics[idx].thrust = Vec2::ZERO;
            self.physics[idx].engine_power = 0.0;
            self.navs[idx].route.clear();
            self.navs[idx].enter_manual();
            self.combats[idx].target = None;
            self.broadcast_event(GameEvent::ShipExtracted {
                time: self.time,
                ship_name: self.metas[idx].name.clone(),
            });
        }

        // A lost operator must not permanently lock the remaining ships out.
        // Never reset a race in progress or grant a replacement key for free.
        if let Some(cipher) = self.galaxy.spent_convergence_cipher() {
            let has_operator = self.physics.iter().zip(&self.techs).any(|(ship, tech)| {
                ship.alive && !ship.extracted && tech.has(TechId::WarpGateActivation)
            });
            if !has_operator {
                cipher.completed = false;
                cipher.progress_by_ship.fill(0.0);
            }
        }
    }

    fn update_intel(&mut self) {
        let ship_count = self.metas.len();
        for i in 0..ship_count {
            let sensor = BASE_SENSOR_RANGE + self.techs[i].sensor_bonus();
            let sensor_lv2 = sensor * LV2_SENSOR_MULTIPLIER;
            self.intels[i].sensor_range = sensor;
            self.intels[i].sensor_range_lv2 = sensor_lv2;
            if !self.physics[i].alive || self.physics[i].extracted {
                continue;
            }
            let pos = self.physics[i].pos;
            let wh_vis = self.techs[i].has_wormhole_vision();

            // Lv2 vision reveals entire star systems (star + orbiting planets) once detected,
            // respecting cosmic dust clouds and cross-wormhole scanning. Pulsars remain unaffected.
            for star in &self.galaxy.stars {
                let sid = star.id as usize;
                let mut system_in_lv2 = star.is_pulsar
                    || self.galaxy.can_see_lv2_ex(pos, star.pos, sensor_lv2, wh_vis);
                if !system_in_lv2 && !self.intels[i].discovered_stars[sid] {
                    for planet in self.galaxy.star_planets(star.id) {
                        let p_pos = planet.position_at(star.pos, self.time);
                        if self.galaxy.can_see_lv2_ex(pos, p_pos, sensor_lv2, wh_vis) {
                            system_in_lv2 = true;
                            break;
                        }
                    }
                }
                if system_in_lv2 {
                    self.intels[i].discovered_stars[sid] = true;
                    for planet in self.galaxy.star_planets(star.id) {
                        self.intels[i].discovered_planets[planet.id as usize] = true;
                    }
                }
            }

            // Track Lv1-visible enemy ship positions (respecting cosmic dust, wormhole vision, + pulsar exposure).
            if self.intels[i].last_seen_ships.len() < ship_count {
                self.intels[i].last_seen_ships.resize(ship_count, None);
                self.intels[i].contacts.resize(ship_count, Default::default());
            }
            for j in 0..ship_count {
                if i == j {
                    continue;
                }
                if !self.physics[j].alive || self.physics[j].extracted {
                    self.intels[i].last_seen_ships[j] = None;
                    continue;
                }
                let other_pos = self.physics[j].pos;
                if self.galaxy.can_see_lv1_ex(pos, other_pos, sensor, wh_vis)
                    || self.galaxy.is_pulsar_exposed(other_pos)
                {
                    self.intels[i].last_seen_ships[j] = Some(other_pos);
                    self.intels[i].contacts[j].last_seen_at = self.time;
                }
            }
        }
    }

    fn step_non_civ_entities(&mut self, dt: f64) {
        if self.entities.is_empty() {
            return;
        }
        let endgame_pack =
            EndgamePackSnapshot::build(&self.entities, dt, &self.galaxy, &self.physics);
        let mut destroyed: Vec<usize> = Vec::new();
        for idx in 0..self.entities.len() {
            let bh_dmg = self.entities[idx].step_motion(
                dt,
                &self.galaxy,
                &self.physics,
                &self.blackholes,
                endgame_pack.as_ref(),
            );
            if bh_dmg > 0.0 {
                self.entities[idx].hp -= bh_dmg;
                if self.entities[idx].hp <= 0.0 {
                    destroyed.push(idx);
                }
            }
        }
        for &idx in destroyed.iter().rev() {
            self.destroy_non_civ_entity(idx);
        }
    }

    fn destroy_non_civ_entity(&mut self, entity_idx: usize) {
        if entity_idx >= self.entities.len() || !self.entities[entity_idx].alive {
            return;
        }
        self.entities[entity_idx].alive = false;
        self.entities[entity_idx].hp = 0.0;
        let entity = self.entities.swap_remove(entity_idx);
        // Clear any ship combat locks pointing at this destroyed entity.
        for combat in &mut self.combats {
            if combat.target == Some(CombatTarget::Entity { id: entity.id }) {
                combat.target = None;
            }
        }
        let deb_id = self.alloc_entity_id();
        let resources = ResourcePool::new(45.0, 0.0, 60.0);
        let mut items = Vec::new();
        let mut next_salvage_id = 1u32;
        DebrisField::push_resource_items(&mut items, &mut next_salvage_id, &resources);
        self.debris.push(DebrisField {
            id: deb_id,
            original_ship_name: entity.name,
            color: entity.color,
            pos: entity.pos,
            vel: entity.vel * 0.35,
            resources,
            initial_resources: resources,
            items,
            salvage_orders: Vec::new(),
            active_looter: None,
            active_salvage_id: None,
            salvage_progress: 0.0,
        });
    }

    fn step_combat_and_loot(&mut self, dt: f64) {
        let ship_count = self.metas.len();

        // 1. Decay visual tracers.
        self.tracers.retain_mut(|t| {
            t.ttl -= dt;
            t.ttl > 0.0
        });

        // 2. Step ship weapons (Artillery & Drones fire automatically at locked target or nearest hostile if auto_engage).
        let mut pending_ship_damage: Vec<(String, ShipId, f64, ProjectileKind)> = Vec::new();
        let mut pending_entity_damage: Vec<(ShipId, NonCivId, f64)> = Vec::new();
        for i in 0..ship_count {
            if !self.physics[i].alive || self.physics[i].extracted {
                continue;
            }
            for cd in &mut self.combats[i].cooldowns {
                if *cd > 0.0 {
                    *cd = (*cd - dt).max(0.0);
                }
            }

            let pos = self.physics[i].pos;
            let sensor = self.intels[i].sensor_range;
            let wh_vis = self.techs[i].has_wormhole_vision();
            let can_see_pos = |p: Vec2| {
                self.galaxy.can_see_lv1_ex(pos, p, sensor, wh_vis)
                    || self.galaxy.is_pulsar_exposed(p)
            };

            // Validate current locked target; if none and auto_engage is on, pick nearest Lv1-visible hostile.
            let mut resolved_target = self.combats[i].target.filter(|target| match *target {
                CombatTarget::Ship { id: tid } => {
                    let t = tid as usize;
                    t < ship_count
                        && self.physics[t].alive
                        && !self.physics[t].extracted
                        && can_see_pos(self.physics[t].pos)
                }
                CombatTarget::Entity { id: eid } => self
                    .entities
                    .iter()
                    .find(|e| e.id == eid && e.alive)
                    .is_some_and(|e| can_see_pos(e.pos)),
            });

            if resolved_target.is_none() && self.combats[i].auto_engage {
                let mut best: Option<(CombatTarget, f64)> = None;
                for j in 0..ship_count {
                    if i == j || !self.physics[j].alive || self.physics[j].extracted {
                        continue;
                    }
                    let d2 = pos.dist_sq(self.physics[j].pos);
                    if d2 <= 1250.0 * 1250.0 && can_see_pos(self.physics[j].pos) {
                        if best.is_none_or(|(_, bd)| d2 < bd) {
                            best = Some((CombatTarget::Ship { id: j as ShipId }, d2));
                        }
                    }
                }
                for entity in &self.entities {
                    if !entity.alive {
                        continue;
                    }
                    let d2 = pos.dist_sq(entity.pos);
                    if d2 <= 1250.0 * 1250.0 && can_see_pos(entity.pos) {
                        if best.is_none_or(|(_, bd)| d2 < bd) {
                            best = Some((CombatTarget::Entity { id: entity.id }, d2));
                        }
                    }
                }
                resolved_target = best.map(|(t, _)| t);
            }

            let Some(target) = resolved_target else {
                continue;
            };
            let (t_pos, t_vel, t_jamming) = match target {
                CombatTarget::Ship { id: tid } => {
                    let t_idx = tid as usize;
                    (
                        self.physics[t_idx].pos,
                        self.physics[t_idx].vel,
                        self.combats[t_idx].drone_jamming,
                    )
                }
                CombatTarget::Entity { id: eid } => {
                    let Some(ent) = self.entities.iter().find(|e| e.id == eid && e.alive) else {
                        continue;
                    };
                    (ent.pos, ent.vel, ent.drone_jamming)
                }
            };
            let dist = pos.dist(t_pos);

            for s in 0..FACILITY_SLOTS {
                if self.combats[i].cooldowns[s] > 0.0 {
                    continue;
                }
                let FacilitySlot::Active {
                    module,
                    mode,
                    workers,
                    ..
                } = self.economies[i].slots[s]
                else {
                    continue;
                };
                if mode == FacilityMode::Off || workers < 0.25 {
                    continue; // Shut off or unstaffed weapons cannot fire!
                }
                let spec = module.blueprint.spec();
                if !matches!(spec.kind, FacilityKind::Artillery | FacilityKind::Drones) {
                    continue;
                }
                let Some(w) = spec.weapon else {
                    continue;
                };
                if dist > w.range
                    || self.economies[i].resources.fuel < w.fuel_per_shot
                    || self.economies[i].resources.mineral < w.mineral_per_shot
                {
                    continue;
                }
                let crew_cap = f64::from(spec.workstations).max(1.0);
                let crew_accuracy_factor =
                    (0.55 + 0.45 * (workers / crew_cap).min(1.0)).clamp(0.55, 1.0);

                // Fire weapon!
                self.economies[i].resources.fuel -= w.fuel_per_shot;
                self.economies[i].rates.flows.fuel_out_weapons +=
                    w.fuel_per_shot / WEAPON_FUEL_RATE_TAU;
                if w.mineral_per_shot > 0.0 {
                    self.economies[i].resources.mineral -= w.mineral_per_shot;
                    self.economies[i].rates.flows.mineral_out_weapons +=
                        w.mineral_per_shot / WEAPON_FUEL_RATE_TAU;
                }
                self.combats[i].cooldowns[s] = w.cooldown;

                // Compute hit chance (Drones reduce opponent artillery accuracy!).
                let rel_v = (t_vel - self.physics[i].vel).len();
                let speed_penalty = (rel_v / 320.0).min(0.22);
                let hit_chance = match spec.kind {
                    FacilityKind::Artillery => {
                        (w.accuracy * crew_accuracy_factor * (1.0 - t_jamming) - speed_penalty)
                            .clamp(0.10, 0.92)
                    }
                    FacilityKind::Drones => (w.accuracy * crew_accuracy_factor).clamp(0.35, 0.96),
                    _ => 0.0,
                };
                let hit = self.rng.chance(hit_chance);
                let kind = if spec.kind == FacilityKind::Artillery {
                    ProjectileKind::Artillery
                } else {
                    ProjectileKind::DroneBeam
                };

                let aim_to = if hit {
                    t_pos
                } else {
                    let miss_angle = self.rng.range_f64(0.0, TAU);
                    t_pos + Vec2::from_angle(miss_angle) * self.rng.range_f64(26.0, 62.0)
                };
                let tracer_id = self.next_entity_id;
                self.next_entity_id += 1;
                let ttl = if kind == ProjectileKind::Artillery {
                    0.45
                } else {
                    0.25
                };
                self.tracers.push(CombatTracer {
                    id: tracer_id,
                    kind,
                    attacker: i as ShipId,
                    from: pos,
                    to: aim_to,
                    hit,
                    ttl,
                    max_ttl: ttl,
                });

                if hit {
                    // A hit tracer identifies both endpoints. Remember it only for
                    // observers who can also identify the shooter and its victim.
                    match target {
                        CombatTarget::Ship { id: tid } => {
                            let t = tid as usize;
                            if self.intels[t].saw_ship_at(i, self.time) {
                                self.intels[t].contacts[i].hit_us_at = Some(self.time);
                            }
                            pending_ship_damage.push((
                                self.metas[i].name.clone(),
                                tid,
                                w.damage,
                                kind,
                            ));
                        }
                        CombatTarget::Entity { id: eid } => {
                            for (j, observer) in self.physics.iter().enumerate() {
                                if i == j || !observer.alive || observer.extracted {
                                    continue;
                                }
                                let intel = &mut self.intels[j];
                                if intel.saw_ship_at(i, self.time) && (
                                    self.galaxy.can_see_lv1_ex(
                                        observer.pos, t_pos, intel.sensor_range, self.techs[j].has_wormhole_vision(),
                                    ) || self.galaxy.is_pulsar_exposed(t_pos)
                                ) {
                                    intel.contacts[i].guardian_hit = Some((eid, self.time));
                                }
                            }
                            pending_entity_damage.push((i as ShipId, eid, w.damage));
                        }
                    }
                }
            }
        }

        // 2b. Step autonomous non-civ entity weapons (e.g. Gate Guardian pulse lance & interceptor beams).
        for e_idx in 0..self.entities.len() {
            if !self.entities[e_idx].alive {
                continue;
            }
            let Some(tid) = self.entities[e_idx].target_ship else {
                continue;
            };
            let t_idx = tid as usize;
            if t_idx >= ship_count || !self.physics[t_idx].alive || self.physics[t_idx].extracted {
                continue;
            }
            let e_pos = self.entities[e_idx].pos;
            let e_vel = self.entities[e_idx].vel;
            let t_pos = self.physics[t_idx].pos;
            let t_vel = self.physics[t_idx].vel;
            let t_jamming = self.combats[t_idx].drone_jamming;
            let dist = e_pos.dist(t_pos);
            let spec = self.entities[e_idx].spec();

            for (w_slot, maybe_w) in spec.weapons.iter().enumerate() {
                let Some(w) = maybe_w else {
                    continue;
                };
                if self.entities[e_idx].weapon_cooldowns[w_slot] > 0.0 || dist > w.range {
                    continue;
                }
                self.entities[e_idx].weapon_cooldowns[w_slot] = w.cooldown;

                let rel_v = (t_vel - e_vel).len();
                let speed_penalty = (rel_v / 320.0).min(0.22);
                let hit_chance = match w.kind {
                    ProjectileKind::Artillery => {
                        (w.accuracy * (1.0 - t_jamming) - speed_penalty).clamp(0.14, 0.90)
                    }
                    ProjectileKind::DroneBeam => w.accuracy.clamp(0.40, 0.96),
                    _ => w.accuracy,
                };
                let hit = self.rng.chance(hit_chance);
                let aim_to = if hit {
                    t_pos
                } else {
                    let miss_angle = self.rng.range_f64(0.0, TAU);
                    t_pos + Vec2::from_angle(miss_angle) * self.rng.range_f64(24.0, 56.0)
                };
                let tracer_id = self.next_entity_id;
                self.next_entity_id += 1;
                let ttl = if w.kind == ProjectileKind::Artillery {
                    0.45
                } else {
                    0.25
                };
                self.tracers.push(CombatTracer {
                    id: tracer_id,
                    kind: w.kind,
                    attacker: NON_CIV_ATTACKER_SENTINEL,
                    from: e_pos,
                    to: aim_to,
                    hit,
                    ttl,
                    max_ttl: ttl,
                });
                if hit {
                    pending_ship_damage.push((
                        self.entities[e_idx].name.clone(),
                        tid,
                        w.damage,
                        w.kind,
                    ));
                }
            }
        }

        // 3. Only enemies trigger the fuse, but everyone in the blast takes damage.
        self.torpedoes.retain_mut(|torpedo| {
            let owner = torpedo.owner;
            let ships = self.physics.iter().enumerate().filter_map(|(i, ship)| {
                (i != owner as usize && ship.alive && !ship.extracted).then_some(ship.pos)
            });
            let guardians = self.entities.iter().filter(|e| e.alive).map(|e| e.pos);
            let detonated = step_torpedo(
                torpedo, &self.galaxy, self.time, dt, &self.blackholes, ships.chain(guardians),
            );
            if !detonated {
                torpedo.lifetime -= dt;
                return torpedo.lifetime > 0.0;
            }

            let pos = torpedo.pos;
            self.tracers.push(CombatTracer {
                id: self.next_entity_id,
                kind: ProjectileKind::TorpedoBlast,
                attacker: owner,
                from: pos,
                to: pos,
                hit: true,
                ttl: 0.65,
                max_ttl: 0.65,
            });
            self.next_entity_id += 1;
            let in_blast = |p: Vec2| p.dist_sq(pos) <= TORPEDO_BLAST_RADIUS * TORPEDO_BLAST_RADIUS;
            for (i, ship) in self.physics.iter().enumerate() {
                if ship.alive && !ship.extracted && in_blast(ship.pos) {
                    pending_ship_damage.push((
                        self.metas[owner as usize].name.clone(),
                        i as ShipId,
                        TORPEDO_DAMAGE,
                        ProjectileKind::TorpedoBlast,
                    ));
                }
            }
            for e in &self.entities {
                if e.alive && in_blast(e.pos) {
                    pending_entity_damage.push((owner, e.id, TORPEDO_DAMAGE));
                }
            }
            false
        });

        // Apply all combat damage to civ ships cleanly.
        for (atk_name, victim, dmg, kind) in pending_ship_damage {
            let v_idx = victim as usize;
            if !self.physics[v_idx].alive || self.physics[v_idx].extracted {
                continue;
            }
            self.hulls[v_idx].hp -= dmg;
            // Never miss the first hit because it landed between global clock ticks.
            let recently_warned = self.events[v_idx].iter().rev().any(|event| {
                matches!(event, GameEvent::UnderAttack { time, attacker_name, .. }
                    if self.time - time < ATTACK_NOTICE_INTERVAL
                        && attacker_name == &atk_name)
            });
            if !recently_warned || kind == ProjectileKind::TorpedoBlast {
                self.push_event(
                    victim,
                    GameEvent::UnderAttack {
                        time: self.time,
                        attacker_name: atk_name,
                        weapon: kind,
                    },
                );
            }
            if self.hulls[v_idx].hp <= 0.0 {
                self.kill_ship(victim, DeathReason::HullDestroyed);
            }
        }

        // Apply all combat damage to non-civ entities cleanly.
        for (attacker_ship, entity_id, dmg) in pending_entity_damage {
            let Some(e_idx) = self.entities.iter().position(|e| e.id == entity_id && e.alive) else {
                continue;
            };
            let atk_pos = self.physics[attacker_ship as usize].pos;
            self.entities[e_idx].hp -= dmg;
            self.entities[e_idx].notify_damaged_by(attacker_ship, atk_pos, &self.galaxy);
            if self.entities[e_idx].hp <= 0.0 {
                self.destroy_non_civ_entity(e_idx);
            }
        }

        // 4. Drift debris & channel looting for nearby living ships.
        for econ in &mut self.economies {
            econ.rates.looting_debris = None;
            econ.rates.flows.fuel_in_debris = 0.0;
            econ.rates.flows.biomass_in_debris = 0.0;
            econ.rates.flows.mineral_in_debris = 0.0;
        }
        let mut salvaged_modules: Vec<(ShipId, BlueprintId)> = Vec::new();
        let mut salvaged_techs: Vec<(ShipId, TechId)> = Vec::new();
        for deb in &mut self.debris {
            if !self.blackholes.is_empty() {
                for bh in &self.blackholes {
                    let d = bh.pos - deb.pos;
                    let r2 = d.len_sq();
                    if r2 < GRAVITY_RANGE_SQ {
                        let fade = ((GRAVITY_RANGE_SQ - r2)
                            / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ))
                            .min(1.0);
                        let safe_r2 = r2.max(bh.radius * bh.radius);
                        let range = safe_r2.sqrt();
                        deb.vel += d * ((bh.mu * fade) / (safe_r2 * range) * dt * 0.6);
                    }
                }
            }
            deb.pos += deb.vel * dt;
            deb.vel = deb.vel * (1.0 - 0.12 * dt);

            // Find closest living ship within loot radius.
            let mut looter: Option<usize> = None;
            let mut best_d2 = DEBRIS_LOOT_RADIUS * DEBRIS_LOOT_RADIUS;
            for i in 0..ship_count {
                if !self.physics[i].alive || self.physics[i].extracted {
                    continue;
                }
                let d2 = self.physics[i].pos.dist_sq(deb.pos);
                if d2 <= best_d2 {
                    best_d2 = d2;
                    looter = Some(i);
                }
            }
            if let Some(li) = looter {
                let looter_id = li as ShipId;
                let econ = &mut self.economies[li];
                econ.rates.looting_debris = Some(deb.id);
                let caps = econ.caps;

                // Scavenge resources, modules, and technology databanks sequentially in this ship's custom order.
                if let Some(target) = deb.next_salvageable_for(looter_id, &self.techs[li], econ) {
                    if deb.active_looter != Some(looter_id)
                        || deb.active_salvage_id != Some(target.salvage_id)
                    {
                        deb.active_looter = Some(looter_id);
                        deb.active_salvage_id = Some(target.salvage_id);
                        deb.salvage_progress = 0.0;
                    }
                    match target.item {
                        SalvageItemKind::Resource { resource } => {
                            let avail = deb.resources.get(resource);
                            let room = (caps.get(resource) - econ.resources.get(resource)).max(0.0);
                            let take = avail.min(DEBRIS_RESOURCE_SIPHON_RATE * dt).min(room);
                            if take > 0.0 {
                                *deb.resources.get_mut(resource) -= take;
                                econ.resources.add_clamped(resource, take, caps.get(resource));
                                let rate = take / dt;
                                match resource {
                                    ResourceKind::Fuel => {
                                        econ.rates.flows.fuel_in_debris += rate;
                                        econ.rates.fuel_net += rate;
                                    }
                                    ResourceKind::Biomass => {
                                        econ.rates.flows.biomass_in_debris += rate;
                                        econ.rates.biomass_net += rate;
                                    }
                                    ResourceKind::Mineral => {
                                        econ.rates.flows.mineral_in_debris += rate;
                                        econ.rates.mineral_net += rate;
                                    }
                                }
                            }
                            if deb.resources.get(resource) < 0.25 {
                                *deb.resources.get_mut(resource) = 0.0;
                                deb.active_salvage_id = None;
                                deb.salvage_progress = 0.0;
                                deb.remove_item(target.salvage_id);
                            }
                        }
                        SalvageItemKind::Module { .. } | SalvageItemKind::Tech { .. } => {
                            deb.salvage_progress += dt;
                            let needed = target.item.salvage_time(&deb.resources);
                            if deb.salvage_progress >= needed {
                                deb.salvage_progress = 0.0;
                                deb.active_salvage_id = None;
                                if let Some(removed) = deb.remove_item(target.salvage_id) {
                                    match removed.item {
                                        SalvageItemKind::Module { mut module } => {
                                            module.blueprint =
                                                self.techs[li].current_blueprint(module.blueprint);
                                            salvaged_modules.push((looter_id, module.blueprint));
                                            econ.inventory.push(module);
                                        }
                                        SalvageItemKind::Tech { tech } => {
                                            salvaged_techs.push((looter_id, tech));
                                        }
                                        SalvageItemKind::Resource { .. } => {}
                                    }
                                }
                            }
                        }
                    }
                } else {
                    deb.active_looter = None;
                    deb.active_salvage_id = None;
                    deb.salvage_progress = 0.0;
                }
            } else {
                deb.salvage_progress = (deb.salvage_progress - dt * 0.4).max(0.0);
                if deb.salvage_progress <= 0.0 {
                    deb.active_looter = None;
                    deb.active_salvage_id = None;
                }
            }
        }
        for (sid, bp) in salvaged_modules {
            self.push_event(
                sid,
                GameEvent::LootSalvaged {
                    time: self.time,
                    blueprint: bp,
                },
            );
        }
        for (sid, tech) in salvaged_techs {
            if !self.techs[sid as usize].has(tech) {
                self.complete_tech(sid, tech);
                self.push_event(
                    sid,
                    GameEvent::TechSalvaged {
                        time: self.time,
                        tech,
                    },
                );
            }
        }
        self.debris.retain(|d| !d.is_empty());
    }

    fn kill_ship(&mut self, ship_id: ShipId, reason: DeathReason) {
        let idx = ship_id as usize;
        if !self.physics[idx].alive {
            return;
        }
        self.physics[idx].alive = false;
        self.physics[idx].death_reason = Some(reason);
        self.physics[idx].thrust = Vec2::ZERO;
        self.physics[idx].engine_power = 0.0;
        self.hulls[idx].hp = 0.0;

        // Spawn floating debris field (unless incinerated inside a star).
        if reason != DeathReason::StarImpact {
            let econ = &self.economies[idx];
            let tech = &self.techs[idx];
            let mut items: Vec<SalvageItem> = Vec::new();
            let mut next_salvage_id = 1u32;

            // Salvageable completed technologies (WarpGateActivation first, then highest tier/cost).
            let mut dropped_techs: Vec<TechId> = ALL_TECHS
                .into_iter()
                .filter(|&tid| tech.has(tid))
                .collect();
            dropped_techs.sort_by(|&a, &b| {
                let key = |t: TechId| {
                    (
                        t != TechId::WarpGateActivation,
                        std::cmp::Reverse(t.spec().tier),
                        std::cmp::Reverse(t.spec().cost as u32),
                        t.index(),
                    )
                };
                key(a).cmp(&key(b))
            });
            for tid in dropped_techs {
                items.push(SalvageItem {
                    salvage_id: next_salvage_id,
                    item: SalvageItemKind::Tech { tech: tid },
                });
                next_salvage_id += 1;
            }

            // Salvageable intact modules from slots (up to 4) and cargo (up to 2).
            let mut slot_mods = 0usize;
            for slot in &econ.slots {
                if let FacilitySlot::Active { module, .. }
                | FacilitySlot::Unequipping { module, .. } = *slot
                {
                    if slot_mods < 4 {
                        items.push(SalvageItem {
                            salvage_id: next_salvage_id,
                            item: SalvageItemKind::Module { module },
                        });
                        next_salvage_id += 1;
                        slot_mods += 1;
                    }
                }
            }
            for &module in econ.inventory.iter().take(2) {
                items.push(SalvageItem {
                    salvage_id: next_salvage_id,
                    item: SalvageItemKind::Module { module },
                });
                next_salvage_id += 1;
            }
            let resources = ResourcePool::new(
                econ.resources.fuel * 0.65,
                econ.resources.biomass * 0.65,
                econ.resources.mineral * 0.75 + 18.0,
            );
            DebrisField::push_resource_items(&mut items, &mut next_salvage_id, &resources);
            let deb_id = self.next_entity_id;
            self.next_entity_id += 1;
            self.debris.push(DebrisField {
                id: deb_id,
                original_ship_name: self.metas[idx].name.clone(),
                color: self.metas[idx].color.clone(),
                pos: self.physics[idx].pos,
                vel: self.physics[idx].vel * 0.45,
                resources,
                initial_resources: resources,
                items,
                salvage_orders: Vec::new(),
                active_looter: None,
                active_salvage_id: None,
                salvage_progress: 0.0,
            });
        }

        let name = self.metas[idx].name.clone();
        self.broadcast_event(GameEvent::ShipDestroyed {
            time: self.time,
            ship_name: name,
            reason,
        });
    }

    /// Build a Fog-of-War filtered snapshot tailored to `viewer_id`.
    pub fn build_player_view(&self, viewer_id: ShipId) -> PlayerView {
        self.build_player_view_with_preview(viewer_id, None)
    }

    /// Inspect a civilization with its own fog of war, or the whole map without fog.
    /// The whole map uses civilization 0 as the `self_ship` anchor. Inspectors see
    /// the world clock phase rather than the outcome of the civilization they view.
    pub fn build_inspector_view(&self, target: Option<ShipId>) -> PlayerView {
        match target {
            Some(ship) => {
                let mut view = self.build_view(ship, None, false);
                view.match_state = self.inspector_match_state();
                view
            }
            None => self.build_map_inspector_view(0),
        }
    }

    /// Inspect the whole galaxy without fog while anchoring `self_ship` panels to `focus`.
    pub fn build_map_inspector_view(&self, focus: ShipId) -> PlayerView {
        let mut view = self.build_view(focus, None, true);
        view.match_state = self.inspector_match_state();
        view
    }

    /// Build faithful explored fog-of-war stamps and movement traces for either a single
    /// civilization's private POV (`Some(viewer)`) or the whole galaxy (`None`, anchored on `map_focus`).
    pub fn build_view_history(
        &self,
        target: Option<ShipId>,
        map_focus: ShipId,
    ) -> crate::protocol::ViewHistory {
        self.history.build_view(self.tick, target, map_focus)
    }

    #[inline]
    fn inspector_match_state(&self) -> MatchState {
        if self.paused || self.is_finished() {
            MatchState::Paused
        } else {
            MatchState::Running
        }
    }

    /// A multiplayer stream can reuse its own last prediction between preview updates.
    pub fn build_player_view_with_preview(
        &self,
        viewer_id: ShipId,
        preview: Option<&crate::RoutePreview>,
    ) -> PlayerView {
        self.build_view(viewer_id, preview, false)
    }

    fn build_view(
        &self,
        viewer_id: ShipId,
        preview: Option<&crate::RoutePreview>,
        full_map: bool,
    ) -> PlayerView {
        let idx = (viewer_id as usize).min(self.metas.len().saturating_sub(1));
        let meta = &self.metas[idx];
        let phys = &self.physics[idx];
        let hull = &self.hulls[idx];
        let econ = &self.economies[idx];
        let tech = &self.techs[idx];
        let nav = &self.navs[idx];
        let combat = &self.combats[idx];
        let intel = &self.intels[idx];

        let sensor_lv1 = intel.sensor_range;
        let wh_vis = tech.has_wormhole_vision();
        let is_visible = |p: Vec2| -> bool {
            full_map
                || self.galaxy.can_see_lv1_ex(phys.pos, p, sensor_lv1, wh_vis)
                || self.galaxy.is_pulsar_exposed(p)
        };

        let match_state = if phys.extracted {
            MatchState::Extracted { winner_id: meta.id }
        } else if !phys.alive {
            MatchState::Defeated {
                reason: phys.death_reason.unwrap_or(DeathReason::HullDestroyed),
            }
        } else if self.paused {
            MatchState::Paused
        } else {
            MatchState::Running
        };

        // Stars: existence, location, and names are always known; surveyed reflects Lv2 discovery.
        let stars: Vec<StarView> = self
            .galaxy
            .stars
            .iter()
            .map(|s| {
                let surveyed = full_map
                    || s.is_pulsar
                    || intel.discovered_stars.get(s.id as usize).copied().unwrap_or(false)
                    || self
                        .galaxy
                        .star_planets(s.id)
                        .iter()
                        .any(|p| intel.discovered_planets[p.id as usize]);
                StarView {
                    id: s.id,
                    name: s.name.clone(),
                    pos: s.pos,
                    radius: s.radius,
                    mu: s.mu,
                    style: s.style,
                    is_pulsar: s.is_pulsar,
                    exposure_radius: s.exposure_radius,
                    seed: s.seed,
                    surveyed,
                }
            })
            .collect();

        // Planets: ONLY memoized/discovered (via Lv2 vision or pulsar) planets are exposed!
        let mut planets = Vec::new();
        for planet in &self.galaxy.planets {
            if !full_map && !intel.discovered_planets[planet.id as usize] {
                continue;
            }
            let star = &self.galaxy.stars[planet.star_id as usize];
            let p_pos = planet.position_at(star.pos, self.time);
            planets.push(PlanetView {
                id: planet.id,
                star_id: planet.star_id,
                name: planet.name.clone(),
                kind: planet.kind,
                pos: p_pos,
                radius: planet.radius,
                orbit_range: planet.orbit_range,
                seed: planet.seed,
                currently_visible: is_visible(p_pos),
            });
        }

        // Warp Gates: positions always visible, status ONLY when within Lv1 vision or pulsar!
        let gates: Vec<WarpGateView> = self
            .galaxy
            .gates
            .iter()
            .map(|g| WarpGateView {
                id: g.id,
                name: g.name.clone(),
                pos: g.pos,
                status: if is_visible(g.pos) {
                    Some(g.status)
                } else {
                    None
                },
            })
            .collect();

        // Wormholes: locations & pairings are always visible to all civs, just like stars.
        let wormholes: Vec<WormholeView> = self
            .galaxy
            .wormholes
            .iter()
            .map(|w| WormholeView {
                id: w.id,
                partner_id: w.partner_id,
                name: w.name.clone(),
                pos: w.pos,
                radius: w.radius,
            })
            .collect();

        // Enemy ships: ONLY visible inside Lv1 vision (attenuated by dust, or across wormholes) or exposed by a Pulsar!
        let mut contacts = Vec::new();
        for j in 0..self.metas.len() {
            if j == idx || !self.physics[j].alive || self.physics[j].extracted {
                continue;
            }
            let op = &self.physics[j];
            let pulsar_exposed = self.galaxy.is_pulsar_exposed(op.pos);
            if full_map
                || self.galaxy.can_see_lv1_ex(phys.pos, op.pos, sensor_lv1, wh_vis)
                || pulsar_exposed
            {
                contacts.push(ContactShipView {
                    id: self.metas[j].id,
                    name: self.metas[j].name.clone(),
                    color: self.metas[j].color.clone(),
                    pos: op.pos,
                    vel: op.vel,
                    heading: op.heading,
                    engine_power: op.engine_power,
                    hp: self.hulls[j].hp,
                    max_hp: self.hulls[j].max_hp,
                    drone_jamming: self.combats[j].drone_jamming,
                    exposed_by_pulsar: pulsar_exposed,
                });
            }
        }

        // Non-civ autonomous entities (e.g. Gate Guardians): strictly filtered by Lv1 vision / pulsar!
        let mut entities = Vec::new();
        for e in &self.entities {
            if !e.alive {
                continue;
            }
            let pulsar_exposed = self.galaxy.is_pulsar_exposed(e.pos);
            if full_map
                || self.galaxy.can_see_lv1_ex(phys.pos, e.pos, sensor_lv1, wh_vis)
                || pulsar_exposed
            {
                entities.push(NonCivEntityView {
                    id: e.id,
                    kind: e.kind,
                    name: e.name.clone(),
                    color: e.color.clone(),
                    pos: e.pos,
                    vel: e.vel,
                    heading: e.heading,
                    engine_power: e.engine_power,
                    hp: e.hp,
                    max_hp: e.max_hp,
                    drone_jamming: e.drone_jamming,
                    exposed_by_pulsar: pulsar_exposed,
                    anchor_gate_id: e.anchor_gate_id(),
                });
            }
        }

        // Own torpedoes remain visible outside sensor range.
        let torpedoes = self
            .torpedoes
            .iter()
            .filter(|t| t.owner == viewer_id || is_visible(t.pos))
            .map(|t| TorpedoView {
                id: t.id,
                owner: t.owner,
                is_friendly: t.owner == viewer_id,
                pos: t.pos,
                vel: t.vel,
            })
            .collect();

        // Mini Blackholes: own blackholes always visible; others inside Lv1 vision.
        let visible_blackholes: Vec<MiniBlackhole> = self
            .blackholes
            .iter()
            .copied()
            .filter(|bh| bh.owner == viewer_id || is_visible(bh.pos))
            .collect();
        let blackholes: Vec<MiniBlackholeView> = visible_blackholes
            .iter()
            .map(|bh| MiniBlackholeView {
                id: bh.id,
                owner: bh.owner,
                is_friendly: bh.owner == viewer_id,
                pos: bh.pos,
                radius: bh.radius,
                remaining: bh.remaining,
                max_lifetime: bh.max_lifetime,
            })
            .collect();

        // Combat tracers inside Lv1 vision.
        let tracers: Vec<CombatTracer> = self
            .tracers
            .iter()
            .copied()
            .filter(|t| is_visible(t.from) || is_visible(t.to))
            .collect();

        // Debris inside Lv1 vision (ordered specifically for viewer_id's scavenging sequence,
        // hiding technologies already unlocked by viewer_id).
        let debris: Vec<DebrisView> = self
            .debris
            .iter()
            .filter(|d| is_visible(d.pos))
            .map(|d| {
                let ordered = d.ordered_items_for(viewer_id, tech);
                let active_entry = d
                    .active_salvage_id
                    .and_then(|sid| d.items.iter().find(|e| e.salvage_id == sid));
                let salvage_progress = match active_entry.map(|e| e.item) {
                    Some(SalvageItemKind::Resource { resource }) => {
                        let avail = d.resources.get(resource);
                        let init = d.initial_resources.get(resource).max(avail).max(0.1);
                        ((init - avail) / init).clamp(0.0, 1.0)
                    }
                    Some(item) => {
                        let active_time = item.salvage_time(&d.resources).max(0.1);
                        (d.salvage_progress / active_time).clamp(0.0, 1.0)
                    }
                    None => 0.0,
                };
                let items: Vec<SalvageItemView> = ordered
                    .into_iter()
                    .map(|entry| SalvageItemView {
                        salvage_id: entry.salvage_id,
                        item: entry.item,
                        salvage_time: entry.item.salvage_time(&d.resources),
                        amount: match entry.item {
                            SalvageItemKind::Resource { resource } => d.resources.get(resource),
                            _ => 0.0,
                        },
                    })
                    .collect();
                DebrisView {
                    id: d.id,
                    original_ship_name: d.original_ship_name.clone(),
                    color: d.color.clone(),
                    pos: d.pos,
                    resources: d.resources,
                    module_count: d.module_count(),
                    salvage_progress,
                    active_salvage_id: d.active_salvage_id,
                    items,
                }
            })
            .collect();

        // Special Projects: visible once host star/planet is discovered (Lv2 / pulsar) and uncompleted.
        let special_projects: Vec<SpecialProjectView> = self
            .galaxy
            .special_projects
            .iter()
            .filter(|sp| {
                if sp.completed {
                    return false;
                }
                if full_map {
                    return true;
                }
                match sp.host {
                    ProjectHost::Star { star_id } => {
                        self.galaxy.stars[star_id as usize].is_pulsar
                            || intel
                                .discovered_stars
                                .get(star_id as usize)
                                .copied()
                                .unwrap_or(false)
                    }
                    ProjectHost::Planet { planet_id } => {
                        intel
                            .discovered_planets
                            .get(planet_id as usize)
                            .copied()
                            .unwrap_or(false)
                    }
                }
            })
            .map(|sp| SpecialProjectView {
                id: sp.id,
                kind: sp.kind,
                host: sp.host,
                progress: sp.progress_by_ship.get(idx).copied().unwrap_or(0.0),
                work_required: sp.kind.spec().work_required,
                active: econ.active_special_project == Some(sp.id),
                can_work: phys.alive
                    && !phys.extracted
                    && self.is_ship_orbiting_project_host(idx, sp.host),
            })
            .collect();

        // Projected route & fuel cost preview (uses only visible blackholes for FoW fidelity).
        let route_preview = if full_map {
            crate::RoutePreview {
                samples: Vec::new(),
                points: Vec::new(),
                estimated_time: 0.0,
                estimated_fuel_cost: 0.0,
                fuel_after: econ.resources.fuel,
                runs_out_of_fuel: false,
                impact_hazard: false,
            }
        } else if let Some(preview) = preview {
            preview.clone()
        } else {
            let debris_pairs: Vec<(u32, Vec2, Vec2)> =
                self.debris.iter().map(|d| (d.id, d.pos, d.vel)).collect();
            let dyn_targets = DynamicTargets {
                ships: &self.physics,
                allow_follow_lock: !self.cyclic_followers()[idx],
                last_seen_ships: &intel.last_seen_ships,
                debris_positions: &debris_pairs,
            };
            let preview_secs = if nav.mode != NavMode::Manual && !nav.route.is_empty() {
                34.0
            } else {
                16.0
            };
            predict_route(
                phys,
                nav,
                econ.resources.fuel,
                econ.caps.fuel,
                tech.fuel_efficiency_mult(),
                tech.solar_refuel_mult(),
                econ.star_harvest_ramp,
                tech.has_wormhole_travel(),
                &self.galaxy,
                self.time,
                Some(&dyn_targets),
                &visible_blackholes,
                preview_secs,
            )
        };

        let civs: Vec<CivSummary> = self
            .metas
            .iter()
            .enumerate()
            .map(|(j, m)| CivSummary {
                id: m.id,
                name: m.name.clone(),
                color: m.color.clone(),
                alive: self.physics[j].alive,
                extracted: self.physics[j].extracted,
                is_self: j == idx,
            })
            .collect();

        PlayerView {
            tick: self.tick,
            time: self.time,
            time_years: self.time,
            years_per_second: self.years_per_second,
            map_half_size: self.galaxy.map_half_size,
            match_state,
            walls: self.galaxy.walls,
            self_ship: OwnShipView {
                id: meta.id,
                name: meta.name.clone(),
                color: meta.color.clone(),
                pos: phys.pos,
                vel: phys.vel,
                thrust: phys.thrust,
                heading: phys.heading,
                engine_power: phys.engine_power,
                gravity: phys.gravity,
                drive_penalty: phys.drive_penalty,
                net_accel: phys.net_accel,
                alive: phys.alive,
                extracted: phys.extracted,
                death_reason: phys.death_reason,
                hp: hull.hp,
                max_hp: hull.max_hp,
                taking_wall_damage: hull.taking_wall_damage,
                sensor_range: intel.sensor_range,
                sensor_range_lv2: intel.sensor_range_lv2,
                resources: econ.resources,
                caps: econ.caps,
                population: econ.population,
                max_population: econ.max_population,
                active_ratio: econ.active_ratio,
                biomass_depleted: econ.biomass_depleted,
                slots: econ.slots,
                weapon_cooldowns: combat.cooldowns,
                inventory: econ.inventory.clone(),
                auto_equip: econ.auto_equip,
                factory_queue: econ
                    .factory_queue
                    .iter()
                    .map(|job| match *job {
                        FactoryJob::Build { blueprint, .. } => FactoryJobView::Build { blueprint },
                        FactoryJob::Dismantle { module } => FactoryJobView::Dismantle {
                            item_id: module.item_id,
                            blueprint: module.blueprint,
                        },
                    })
                    .collect(),
                factory_progress: econ.factory_progress,
                active_special_project: econ.active_special_project,
                rates: econ.rates,
                completed_tech_mask: tech.completed_mask,
                tech_progress: tech.progress,
                active_projects: tech.active_projects.clone(),
                max_research_projects: usize::from(!self.research_reserved(idx)),
                nav_mode: nav.mode,
                cruise_speed: nav.cruise_speed,
                route: nav.route.clone(),
                orbit_captured: nav.orbit_captured,
                target_ship: combat.target_ship(),
                target_entity: combat.target_entity(),
                auto_engage: combat.auto_engage,
                drone_jamming: combat.drone_jamming,
            },
            stars,
            planets,
            gates,
            wormholes,
            contacts,
            entities,
            torpedoes,
            blackholes,
            tracers,
            debris,
            special_projects,
            dust_clouds: self.galaxy.dust_clouds.clone(),
            route_preview,
            events: self.events[idx].clone(),
            civs,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::WALL_GRACE_TIME;

    #[test]
    fn galaxy_has_pulsars_and_gates_and_starter_planets() {
        let w = GameWorld::new(MatchConfig::default());
        assert_eq!(w.galaxy.gates.len(), 1);
        let pulsars = w.galaxy.stars.iter().filter(|s| s.is_pulsar).count();
        assert_eq!(pulsars, 3);
        assert_eq!(w.metas.len(), 13);
        // Starter system planets should already be memoized for ship 0.
        let discovered = w.intels[0]
            .discovered_planets
            .iter()
            .filter(|&&d| d)
            .count();
        assert!(discovered >= 2);
    }

    #[test]
    fn biomass_depletion_deactivates_active_population() {
        let mut w = GameWorld::new(MatchConfig::default());
        // Move ship away from planets so it doesn't extract biomass.
        w.physics[0].pos = Vec2::new(0.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].mode = NavMode::Manual;
        w.economies[0].resources.biomass = 0.05;
        w.economies[0].active_ratio = 1.0;

        w.step_ticks(30);
        assert_eq!(w.economies[0].active_ratio, 0.0);
        assert!(w.economies[0].biomass_depleted);
    }

    #[test]
    fn large_ai_crew_rebuilds_biomass_instead_of_outspending_the_harvest() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        let star = &w.galaxy.stars[w.galaxy.spawn_star_ids[1] as usize];
        let planet = &w.galaxy.star_planets(star.id)[0];
        let pos = planet.position_at(star.pos, w.time) + Vec2::new(60.0, 0.0);
        w.physics[1].pos = pos;
        w.navs[1].route = vec![RouteStop::OrbitPlanet {
            planet_id: planet.id,
            radius: 60.0,
            direction: 1,
        }];
        w.navs[1].mode = NavMode::Orbiting;
        w.navs[1].lock = Some(crate::physics::build_planet_orbit_lock(
            pos, planet, star, w.time, 60.0, 1,
        ));
        w.economies[1].population = w.economies[1].max_population;
        w.economies[1].resources.biomass = 5.0;
        w.step_ticks(15 * 60);
        assert!(w.economies[1].resources.biomass > 20.0);
        assert!(w.economies[1].rates.active_population >= 1.0);
    }

    #[test]
    fn ai_can_refuel_with_a_full_bank_of_idle_labs() {
        let mut w = GameWorld::new(MatchConfig { ai_count: 1, ..MatchConfig::default() });
        w.techs[1].completed_mask = ALL_TECHS.iter().fold(0, |mask, t| mask | t.bit());
        w.techs[1].active_projects.clear();
        w.economies[1].inventory.clear();
        w.economies[1].resources.fuel = 30.0;
        // Start in a refueling orbit, not on the fuel-consuming approach.
        let star = &w.galaxy.stars[w.galaxy.spawn_star_ids[1] as usize];
        let radius = 228.0;
        let pos = star.pos + Vec2::new(radius, 0.0);
        w.physics[1].pos = pos;
        w.navs[1].route = vec![RouteStop::OrbitStar { star_id: star.id, radius, direction: 1 }];
        w.navs[1].mode = NavMode::Orbiting;
        w.navs[1].lock = Some(crate::physics::build_star_orbit_lock(pos, star, radius, 1));
        for slot in 0..FACILITY_SLOTS {
            w.economies[1].slots[slot] = FacilitySlot::active(
                w.alloc_item(BlueprintId::QuantumObservatory),
                FacilityMode::Normal,
            );
        }
        w.economies[1].recompute_caps();
        w.economies[1].snap_workers_to_targets();
        w.step_ticks(10 * 60);
        let fuel = w.economies[1].resources.fuel;
        assert!(fuel > 42.0, "must rebuild a combat reserve, got {fuel}");
    }

    #[test]
    fn starter_cargo_is_seeded_and_drawn_from_each_ships_unlocks() {
        let cargo = |seed| {
            let w = GameWorld::new(MatchConfig {
                seed,
                ..MatchConfig::default()
            });
            for (econ, tech) in w.economies.iter().zip(&w.techs) {
                assert_eq!(econ.inventory.len(), 2);
                assert_ne!(econ.inventory[0].blueprint, econ.inventory[1].blueprint);
                assert!(econ.inventory.iter().all(|m| tech.blueprint_unlocked(m.blueprint)));
            }
            w.economies.into_iter().map(|e| e.inventory).collect::<Vec<_>>()
        };
        assert_eq!(cargo(42), cargo(42));
        assert_ne!(cargo(42), cargo(43));
    }

    #[test]
    fn research_replaces_facilities_and_queued_work_in_place() {
        let mut w = GameWorld::new(MatchConfig::default());
        let blueprint = BlueprintId::ResearchLab;
        let upgraded = BlueprintId::QuantumObservatory;
        let item = w.alloc_item(blueprint);
        w.economies[0].slots[3] = FacilitySlot::equipping(item);
        let cargo = w.alloc_item(blueprint);
        w.economies[0].inventory.push(cargo);
        for _ in 0..2 {
            w.apply_command(0, Command::QueueFactory { blueprint });
        }
        w.economies[0].factory_progress = 5.0;
        w.complete_tech(0, TechId::QuantumOptics);
        w.apply_command(0, Command::QueueFactory { blueprint });
        let econ = &w.economies[0];
        assert_eq!(econ.slots[0].active_blueprint(), Some(upgraded));
        assert!(matches!(econ.slots[3], FacilitySlot::Equipping { module, remaining, .. }
            if module.item_id == item.item_id && module.blueprint == upgraded
                && remaining == blueprint.spec().equip_time));
        assert_eq!(econ.inventory.last().unwrap().blueprint, upgraded);
        assert_eq!(econ.factory_progress, 5.0);
        assert_eq!(econ.factory_queue.len(), 2);
        assert!(econ.factory_queue.iter().all(|job| matches!(
            *job,
            FactoryJob::Build {
                blueprint: bp,
                paid_for,
            } if bp == upgraded && paid_for == blueprint
        )));
    }

    #[test]
    fn factory_uses_free_slots_at_completion_and_never_replaces_modules() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.economies[0].resources.mineral = BASE_MINERAL_CAP;
        w.economies[0].resources.fuel = BASE_FUEL_CAP;
        let blueprint = BlueprintId::ResearchLab;
        let finish = |w: &mut GameWorld| {
            w.economies[0].factory_progress = blueprint.spec().build_work;
            w.step_economy_and_research(SIM_DT);
        };
        w.apply_command(0, Command::QueueFactory { blueprint });
        w.apply_command(0, Command::SetAutoEquip { enabled: false });
        finish(&mut w);
        assert_eq!(w.economies[0].inventory.len(), 3);

        let first_empty = w.economies[0]
            .slots
            .iter()
            .position(|s| s.is_empty())
            .unwrap();
        w.apply_command(0, Command::QueueFactory { blueprint });
        w.apply_command(0, Command::SetAutoEquip { enabled: true });
        finish(&mut w);
        assert!(matches!(
            w.economies[0].slots[first_empty],
            FacilitySlot::Equipping { module, remaining, .. }
                if module.blueprint == blueprint && remaining == blueprint.spec().equip_time
        ));
        assert_eq!(w.economies[0].inventory.len(), 3);

        for index in (first_empty + 1)..FACILITY_SLOTS {
            let module = w.alloc_item(blueprint);
            w.economies[0].slots[index] = FacilitySlot::active(module, FacilityMode::Off);
        }
        w.apply_command(0, Command::QueueFactory { blueprint });
        finish(&mut w);
        assert_eq!(w.economies[0].inventory.len(), 4);
        assert_eq!(w.economies[0].inventory[3].blueprint, blueprint);
    }

    #[test]
    fn equipping_module_takes_time_then_activates() {
        let mut w = GameWorld::new(MatchConfig::default());
        let item = w.economies[0].inventory[0];
        let empty_slot = w.economies[0]
            .slots
            .iter()
            .position(|s| s.is_empty())
            .unwrap();
        w.apply_command(
            0,
            Command::EquipModule {
                slot_index: empty_slot,
                item_id: item.item_id,
            },
        );
        assert!(matches!(
            w.economies[0].slots[empty_slot],
            FacilitySlot::Equipping { .. }
        ));
        w.step_ticks((item.blueprint.spec().equip_time / SIM_DT).ceil() as u32 + 1);
        assert!(matches!(
            w.economies[0].slots[empty_slot],
            FacilitySlot::Active {
                mode: FacilityMode::Normal,
                ..
            }
        ));
    }

    #[test]
    fn repair_bay_must_be_unlocked_built_and_equipped_before_healing() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.planets.clear();
        w.economies[0].population = BASE_POP_CAP;
        w.economies[0].resources.mineral = 120.0;
        w.economies[0].resources.fuel = 120.0;
        w.techs[0] = ShipTech {
            completed_mask: TechId::ClassicalMechanics.bit() | TechId::CoreDrills.bit(),
            ..ShipTech::default()
        };

        w.apply_command(0, Command::SetAutoEquip { enabled: false });
        let blueprint = BlueprintId::RepairBay;
        let resources = w.economies[0].resources;
        w.apply_command(0, Command::QueueFactory { blueprint });
        assert!(w.economies[0].factory_queue.is_empty());
        assert_eq!(w.economies[0].resources, resources);

        let tech = TechId::CompositeHull;
        w.techs[0].progress[tech.index()] = tech.spec().cost - 0.001;
        w.apply_command(
            0,
            Command::SetResearchProjects {
                projects: vec![tech],
            },
        );
        w.step_economy_and_research(SIM_DT);
        w.apply_command(0, Command::QueueFactory { blueprint });
        assert!(matches!(
            w.economies[0].factory_queue[0],
            FactoryJob::Build { blueprint: bp, .. } if bp == blueprint
        ));
        // Constant factory rate (1.8/yr) builds 32-work RepairBay in ~17.8 yr (~1068 ticks).
        for _ in 0..1200 {
            w.step_economy_and_research(SIM_DT);
        }

        let built = w.economies[0]
            .inventory
            .iter()
            .find(|item| item.blueprint == blueprint)
            .unwrap()
            .item_id;
        let slot_index = w.economies[0]
            .slots
            .iter()
            .position(FacilitySlot::is_empty)
            .unwrap();
        let damaged_hp = w.hulls[0].max_hp - 40.0;
        w.hulls[0].hp = damaged_hp;
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.hulls[0].hp, damaged_hp); // A module in cargo does not repair.
        w.apply_command(
            0,
            Command::EquipModule {
                slot_index,
                item_id: built,
            },
        );
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        assert_eq!(w.hulls[0].hp, damaged_hp); // Still equipping.
        // Equipping finishes after 7 yr (420 ticks), then crew transfers in at 2 pop/yr.
        for _ in 0..540 {
            w.step_economy_and_research(SIM_DT);
        }
        assert!(w.hulls[0].hp > damaged_hp);
    }

    #[test]
    fn repair_bays_scale_with_crew_consume_mineral_and_stop_without_resources_or_staff() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.planets.clear();
        w.economies[0].slots = [FacilitySlot::Empty; FACILITY_SLOTS];
        for slot_index in 0..2 {
            let module = w.alloc_item(BlueprintId::RepairBay);
            w.economies[0].slots[slot_index] = FacilitySlot::active(module, FacilityMode::Normal);
        }
        w.economies[0].population = 4.0;
        w.economies[0].active_ratio = 1.0;
        w.economies[0].snap_workers_to_targets();
        w.economies[0].resources.mineral = 100.0;
        w.hulls[0].hp = 80.0;
        let fuel = w.economies[0].resources.fuel;
        let mineral = w.economies[0].resources.mineral;
        w.step_economy_and_research(SIM_DT);
        // 4 workers * 0.35 HP/worker/yr = 1.40 HP/yr; mineral cost = 0.40 mineral/HP.
        let expected_hp = 1.40 * SIM_DT;
        let expected_min = expected_hp * 0.40;
        assert!((w.hulls[0].hp - (80.0 + expected_hp)).abs() < 1e-9);
        assert!((w.economies[0].resources.fuel - (fuel - 0.24 * SIM_DT)).abs() < 1e-9);
        assert!((w.economies[0].resources.mineral - (mineral - expected_min)).abs() < 1e-9);

        // Surplus crew cannot exceed the two bays' combined workstation capacity (10 workers -> 3.50 HP/yr).
        w.economies[0].population = 40.0;
        w.economies[0].snap_workers_to_targets();
        w.hulls[0].hp = 80.0;
        w.step_economy_and_research(SIM_DT);
        assert!((w.hulls[0].hp - (80.0 + 3.50 * SIM_DT)).abs() < 1e-9);

        // Out of mineral: stops repairing even with fuel and crew.
        let damaged_hp = w.hulls[0].hp;
        w.economies[0].resources.mineral = 0.0;
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.hulls[0].hp, damaged_hp);
        w.economies[0].resources.mineral = 100.0;

        // Out of fuel: stops repairing.
        w.economies[0].resources.fuel = 0.5;
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.hulls[0].hp, damaged_hp);

        // Zero active crew (snapped): stops repairing.
        w.economies[0].resources.fuel = 10.0;
        w.economies[0].active_ratio = 0.0;
        w.economies[0].snap_workers_to_targets();
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.hulls[0].hp, damaged_hp);

        // Shut off slots: stops repairing immediately.
        w.economies[0].active_ratio = 1.0;
        w.economies[0].snap_workers_to_targets();
        for slot_index in 0..2 {
            w.apply_command(
                0,
                Command::SetSlotMode {
                    slot_index,
                    mode: FacilityMode::Off,
                },
            );
        }
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.hulls[0].hp, damaged_hp);

        w.apply_command(
            0,
            Command::SetSlotMode {
                slot_index: 0,
                mode: FacilityMode::Normal,
            },
        );
        w.economies[0].snap_workers_to_targets();
        let max_hp = w.hulls[0].max_hp;
        w.hulls[0].hp = max_hp - 0.001;
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.hulls[0].hp, max_hp);
    }

    #[test]
    fn facility_priority_and_timed_worker_transfer_work_as_specified() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.planets.clear();
        w.economies[0].slots = [FacilitySlot::Empty; FACILITY_SLOTS];
        // Slot 0: ResearchLab (cap 7), Slot 1: LightArtillery (cap 6), Slot 2: RepairBay (cap 5).
        w.economies[0].slots[0] =
            FacilitySlot::active(w.alloc_item(BlueprintId::ResearchLab), FacilityMode::Normal);
        w.economies[0].slots[1] =
            FacilitySlot::active(w.alloc_item(BlueprintId::LightArtillery), FacilityMode::Normal);
        w.economies[0].slots[2] =
            FacilitySlot::active(w.alloc_item(BlueprintId::RepairBay), FacilityMode::Normal);
        w.economies[0].population = 10.0;
        w.economies[0].active_ratio = 1.0;
        w.economies[0].snap_workers_to_targets();

        // Equal split across 3 normal slots: 10 / 3 each.
        for s in 0..3 {
            assert!((w.economies[0].slots[s].workers() - 10.0 / 3.0).abs() < 1e-6);
        }

        // Prioritize RepairBay (cap 5): targets become Repair=5, Lab=2.5, Artillery=2.5.
        w.apply_command(
            0,
            Command::SetSlotMode {
                slot_index: 2,
                mode: FacilityMode::Prioritized,
            },
        );
        // Transfer takes time (not instantaneous!).
        assert!((w.economies[0].slots[2].workers() - 10.0 / 3.0).abs() < 1e-6);

        // Step 0.5 yr (30 ticks): at CREW_TRANSFER_RATE = 2.0 pop/yr, Repair gains 1.0 worker!
        let before = w.economies[0].slots[2].workers();
        for _ in 0..30 {
            w.step_economy_and_research(SIM_DT);
        }
        let mid = w.economies[0].slots[2].workers();
        assert!(
            (mid - (before + 1.0)).abs() < 0.05,
            "expected +1.0 worker after 0.5 yr, got {}",
            mid - before
        );

        // Step another 1.0 yr -> reaches target 5.0!
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        assert!((w.economies[0].slots[2].workers() - 5.0).abs() < 1e-6);
        // Normal slots share the remaining population equally.
        let lab_w = w.economies[0].slots[0].workers();
        let art_w = w.economies[0].slots[1].workers();
        assert!((lab_w - art_w).abs() < 1e-6 && lab_w > 2.4);

        // Shut off RepairBay -> workers drain gradually toward 0 at CREW_TRANSFER_RATE!
        w.apply_command(
            0,
            Command::SetSlotMode {
                slot_index: 2,
                mode: FacilityMode::Off,
            },
        );
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        // After 1.0 yr: 5.0 - 2.0 = 3.0 remaining.
        assert!((w.economies[0].slots[2].workers() - 3.0).abs() < 0.05);
        for _ in 0..120 {
            w.step_economy_and_research(SIM_DT);
        }
        assert!(w.economies[0].slots[2].workers() < 1e-6);
    }

    #[test]
    fn active_pop_can_stay_awake_without_a_job_and_staff_facilities_fast() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.planets.clear();
        w.economies[0].slots = [FacilitySlot::Empty; FACILITY_SLOTS];
        // Slot 0: ResearchLab (cap 7, Normal), Slot 1: LightArtillery (cap 6, Off).
        w.economies[0].slots[0] =
            FacilitySlot::active(w.alloc_item(BlueprintId::ResearchLab), FacilityMode::Normal);
        w.economies[0].slots[1] =
            FacilitySlot::active(w.alloc_item(BlueprintId::LightArtillery), FacilityMode::Off);
        w.economies[0].population = 24.0;
        w.economies[0].active_ratio = 0.75; // 18.0 desired active pop vs 7 open jobs -> 11.0 unassigned active!
        w.economies[0].resources.biomass = 100.0;
        w.economies[0].snap_workers_to_targets();

        assert!((w.economies[0].slots[0].workers() - 7.0).abs() < 1e-6);
        assert!((w.economies[0].standby_crew - 11.0).abs() < 1e-6);
        assert!((w.economies[0].rates.active_population - 18.0).abs() < 1e-6);
        assert!((w.economies[0].rates.target_active_population - 18.0).abs() < 1e-6);

        // Turn off ResearchLab too -> all 18 stay active without a job instead of hibernating.
        w.apply_command(
            0,
            Command::SetSlotMode {
                slot_index: 0,
                mode: FacilityMode::Off,
            },
        );
        for _ in 0..240 {
            w.step_economy_and_research(SIM_DT);
        }
        assert!(w.economies[0].slots[0].workers() < 1e-6);
        assert!((w.economies[0].standby_crew - 18.0).abs() < 1e-4);
        assert!((w.economies[0].rates.active_population - 18.0).abs() < 1e-4);

        // Turn Artillery on (Prioritized): already-awake standby crew moves in at fast CREW_TRANSFER_RATE (2.0/yr).
        w.apply_command(
            0,
            Command::SetSlotMode {
                slot_index: 1,
                mode: FacilityMode::Prioritized,
            },
        );
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        assert!(
            (w.economies[0].slots[1].workers() - CREW_TRANSFER_RATE).abs() < 0.05,
            "expected fast transfer from standby ({CREW_TRANSFER_RATE}/yr), got {}",
            w.economies[0].slots[1].workers()
        );
        assert!((w.economies[0].rates.active_population - 18.0).abs() < 1e-4);

        // Unequipping a staffed slot releases its workers onto standby rather than cryo.
        w.apply_command(0, Command::UnequipSlot { slot_index: 1 });
        assert!((w.economies[0].standby_crew - 18.0).abs() < 1e-4);
        assert!((w.economies[0].rates.active_population - 18.0).abs() < 1e-4);
    }

    #[test]
    fn active_ratio_rescales_as_total_population_changes() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.planets.clear();
        w.economies[0].population = 24.0;
        w.economies[0].active_ratio = 0.5; // 12.0 active crew target
        w.economies[0].resources.biomass = 100.0;
        w.economies[0].snap_workers_to_targets();

        // Step 10 years of passive pop growth (0.28/yr -> +2.8 pop).
        for _ in 0..(10 * 60) {
            w.step_economy_and_research(SIM_DT);
        }
        let grown_pop = w.economies[0].population;
        assert!(grown_pop > 26.5, "expected population growth, got {grown_pop}");
        assert!(
            (w.economies[0].active_ratio - 12.0 / grown_pop).abs() < 1e-6,
            "expected slider ratio to move left with pop growth: ratio={}, expected={}",
            w.economies[0].active_ratio,
            12.0 / grown_pop
        );
        assert!(
            (w.economies[0].rates.target_active_population - 12.0).abs() < 1e-6,
            "target active crew should remain pinned at 12.0"
        );

        // Instant population gain (e.g. special project reward) rescales ratio immediately.
        w.economies[0].add_population(8.0);
        let boosted_pop = w.economies[0].population;
        assert!((boosted_pop - (grown_pop + 8.0)).abs() < 1e-6);
        assert!((w.economies[0].active_ratio - 12.0 / boosted_pop).abs() < 1e-6);
        assert!((w.economies[0].rates.target_active_population - 12.0).abs() < 1e-6);
    }

    #[test]
    fn pop_activate_rate_is_much_slower_than_job_move_and_hibernation() {
        assert!(CREW_ACTIVATE_RATE * 2.0 <= CREW_TRANSFER_RATE);

        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.planets.clear();
        w.economies[0].slots = [FacilitySlot::Empty; FACILITY_SLOTS];
        w.economies[0].slots[0] =
            FacilitySlot::active(w.alloc_item(BlueprintId::ResearchLab), FacilityMode::Normal);
        w.economies[0].slots[1] =
            FacilitySlot::active(w.alloc_item(BlueprintId::LightArtillery), FacilityMode::Off);
        w.economies[0].population = 24.0;
        w.economies[0].resources.biomass = 100.0;

        // 1. Pure activation (waking from hibernation 0 -> 12) runs at slow CREW_ACTIVATE_RATE.
        w.economies[0].active_ratio = 0.0;
        w.economies[0].snap_workers_to_targets();
        w.apply_command(0, Command::SetActivePopRatio { ratio: 0.5 });
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        let woke_in_1yr = w.economies[0].rates.active_population;
        assert!(
            (woke_in_1yr - CREW_ACTIVATE_RATE).abs() < 0.05,
            "expected waking at {CREW_ACTIVATE_RATE}/yr, got {woke_in_1yr}"
        );

        // 2. Pure hibernation (12 -> 0) runs at fast CREW_TRANSFER_RATE.
        w.economies[0].population = 24.0;
        w.economies[0].active_ratio = 0.5;
        w.economies[0].snap_workers_to_targets();
        w.apply_command(0, Command::SetActivePopRatio { ratio: 0.0 });
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        let hibernated_in_1yr = 12.0 - w.economies[0].rates.active_population;
        assert!(
            (hibernated_in_1yr - CREW_TRANSFER_RATE).abs() < 0.05,
            "expected hibernation at {CREW_TRANSFER_RATE}/yr, got {hibernated_in_1yr}"
        );

        // 3. Moving between jobs (active constant at 7, moving Lab -> Artillery) runs at fast CREW_TRANSFER_RATE.
        w.economies[0].population = 24.0;
        w.economies[0].active_ratio = 7.0 / 24.0;
        w.economies[0].snap_workers_to_targets();
        w.apply_command(
            0,
            Command::SetSlotMode {
                slot_index: 1,
                mode: FacilityMode::Prioritized,
            },
        );
        for _ in 0..60 {
            w.step_economy_and_research(SIM_DT);
        }
        let moved_in_1yr = w.economies[0].slots[1].workers();
        assert!(
            (moved_in_1yr - CREW_TRANSFER_RATE).abs() < 0.05,
            "expected inter-job transfer at {CREW_TRANSFER_RATE}/yr, got {moved_in_1yr}"
        );
        assert!(woke_in_1yr * 1.9 <= moved_in_1yr);
        assert!(woke_in_1yr * 1.9 <= hibernated_in_1yr);
    }

    #[test]
    fn artillery_consumes_mineral_per_shot_and_holds_fire_when_dry() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            ..MatchConfig::default()
        });
        w.galaxy.dust_clouds.clear();
        w.economies[0].slots = [FacilitySlot::Empty; FACILITY_SLOTS];
        w.economies[0].slots[0] = FacilitySlot::active(
            w.alloc_item(BlueprintId::LightArtillery),
            FacilityMode::Prioritized,
        );
        w.economies[0].snap_workers_to_targets();
        w.physics[0].pos = Vec2::new(0.0, 0.0);
        w.physics[1].pos = Vec2::new(500.0, 0.0);
        w.update_intel();
        w.combats[0].target = Some(CombatTarget::Ship { id: 1 });

        let shot_min = BlueprintId::LightArtillery
            .spec()
            .weapon
            .unwrap()
            .mineral_per_shot;
        assert!(shot_min > 0.0);

        // Cannot fire when mineral < mineral_per_shot.
        w.economies[0].resources.fuel = 100.0;
        w.economies[0].resources.mineral = shot_min * 0.5;
        w.step_combat_and_loot(SIM_DT);
        assert!(w.tracers.is_empty());

        // Fires and deducts exact mineral_per_shot when funded.
        w.economies[0].resources.mineral = 10.0;
        w.step_combat_and_loot(SIM_DT);
        assert_eq!(w.tracers.len(), 1);
        assert!((w.economies[0].resources.mineral - (10.0 - shot_min)).abs() < 1e-9);
    }

    #[test]
    fn pulse_star_boosts_research_with_smaller_fuel_field() {
        let mut w = GameWorld::new(MatchConfig::default());
        let pulsar = w.galaxy.stars.iter().find(|s| s.is_pulsar).unwrap().clone();
        let normal = w.galaxy.stars.iter().find(|s| !s.is_pulsar).unwrap().clone();
        // Move other stars far away so normal star refueling cannot overlap the pulsar test.
        for star in &mut w.galaxy.stars {
            if star.id != pulsar.id {
                star.pos += Vec2::new(50_000.0, 50_000.0);
            }
        }
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&w.galaxy.stars, w.galaxy.map_half_size + 60_000.0);
        w.physics[0].pos = pulsar.pos + Vec2::new(220.0, 0.0);
        w.physics[0].vel = Vec2::new(0.0, (pulsar.mu / 220.0).sqrt());
        w.navs[0].route.clear();
        w.navs[0].mode = NavMode::Manual;
        w.physics[0].thrust = Vec2::ZERO;

        w.step_ticks(10);
        assert!(w.economies[0].rates.pulsar_bonus > 1.0);
        let pulsar_fuel_in = w.economies[0].rates.flows.fuel_in_solar;
        assert!(
            pulsar_fuel_in > 0.1,
            "pulsars should provide a smaller refueling field, got {pulsar_fuel_in}"
        );

        // Compare against normal star at the exact same radius.
        let mut w2 = GameWorld::new(MatchConfig::default());
        for star in &mut w2.galaxy.stars {
            if star.id != normal.id {
                star.pos += Vec2::new(50_000.0, 50_000.0);
            }
        }
        w2.galaxy.star_grid = crate::world::StarSpatialGrid::build(&w2.galaxy.stars, w2.galaxy.map_half_size + 60_000.0);
        w2.physics[0].pos = normal.pos + Vec2::new(220.0, 0.0);
        w2.physics[0].vel = Vec2::new(0.0, (normal.mu / 220.0).sqrt());
        w2.navs[0].route.clear();
        w2.navs[0].mode = NavMode::Manual;
        w2.physics[0].thrust = Vec2::ZERO;
        w2.step_ticks(10);
        let normal_fuel_in = w2.economies[0].rates.flows.fuel_in_solar;
        assert!(
            normal_fuel_in > pulsar_fuel_in * 3.0,
            "normal star solar flux ({normal_fuel_in}) should greatly exceed pulsar flux ({pulsar_fuel_in})"
        );
    }

    #[test]
    fn multiple_labs_share_one_project_even_when_special_research_starts() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.economies[0].slots[3] = FacilitySlot::active(
            w.alloc_item(BlueprintId::ResearchLab),
            FacilityMode::Normal,
        );
        w.economies[0].snap_workers_to_targets();
        w.techs[0] = ShipTech::default();
        w.techs[0].completed_mask = TechId::ClassicalMechanics.bit();
        let select = || Command::SetResearchProjects {
            projects: vec![TechId::QuantumOptics, TechId::CoreDrills, TechId::IonInjectors],
        };
        w.apply_command(0, select());
        assert_eq!(w.techs[0].active_projects, [TechId::CoreDrills]);
        w.step_economy_and_research(SIM_DT);
        let saved = w.techs[0].progress[TechId::CoreDrills.index()];
        assert!(saved > 0.0);
        assert_eq!(saved, w.economies[0].rates.research_rate * SIM_DT);
        assert_eq!(w.techs[0].progress[TechId::IonInjectors.index()], 0.0);

        w.galaxy.special_projects[0].kind = crate::catalog::SpecialProjectKind::AncientDataVault;
        let sp = &w.galaxy.special_projects[0];
        w.physics[0].pos = w.galaxy.project_host_position(sp.host, w.time) + Vec2::new(90.0, 0.0);
        w.apply_command(0, Command::StartSpecialProject { project_id: sp.id });
        w.apply_command(0, select());
        assert!(w.techs[0].active_projects.is_empty());
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.techs[0].progress[TechId::CoreDrills.index()], saved);
        assert!(w.galaxy.special_projects[0].progress_by_ship[0] > 0.0);
        w.apply_command(0, Command::CancelSpecialProject);
        w.apply_command(0, select());
        assert_eq!(w.techs[0].active_projects, [TechId::CoreDrills]);
    }

    #[test]
    fn research_progress_multiplier_scales_work_without_changing_pulsar_bonus() {
        let measure = |multiplier, pulsar_bonus| {
            let mut world = GameWorld::new(MatchConfig {
                ai_count: 1,
                research_progress_multiplier: multiplier,
                ..MatchConfig::default()
            });
            let project = ALL_TECHS
                .into_iter()
                .find(|&t| world.techs[0].can_research(t))
                .expect("at least one researchable tech at startup");
            world.apply_command(0, Command::SetResearchProjects { projects: vec![project] });
            world.economies[0].rates.pulsar_bonus = pulsar_bonus;
            world.step_economy_and_research(SIM_DT);
            let rates = &world.economies[0].rates;
            assert_eq!(rates.pulsar_bonus, pulsar_bonus);
            (rates.research_rate, world.techs[0].progress[project.index()])
        };

        let (rate, progress) = measure(1.0, 0.0);
        assert!(rate > 0.0 && progress > 0.0);
        assert_eq!(measure(0.5, 0.0), (rate * 0.5, progress * 0.5));
        assert_eq!(measure(2.0, 0.0), (rate * 2.0, progress * 2.0));
        assert_eq!(measure(2.0, 1.0), (rate * 4.0, progress * 4.0));
    }

    #[test]
    fn zero_fuel_standby_allows_solar_trickle_recovery() {
        let mut w = GameWorld::new(MatchConfig::default());
        let star = w.galaxy.stars.iter().find(|s| !s.is_pulsar).unwrap().clone();
        w.apply_command(0, Command::ClearRoute);
        w.physics[0].pos = star.pos + Vec2::new(550.0, 0.0);
        w.physics[0].vel = Vec2::new(0.0, (star.mu / 550.0).sqrt());
        w.economies[0].resources.fuel = 0.0;
        w.step_ticks(60);
        let econ = &w.economies[0];
        assert!(econ.resources.fuel > 0.2);
        assert_eq!(econ.rates.flows.fuel_out_facilities, 0.0);
        assert_eq!(econ.rates.research_rate, 0.0);
        w.step_ticks(180);
        assert!(w.economies[0].resources.fuel >= 0.5);
    }

    #[test]
    fn lab_throughput_saturates_even_with_all_other_modules_offline() {
        let mut w = GameWorld::new(MatchConfig::default());
        for slot in &mut w.economies[0].slots {
            if let FacilitySlot::Active {
                module,
                ref mut mode,
                ..
            } = slot
            {
                *mode = if module.blueprint == BlueprintId::ResearchLab {
                    FacilityMode::Normal
                } else {
                    FacilityMode::Off
                };
            }
        }
        w.economies[0].active_ratio = 0.5;
        w.economies[0].snap_workers_to_targets();
        w.step_economy_and_research(SIM_DT);
        let rate = w.economies[0].rates.research_rate;
        assert!(rate > 0.0);
        w.economies[0].active_ratio = 1.0;
        w.economies[0].snap_workers_to_targets();
        w.step_economy_and_research(SIM_DT);
        assert_eq!(w.economies[0].rates.research_rate, rate);
    }

    #[test]
    fn convergence_cipher_can_be_researched_again_only_after_the_last_operator_is_lost() {
        let mut w = GameWorld::new(MatchConfig { ai_count: 2, ..MatchConfig::default() });
        let idx = w.galaxy.special_projects.iter().position(|sp| {
            sp.kind == crate::SpecialProjectKind::GateCipher
        }).unwrap();
        w.galaxy.special_projects[idx].progress_by_ship[0] = 10.0;
        w.complete_special_project(1, idx);
        w.kill_ship(1, DeathReason::HullDestroyed);
        w.step_ticks(1);
        assert!(w.galaxy.special_projects[idx].completed);

        w.galaxy.walls.step(1000.0, 1000.0, w.galaxy.wall_min_half);
        w.techs[2].completed_mask |= TechId::WarpGateActivation.bit();
        w.step_ticks(1);
        assert!(w.galaxy.special_projects[idx].completed);

        w.physics[2].extracted = true;
        w.galaxy.gates[0].status = GateStatus::Active { closes_at_tick: w.tick + 2 };
        w.step_ticks(1);
        assert!(w.galaxy.special_projects[idx].completed);
        w.step_ticks(1);
        let sp = &w.galaxy.special_projects[idx];
        assert!(!sp.completed);
        assert_eq!(sp.progress_by_ship[0], 0.0);
        assert!(!w.techs[0].has(TechId::WarpGateActivation));
    }

    #[test]
    fn gate_requires_crew_and_preserves_a_guests_channel_when_host_arrives() {
        let mut w = GameWorld::new(MatchConfig::default());
        let pos = w.galaxy.gates[0].pos;
        for id in 0..2 {
            w.techs[id].completed_mask |= TechId::WarpGateActivation.bit();
            w.physics[id].pos = pos + Vec2::new(40.0, 0.0);
            w.economies[id].rates.active_population = 0.0;
        }
        w.step_warp_gates(SIM_DT);
        assert_eq!(w.galaxy.gates[0].status, GateStatus::Dormant);
        w.economies[1].rates.active_population = 1.0;
        w.step_warp_gates(SIM_DT);
        w.economies[0].rates.active_population = 5.0;
        w.physics[0].pos = pos;
        w.step_warp_gates(SIM_DT);
        assert!(matches!(w.galaxy.gates[0].status,
            GateStatus::Activating { by_ship: 1, progress } if progress > SIM_DT));
        assert_eq!(w.economies[1].rates.docking_gate, Some(0));
        w.galaxy.gates[0].status = GateStatus::Active { closes_at_tick: 1800 };
        w.physics[0].pos = pos + Vec2::new(80.0, 0.0);
        w.step_warp_gates(SIM_DT);
        assert!(w.physics[1].extracted);
        assert!(!w.physics[0].extracted);
        assert_eq!(w.build_player_view(1).match_state, MatchState::Extracted { winner_id: 1 });
        assert_eq!(w.build_player_view(0).match_state, MatchState::Running);
    }

    #[test]
    fn extractions_do_not_end_the_match_for_remaining_civs() {
        let mut w = GameWorld::new(MatchConfig {
            gate_count: 2,
            ..MatchConfig::default()
        });
        for id in 0..2 {
            let gate = &mut w.galaxy.gates[id];
            gate.status = GateStatus::Active { closes_at_tick: 1800 };
            w.physics[id].pos = gate.pos + Vec2::new(10.0 + id as f64, 0.0);
        }
        w.step_warp_gates(SIM_DT);
        assert!(w.physics[0].extracted);
        assert!(w.physics[1].extracted);
        assert!(!w.physics[2].extracted);
        assert_eq!(w.build_player_view(0).match_state, MatchState::Extracted { winner_id: 0 });
        assert_eq!(w.build_player_view(1).match_state, MatchState::Extracted { winner_id: 1 });
        assert_eq!(w.build_player_view(2).match_state, MatchState::Running);

        // Simulation continues advancing for non-extracted civilizations.
        let tick_before = w.tick;
        let pos_before = w.physics[2].pos;
        w.step_ticks(30);
        assert_eq!(w.tick, tick_before + 30);
        assert_ne!(w.physics[2].pos, pos_before);
    }

    #[test]
    fn first_hit_warns_even_between_clock_boundaries() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.physics[1].pos = w.physics[0].pos + Vec2::new(60.0, 0.0);
        w.tick = 13;
        w.time = 13.0 * SIM_DT;
        w.economies[1].rates.workers_per_slot = 5.0;
        let initial_hp = w.hulls[0].hp;
        for _ in 0..105 {
            w.tick += 1;
            w.time += SIM_DT;
            w.step_combat_and_loot(SIM_DT);
        }
        assert!(w.hulls[0].hp < initial_hp);
        let notices = w.events[0]
            .iter()
            .filter(|e| matches!(e, GameEvent::UnderAttack { .. }))
            .count();
        assert_eq!(notices, 1);
    }

    #[test]
    fn gate_closes_before_extraction_after_thirty_years_and_can_reopen() {
        let mut w = GameWorld::new(MatchConfig::default());
        let pos = w.galaxy.gates[0].pos;
        w.physics[0].pos = pos;
        w.techs[0].completed_mask |= TechId::WarpGateActivation.bit();
        w.economies[0].rates.active_population = 1.0;
        w.galaxy.gates[0].status = GateStatus::Activating {
            by_ship: 0,
            progress: GATE_ACTIVATE_TIME - SIM_DT,
        };
        w.step_warp_gates(SIM_DT);
        let open = GateStatus::Active { closes_at_tick: 1800 };
        assert_eq!(w.galaxy.gates[0].status, open);
        // Skip unrelated AI travel and combat; exercise both sides of the deadline.
        w.tick = 1798;
        w.time = w.tick as f64 * SIM_DT;
        w.step_ticks(1);
        assert!(w.physics[0].extracted);
        assert_eq!(w.galaxy.gates[0].status, open);

        w.physics[1].pos = pos;
        w.physics[1].vel = Vec2::ZERO;
        w.navs[1].enter_manual();
        w.step_ticks(1);
        assert!(!w.physics[1].extracted);
        assert!(w.physics[1].pos.dist(pos) < GATE_EXTRACT_RADIUS);
        assert_eq!(w.galaxy.gates[0].status, GateStatus::Dormant);

        w.techs[1].completed_mask |= TechId::WarpGateActivation.bit();
        w.economies[1].rates.active_population = 1.0;
        w.step_warp_gates(SIM_DT);
        assert_eq!(w.galaxy.gates[0].status, GateStatus::Activating { by_ship: 1, progress: SIM_DT });
        w.step_warp_gates(GATE_ACTIVATE_TIME - SIM_DT);
        assert_eq!(w.galaxy.gates[0].status, GateStatus::Active { closes_at_tick: 3600 });
        w.step_warp_gates(SIM_DT);
        assert!(w.physics[1].extracted);
    }

    #[test]
    fn warp_gate_activation_and_extraction_wins_match() {
        let mut w = GameWorld::new(MatchConfig::default());
        // Clear guardians to isolate gate activation & extraction timing.
        w.entities.clear();
        w.techs[0].completed_mask |= TechId::WarpGateActivation.bit();
        let gate_pos = w.galaxy.gates[0].pos;
        w.physics[0].pos = gate_pos + Vec2::new(40.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].route.push(RouteStop::DockGate { gate_id: 0 });
        w.navs[0].mode = NavMode::Autopilot;
        w.economies[0].resources.biomass = 120.0;

        // Dock for 21s -> gate activates.
        w.step_ticks((GATE_ACTIVATE_TIME as u32 + 2) * 60);
        assert!(matches!(w.galaxy.gates[0].status, GateStatus::Active { .. }));

        // Enter gate core -> extracts self without stopping match for others!
        w.physics[0].pos = gate_pos;
        w.step_ticks(5);
        assert!(w.physics[0].extracted);
        assert_eq!(w.build_player_view(0).match_state, MatchState::Extracted { winner_id: 0 });
        assert_eq!(w.build_player_view(1).match_state, MatchState::Running);

        // Gate remains active so another civilization can extract afterward.
        let tick_after_first = w.tick;
        w.navs[1].route.clear();
        w.navs[1].mode = NavMode::Manual;
        w.physics[1].alive = true;
        w.physics[1].pos = gate_pos;
        w.physics[1].vel = Vec2::ZERO;
        w.step_ticks(5);
        assert_eq!(w.tick, tick_after_first + 5);
        assert!(w.physics[1].extracted);
    }

    #[test]
    fn contact_views_do_not_expose_internal_ai_strategies() {
        let mut w = GameWorld::new(MatchConfig::default());
        assert!(w.metas[1].personality.is_some());
        w.physics[1].pos = w.physics[0].pos + Vec2::new(120.0, 0.0);
        let view = w.build_player_view(0);
        let contact = view.contacts.iter().find(|c| c.id == 1).expect("contact 1 visible");
        // Exhaustive destructure guarantees ContactShipView cannot carry AI strategy/personality.
        let ContactShipView {
            id,
            name: _,
            color: _,
            pos: _,
            vel: _,
            heading: _,
            engine_power: _,
            hp: _,
            max_hp: _,
            drone_jamming: _,
            exposed_by_pulsar: _,
        } = contact;
        assert_eq!(*id, 1);
    }

    #[test]
    fn death_walls_close_after_grace_period() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.time = WALL_GRACE_TIME + 1.0;
        let before = w.galaxy.walls.max_x;
        w.step_ticks(120);
        assert!(w.galaxy.walls.max_x < before);
    }

    #[test]
    fn fog_of_war_hides_distant_gate_status() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.gates[0].status = GateStatus::Active { closes_at_tick: 1800 };
        // Ship 0 starts in outer ring far from central gates.
        let view = w.build_player_view(0);
        assert!(view.gates[0].status.is_none());
        // Move ship 0 close to gate 0 -> status becomes visible.
        w.physics[0].pos = w.galaxy.gates[0].pos + Vec2::new(200.0, 0.0);
        let view2 = w.build_player_view(0);
        assert_eq!(view2.gates[0].status, Some(GateStatus::Active { closes_at_tick: 1800 }));
    }

    #[test]
    fn whole_map_reveals_hidden_entities_without_altering_civilization_pov() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.galaxy.gates[0].status = GateStatus::Active { closes_at_tick: 1800 };
        let hidden_pos = Vec2::new(10_000.0, 10_000.0);
        w.physics[0].pos = hidden_pos;
        w.torpedoes.push(Torpedo {
            id: 1,
            owner: 0,
            pos: hidden_pos,
            vel: Vec2::ZERO,
            lifetime: 10.0,
        });
        w.kill_ship(1, DeathReason::HullDestroyed);
        w.debris[0].pos = hidden_pos;
        w.tracers.push(CombatTracer {
            id: 2,
            kind: ProjectileKind::Artillery,
            attacker: 0,
            from: hidden_pos,
            to: hidden_pos,
            hit: true,
            ttl: 1.0,
            max_ttl: 1.0,
        });

        let normal = w.build_player_view(2);
        assert!(!normal.contacts.iter().any(|ship| ship.id == 0));
        assert!(normal.torpedoes.is_empty());
        assert!(normal.debris.is_empty());
        assert!(normal.tracers.is_empty());
        assert!(normal.planets.len() < w.galaxy.planets.len());
        assert_eq!(
            serde_json::to_value(w.build_inspector_view(Some(2))).unwrap(),
            serde_json::to_value(normal).unwrap(),
        );

        let map = w.build_inspector_view(None);
        assert_eq!(map.self_ship.id, 0);
        assert_eq!(map.match_state, MatchState::Running);
        assert_eq!(map.planets.len(), w.galaxy.planets.len());
        assert!(map.planets.iter().all(|planet| planet.currently_visible));
        assert!(map.stars.iter().all(|star| star.surveyed));
        assert_eq!(map.gates[0].status, Some(GateStatus::Active { closes_at_tick: 1800 }));
        assert_eq!(map.contacts.len(), w.metas.len() - 2);
        assert_eq!(map.torpedoes[0].id, 1);
        assert_eq!(map.debris[0].id, w.debris[0].id);
        assert_eq!(map.tracers[0].from, hidden_pos);
    }

    #[test]
    fn inspector_clock_outlives_pilots_but_freezes_on_exact_last_tick() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            ..MatchConfig::default()
        });
        w.physics[0].extracted = true;
        w.apply_command(0, Command::SetPaused { paused: true });
        assert_eq!(w.build_player_view(0).match_state, MatchState::Extracted { winner_id: 0 });
        assert_eq!(w.build_inspector_view(Some(0)).match_state, MatchState::Paused);
        assert_eq!(w.build_inspector_view(None).match_state, MatchState::Paused);
        w.step_ticks(5);
        assert_eq!(w.tick, 0);
        assert!(!w.is_finished());

        w.apply_command(0, Command::SetPaused { paused: false });
        assert_eq!(w.build_inspector_view(Some(0)).match_state, MatchState::Running);
        w.physics[1].pos = w.galaxy.stars[0].pos;
        w.step_ticks(30);
        assert!(w.is_finished());
        assert_eq!(w.tick, 1);
        assert_eq!(w.time, SIM_DT);
        assert!(!w.build_inspector_view(Some(1)).self_ship.alive);
        assert_eq!(w.build_inspector_view(None).match_state, MatchState::Paused);
        let speed = w.years_per_second;
        w.apply_command(0, Command::SetGameSpeed { speed: 8.0 });
        w.step_ticks(60);
        assert_eq!(w.tick, 1);
        assert_eq!(w.years_per_second, speed);
    }

    #[test]
    fn launcher_preserves_world_velocity_and_only_charges_for_valid_shots() {
        let mut w = GameWorld::new(MatchConfig::default());
        let launcher = w.alloc_item(BlueprintId::TorpedoLauncher);
        w.economies[0].slots[3] = FacilitySlot::active(launcher, FacilityMode::Normal);
        w.economies[0].snap_workers_to_targets();
        w.physics[0].vel = Vec2::new(40.0, -30.0);
        let fuel = w.economies[0].resources.fuel;
        for vx in [0.0, f64::NAN, f64::INFINITY] {
            w.apply_command(0, Command::LaunchTorpedo { vx, vy: 0.0 });
        }
        assert!(w.torpedoes.is_empty());
        assert_eq!(w.economies[0].resources.fuel, fuel);
        assert_eq!(w.combats[0].cooldowns[3], 0.0);

        w.apply_command(0, Command::LaunchTorpedo { vx: -30.0, vy: 60.0 });
        w.apply_command(0, Command::LaunchTorpedo { vx: 300.0, vy: 400.0 });
        let view = w.build_player_view(0);
        assert_eq!(view.torpedoes.len(), 1);
        assert_eq!(view.torpedoes[0].pos, w.physics[0].pos);
        assert_eq!(view.torpedoes[0].vel, Vec2::new(-30.0, 60.0));
        assert_eq!(view.self_ship.resources.fuel, fuel - 2.0);
        assert_eq!(view.self_ship.weapon_cooldowns[3], 9.0);

        w.combats[0].cooldowns[3] = 0.0;
        w.apply_command(0, Command::LaunchTorpedo { vx: 300.0, vy: 400.0 });
        assert_eq!(w.torpedoes[1].vel, Vec2::new(144.0, 192.0));
    }

    #[test]
    fn torpedo_fuse_ignores_owner_and_extracted_ships_but_blast_hits_nearby_hulls() {
        let mut w = GameWorld::new(MatchConfig { ai_count: 2, ..MatchConfig::default() });
        // Isolate the fuse from celestial bodies, guardians and automatic weapons.
        let pos = Vec2::new(40_000.0, 0.0);
        for (ship, combat) in w.physics.iter_mut().zip(&mut w.combats) {
            ship.pos = pos;
            combat.auto_engage = false;
        }
        w.physics[1].extracted = true;
        w.physics[2].pos.x += 84.0;
        w.torpedoes.push(Torpedo {
            id: 1, owner: 0, pos, vel: Vec2::new(240.0, 0.0), lifetime: TORPEDO_LIFETIME,
        });
        let hp = w.hulls[0].hp;
        w.step_combat_and_loot(SIM_DT);
        assert_eq!(w.torpedoes[0].pos.x, pos.x + 4.0);
        w.step_combat_and_loot(SIM_DT);
        assert!(w.torpedoes.is_empty());
        assert_eq!(w.tracers.len(), 1);
        assert_eq!(w.tracers[0].kind, ProjectileKind::TorpedoBlast);
        assert_eq!(w.tracers[0].from.x, pos.x + 6.0);
        assert_eq!(w.hulls[0].hp, hp - TORPEDO_DAMAGE);
        assert_eq!(w.hulls[1].hp, w.hulls[1].max_hp);
        assert_eq!(w.hulls[2].hp, w.hulls[2].max_hp - TORPEDO_DAMAGE);
    }

    #[test]
    fn combat_torpedo_detonation_spawns_debris_and_allows_looting() {
        let mut w = GameWorld::new(MatchConfig::default());
        w.techs[0].completed_mask |= TechId::ProximityTorpedoes.bit();
        let launcher = w.alloc_item(BlueprintId::TorpedoLauncher);
        w.economies[0].slots[3] = FacilitySlot::active(launcher, FacilityMode::Normal);
        w.economies[0].snap_workers_to_targets();
        // Position ship 0 and enemy ship 1 near origin in open space.
        w.physics[0].pos = Vec2::new(0.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].mode = NavMode::Manual;
        w.physics[1].pos = Vec2::new(110.0, 0.0);
        w.physics[1].vel = Vec2::ZERO;
        w.navs[1].route.clear();
        w.navs[1].mode = NavMode::Manual;
        w.hulls[1].hp = 40.0;

        w.apply_command(0, Command::LaunchTorpedo { vx: 120.0, vy: 0.0 });
        assert_eq!(w.torpedoes.len(), 1);

        // The proximity blast kills ship 1 and leaves salvageable debris.
        w.step_ticks(180);
        assert!(!w.physics[1].alive);
        assert!(!w.debris.is_empty());

        // Move ship 0 next to debris and verify sequential module salvage + resource siphon.
        w.economies[0].resources.mineral = 10.0;
        let inv_before = w.economies[0].inventory.len();
        let deb_id = w.debris[0].id;
        let mod_id = w.debris[0]
            .items
            .iter()
            .find(|e| matches!(e.item, SalvageItemKind::Module { .. }))
            .expect("debris has module")
            .salvage_id;
        let min_id = w.debris[0]
            .items
            .iter()
            .find(|e| e.item == SalvageItemKind::Resource { resource: ResourceKind::Mineral })
            .expect("debris has minerals")
            .salvage_id;
        w.apply_command(
            0,
            Command::SetDebrisSalvageOrder {
                debris_id: deb_id,
                order: vec![mod_id, min_id],
            },
        );
        w.physics[0].pos = w.debris[0].pos;
        w.step_ticks(300); // 5 seconds > 3.2s module salvage + 1.8s mineral siphon
        assert!(w.economies[0].inventory.len() > inv_before);
        assert!(w.economies[0].resources.mineral > 20.0);
    }

    #[test]
    fn factory_queue_produces_module_and_planet_orbit_extracts() {
        let mut w = GameWorld::new(MatchConfig::default());
        let hab = w
            .galaxy
            .planets
            .iter()
            .find(|p| p.kind == PlanetKind::Habitable)
            .unwrap()
            .clone();
        let p_pos = w.galaxy.planet_position(hab.id, w.time);
        w.physics[0].pos = p_pos + Vec2::new(hab.radius + 35.0, 0.0);
        w.physics[0].vel = hab.velocity_at(w.time);
        w.navs[0].route = vec![RouteStop::OrbitPlanet {
            planet_id: hab.id,
            radius: hab.radius + 35.0,
            direction: 1,
        }];
        w.economies[0].resources.biomass = 50.0;
        let inv_before = w.economies[0].inventory.len();
        let first_empty = w.economies[0]
            .slots
            .iter()
            .position(|s| s.is_empty())
            .unwrap();
        w.apply_command(
            0,
            Command::QueueFactory {
                blueprint: BlueprintId::ResearchLab,
            },
        );
        assert_eq!(w.economies[0].factory_queue.len(), 1);

        // Step 20 seconds -> built-in constant fabricator finishes ResearchLab (22/1.8 ≈ 12.2yr)
        // + equips (5yr) & habitable planet replenishes biomass!
        w.step_ticks(20 * 60);
        assert_eq!(w.economies[0].inventory.len(), inv_before);
        assert_eq!(
            w.economies[0].slots[first_empty].active_blueprint(),
            Some(BlueprintId::ResearchLab)
        );
        assert!(w.economies[0].resources.biomass > 50.0);
    }

    #[test]
    fn multi_minute_ai_match_stays_finite_and_active() {
        let mut w = GameWorld::new(MatchConfig {
            seed: 99123,
            player_name: "Tester".into(),
            player_color: "#74e2f2".into(),
            ai_count: 5,
            ..MatchConfig::default()
        });
        // Simulate 90 seconds of full 60Hz gameplay with 5 AI personalities.
        w.step_ticks(90 * 60);
        for phys in &w.physics {
            assert!(phys.pos.x.is_finite() && phys.pos.y.is_finite());
            assert!(phys.vel.x.is_finite() && phys.vel.y.is_finite());
        }
        // At least one AI civilization should have completed at least one tech in 90s.
        let any_ai_researched = w.techs[1..].iter().any(|t| t.completed_mask != 0);
        assert!(any_ai_researched);
    }

    #[test]
    fn custom_match_config_knobs_and_year_scale_work() {
        let abundant = GameWorld::new(MatchConfig {
            seed: 7771,
            map_half_size: 8400.0,
            star_density: 1.8,
            planet_rarity: 0.5,
            pulsar_count: 5,
            gate_count: 6,
            wall_close_speed: 0.0,
            years_per_second: 2.5,
            ..MatchConfig::default()
        });
        let scarce = GameWorld::new(MatchConfig {
            seed: 7771,
            map_half_size: 3600.0,
            star_density: 0.5,
            planet_rarity: 2.2,
            pulsar_count: 1,
            gate_count: 2,
            wall_close_speed: 14.0,
            years_per_second: 0.5,
            ..MatchConfig::default()
        });

        assert_eq!(abundant.galaxy.map_half_size, 8400.0);
        assert_eq!(abundant.galaxy.gates.len(), 6);
        assert_eq!(
            abundant.galaxy.stars.iter().filter(|s| s.is_pulsar).count(),
            5
        );
        assert_eq!(scarce.galaxy.gates.len(), 2);
        assert_eq!(
            scarce.galaxy.stars.iter().filter(|s| s.is_pulsar).count(),
            1
        );
        assert!(abundant.galaxy.stars.len() > scarce.galaxy.stars.len());
        let avg_planets_abundant =
            abundant.galaxy.planets.len() as f64 / abundant.galaxy.stars.len() as f64;
        let avg_planets_scarce =
            scarce.galaxy.planets.len() as f64 / scarce.galaxy.stars.len() as f64;
        assert!(avg_planets_abundant > avg_planets_scarce + 0.8);

        // Verify wall_close_speed = 0 keeps walls open and game speed governs tick clock rate,
        // NOT a cosmetic multiplier on time_years or resource deltas.
        let mut w = abundant;
        w.step_ticks(30 * 60);
        let view = w.build_player_view(0);
        assert!(!view.walls.active);
        assert_eq!(view.years_per_second, 2.5);
        assert!((view.time_years - view.time).abs() < 1e-6);
        assert_eq!(view.map_half_size, 8400.0);

        // Changing game speed live via Command::SetGameSpeed clamps cleanly and does not jump time.
        let time_before = view.time_years;
        w.apply_command(0, Command::SetGameSpeed { speed: 0.5 });
        let view_slow = w.build_player_view(0);
        assert_eq!(view_slow.years_per_second, 0.5);
        assert!((view_slow.time_years - time_before).abs() < 1e-6);
    }

    #[test]
    fn appending_to_a_planet_approach_passes_it_without_capture() {
        let mut w = GameWorld::new(MatchConfig::default());
        let star_id = w.galaxy.spawn_star_ids[0];
        let star_pos = w.galaxy.stars[star_id as usize].pos;
        let planet = &w.galaxy.star_planets(star_id)[0];
        let radius = planet.radius + 45.0;
        let pos = planet.position_at(star_pos, w.time);
        let radial = (pos - star_pos).normalized_or_zero();
        w.physics[0].pos = pos + radial * radius;
        w.physics[0].vel = planet.velocity_at(w.time)
            + Vec2::new(-radial.y, radial.x) * (planet.mu / radius).sqrt();
        let orbit = RouteStop::OrbitPlanet { planet_id: planet.id, radius, direction: 1 };
        w.apply_command(0, Command::SetRoute { stops: vec![orbit] });
        w.apply_command(0, Command::PushRouteStop {
            stop: RouteStop::Waypoint { x: pos.x + 700.0, y: pos.y },
        });
        w.step_ticks(1);
        assert_eq!(w.navs[0].mode, NavMode::Autopilot);
        assert!(matches!(w.navs[0].route.as_slice(), [RouteStop::Waypoint { .. }]));
    }

    #[test]
    fn autopilot_approaches_fast_inner_planet_locks_orbit_and_extracts() {
        let mut w = GameWorld::new(MatchConfig::default());
        let starter_star_id = w.galaxy.spawn_star_ids[0];
        let star_planets = w.galaxy.star_planets(starter_star_id);
        // Pick the innermost (fastest-moving) habitable planet in the starter system!
        let hab = star_planets
            .iter()
            .find(|p| p.kind == PlanetKind::Habitable)
            .unwrap()
            .clone();

        // Place ship 750 km away from the star so it must transit, lead-intercept, and insert into orbit.
        let star_pos = w.galaxy.stars[starter_star_id as usize].pos;
        w.physics[0].pos = star_pos + Vec2::new(750.0, 220.0);
        w.physics[0].vel = Vec2::new(-18.0, 24.0);
        w.economies[0].resources.fuel = w.economies[0].caps.fuel;
        w.economies[0].resources.biomass = 40.0;

        let desired_r = hab.radius * 2.1 + 26.0;
        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::OrbitPlanet {
                    planet_id: hab.id,
                    radius: desired_r,
                    direction: 1,
                }],
            },
        );
        assert_eq!(w.navs[0].mode, NavMode::Autopilot);

        // Step up to 35 seconds until the ship enters locked Orbiting state.
        let mut locked_at_tick = None;
        for tick in 1..=(35 * 60) {
            w.step_ticks(1);
            if w.navs[0].mode == NavMode::Orbiting {
                locked_at_tick = Some(tick);
                break;
            }
        }
        assert!(
            locked_at_tick.is_some(),
            "ship should transition from Autopilot into locked Orbiting state around moving inner planet"
        );

        let (locked_r, precomputed_fuel_rate) = match w.navs[0].lock {
            Some(crate::ship::OrbitFollowLock::OrbitPlanet {
                planet_id,
                radius,
                fuel_per_sec,
                ..
            }) => {
                assert_eq!(planet_id, hab.id);
                (radius, fuel_per_sec)
            }
            other => panic!("expected OrbitPlanet lock, got {:?}", other),
        };

        // Hold orbit for 30 full seconds (more than a full revolution around the star!).
        let bio_at_lock = w.economies[0].resources.biomass;
        for _ in 0..(30 * 60) {
            let fuel_eff = w.techs[0].fuel_efficiency_mult();
            w.step_ticks(1);
            assert_eq!(w.navs[0].mode, NavMode::Orbiting);
            let p_pos = w.galaxy.planet_position(hab.id, w.time);
            let dist = w.physics[0].pos.dist(p_pos);
            assert!(
                (dist - locked_r).abs() < 1e-3,
                "locked ship must track planet at exact orbit radius (got {dist}, expected {locked_r})"
            );
            assert_eq!(w.economies[0].rates.extracting_planet, Some(hab.id));
            assert!(
                (w.economies[0].rates.flows.fuel_out_engines - precomputed_fuel_rate * fuel_eff)
                    .abs()
                    < 1e-4,
                "engine fuel rate must match pre-computed station-keeping burn"
            );
        }
        assert!(
            w.economies[0].resources.biomass > bio_at_lock + 20.0,
            "locked orbit around habitable planet must reliably harvest biomass"
        );

        // Issuing manual thrust exits the locked state seamlessly without teleporting.
        let pos_before = w.physics[0].pos;
        w.apply_command(0, Command::CutThrust);
        assert_eq!(w.navs[0].mode, NavMode::Manual);
        assert!(w.navs[0].lock.is_none());
        assert_eq!(w.physics[0].pos, pos_before);
    }

    #[test]
    fn autopilot_follow_ship_transitions_into_locked_following_state() {
        let mut w = GameWorld::new(MatchConfig { ai_count: 1, ..MatchConfig::default() });
        // Test formation holding, not whether a pursuing Warlord survives a duel.
        w.metas[1].personality = None;
        for combat in &mut w.combats {
            combat.auto_engage = false;
        }
        // Put both ships in open space with ship 1 cruising smoothly, ship 0 approaching.
        w.galaxy.dust_clouds.clear();
        w.physics[1].pos = Vec2::new(200.0, 0.0);
        w.physics[1].vel = Vec2::new(30.0, 12.0);
        w.navs[1].route.clear();
        w.navs[1].enter_manual();
        w.physics[1].thrust = Vec2::ZERO;

        w.physics[0].pos = Vec2::new(-240.0, -40.0);
        w.physics[0].vel = Vec2::new(35.0, 10.0);
        w.economies[0].resources.fuel = w.economies[0].caps.fuel;
        w.update_intel();

        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::FollowShip {
                    target_id: 1,
                    stand_off: 180.0,
                }],
            },
        );
        assert_eq!(w.navs[0].mode, NavMode::Autopilot);

        let mut entered_following = false;
        for _ in 0..(25 * 60) {
            w.step_ticks(1);
            if w.navs[0].mode == NavMode::Following {
                entered_following = true;
                break;
            }
        }
        assert!(
            entered_following,
            "ship should transition into Following lock"
        );
        assert!(matches!(
            w.navs[0].lock,
            Some(crate::ship::OrbitFollowLock::FollowShip { target_id: 1, .. })
        ));

        // Hold formation for 5 seconds and check exact stand-off tracking.
        for _ in 0..(5 * 60) {
            w.step_ticks(1);
            assert_eq!(w.navs[0].mode, NavMode::Following);
            let dist = w.physics[0].pos.dist(w.physics[1].pos);
            assert!((dist - 180.0).abs() < 1e-3);
        }
    }

    #[test]
    fn mutual_follow_moves_continuously_and_can_return_to_one_way_follow() {
        let mut w = GameWorld::new(MatchConfig { ai_count: 1, ..MatchConfig::default() });
        w.galaxy.dust_clouds.clear();
        let velocity = Vec2::new(0.0, 12.0);
        for (i, stand_off) in [360.0, 320.0].into_iter().enumerate() {
            w.metas[i].personality = None;
            w.combats[i].auto_engage = false;
            w.physics[i].pos = Vec2::new(i as f64 * 340.0, 0.0);
            w.physics[i].vel = velocity;
            w.apply_command(i as ShipId, Command::SetRoute {
                stops: vec![RouteStop::FollowShip { target_id: (1 - i) as ShipId, stand_off }],
            });
        }
        w.update_intel();
        for _ in 0..120 {
            let before = [w.physics[0], w.physics[1]];
            w.step_ticks(1);
            for (i, prev) in before.iter().enumerate() {
                let ship = &w.physics[i];
                let expected = prev.pos + (prev.vel + ship.vel) * (0.5 * SIM_DT);
                let jump = ship.pos.dist(expected);
                assert!(jump < 1e-6, "ship {i} jumped {jump} units on tick {}", w.tick);
                assert!(!w.navs[i].route.is_empty());
            }
        }

        // Manual override leaves the saved follow route in place, but breaks the cycle.
        w.apply_command(0, Command::CutThrust);
        for _ in 0..300 {
            let prev = w.physics[1];
            w.step_ticks(1);
            let expected = prev.pos + (prev.vel + w.physics[1].vel) * (0.5 * SIM_DT);
            assert!(w.physics[1].pos.dist(expected) < 1e-6, "double step on lock acquisition");
            if w.navs[1].mode == NavMode::Following {
                break;
            }
        }
        assert_eq!(w.navs[1].mode, NavMode::Following);
    }

    #[test]
    fn planet_orbit_lock_releases_when_fuel_runs_out() {
        let mut w = GameWorld::new(MatchConfig::default());
        let hab = w
            .galaxy
            .planets
            .iter()
            .find(|p| p.kind == PlanetKind::Habitable)
            .unwrap()
            .clone();
        let star = &w.galaxy.stars[hab.star_id as usize];
        let target_r = hab.radius + 32.0;
        let p_pos = hab.position_at(star.pos, w.time);
        let p_vel = hab.velocity_at(w.time);
        let rel_speed = (hab.mu / target_r).sqrt();
        w.physics[0].pos = p_pos + Vec2::new(target_r, 0.0);
        w.physics[0].vel = p_vel + Vec2::new(0.0, rel_speed);
        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::OrbitPlanet {
                    planet_id: hab.id,
                    radius: target_r,
                    direction: 1,
                }],
            },
        );
        w.step_ticks(2);
        assert_eq!(w.navs[0].mode, NavMode::Orbiting);

        // Drain fuel to 0 -> lock must cleanly release back to Autopilot (cannot maintain station-keeping).
        w.economies[0].resources.fuel = 0.0;
        w.step_ticks(1);
        assert_eq!(w.navs[0].mode, NavMode::Autopilot);
        assert!(w.navs[0].lock.is_none());
    }

    #[test]
    fn supports_up_to_30_ai_civilizations() {
        let mut cfg = MatchConfig::default();
        cfg.ai_count = MAX_AI_COUNT;
        let mut w = GameWorld::new(cfg.clone());
        assert_eq!(w.metas.len(), 1 + MAX_AI_COUNT);
        assert_eq!(w.galaxy.spawn_star_ids.len(), 1 + MAX_AI_COUNT);

        // All 30 AI civs have unique names.
        let mut names = std::collections::HashSet::new();
        for meta in &w.metas[1..] {
            assert!(
                names.insert(meta.name.as_str()),
                "duplicate AI name: {}",
                meta.name
            );
        }
        assert_eq!(names.len(), MAX_AI_COUNT);

        // Step simulation cleanly with all 31 civilizations active.
        w.step_ticks(60);
        let view = w.build_player_view(0);
        assert_eq!(view.civs.len(), 1 + MAX_AI_COUNT);

        // Above-max values clamp to MAX_AI_COUNT.
        cfg.ai_count = 99;
        let clamped = GameWorld::new(cfg);
        assert_eq!(clamped.metas.len(), 1 + MAX_AI_COUNT);
    }

    #[test]
    fn startup_grants_three_available_techs_to_every_civ() {
        let w = GameWorld::new(MatchConfig {
            ai_count: 4,
            ..MatchConfig::default()
        });
        for (i, tech) in w.techs.iter().enumerate() {
            assert_eq!(
                tech.completed_mask.count_ones(),
                3,
                "civ {i} must start with exactly 3 completed techs"
            );
            assert!(tech.can_research(TechId::AncientCipher));
            assert!(!tech.has(TechId::WarpGateActivation));
            for &tid in &ALL_TECHS {
                if tech.has(tid) {
                    if let Some(a) = tid.spec().prereq_a {
                        assert!(tech.has(a), "civ {i} missing prereq_a for {tid:?}");
                    }
                    if let Some(b) = tid.spec().prereq_b {
                        assert!(tech.has(b), "civ {i} missing prereq_b for {tid:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn teleportation_blinks_ship_with_fuel_and_cooldown() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            ..MatchConfig::default()
        });
        let item = w.alloc_item(BlueprintId::PhaseTeleporter);
        w.economies[0].slots[3] = FacilitySlot::active(item, FacilityMode::Normal);
        w.economies[0].snap_workers_to_targets();
        w.physics[0].pos = Vec2::new(0.0, 0.0);
        w.physics[0].vel = Vec2::new(15.0, 0.0);
        w.economies[0].resources.fuel = 80.0;
        let ab = BlueprintId::PhaseTeleporter.spec().ability.unwrap();

        // Blink beyond range clamps cleanly to ability.range.
        w.apply_command(0, Command::Teleport { x: 2000.0, y: 0.0 });
        assert!((w.physics[0].pos.x - ab.range).abs() < 1e-6);
        assert!((w.economies[0].resources.fuel - (80.0 - ab.fuel_cost)).abs() < 1e-6);
        assert!((w.combats[0].cooldowns[3] - ab.cooldown).abs() < 1e-6);
        assert!(w
            .tracers
            .iter()
            .any(|t| t.kind == ProjectileKind::TeleportBlink));

        // Cooldown prevents immediate second blink.
        let pos_after = w.physics[0].pos;
        w.apply_command(0, Command::Teleport { x: 0.0, y: 0.0 });
        assert_eq!(w.physics[0].pos, pos_after);
    }

    #[test]
    fn mini_blackhole_creates_dynamic_gravity_breaks_orbit_and_expires_after_four_years() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            ..MatchConfig::default()
        });
        // Put ship 1 in a locked star orbit.
        let star = w.galaxy.stars[0].clone();
        let orbit_r = 260.0;
        w.physics[1].pos = star.pos + Vec2::new(orbit_r, 0.0);
        w.physics[1].vel = Vec2::new(0.0, (star.mu / orbit_r).sqrt());
        w.metas[1].personality = None;
        w.apply_command(
            1,
            Command::SetRoute {
                stops: vec![RouteStop::OrbitStar {
                    star_id: star.id,
                    radius: orbit_r,
                    direction: 1,
                }],
            },
        );
        w.step_ticks(2);
        assert_eq!(w.navs[1].mode, NavMode::Orbiting);

        // Give ship 0 a SingularityGenerator and spawn a mini blackhole near ship 1.
        let item = w.alloc_item(BlueprintId::SingularityGenerator);
        w.economies[0].slots[3] = FacilitySlot::active(item, FacilityMode::Normal);
        w.economies[0].snap_workers_to_targets();
        w.physics[0].pos = w.physics[1].pos + Vec2::new(350.0, 0.0);
        w.economies[0].resources.fuel = 100.0;
        let target = w.physics[1].pos + Vec2::new(220.0, 0.0);
        w.apply_command(
            0,
            Command::SpawnBlackhole {
                x: target.x,
                y: target.y,
            },
        );
        assert_eq!(w.blackholes.len(), 1);
        assert!((w.blackholes[0].remaining - 4.0).abs() < 1e-6);
        assert!(w.blackholes[0].mu > 1_500_000.0);

        // Next tick breaks ship 1's locked orbit due to dynamic gravity perturbation!
        w.step_ticks(1);
        assert_ne!(
            w.navs[1].mode,
            NavMode::Orbiting,
            "dynamic blackhole gravity must break Keplerian orbital rail"
        );

        // Colliding with the mini blackhole deals only minor damage (does not instakill).
        let hp_before = w.hulls[1].hp;
        w.physics[1].pos = target + Vec2::new(MINI_BLACKHOLE_RADIUS + SHIP_RADIUS + 4.0, 0.0);
        w.physics[1].vel = Vec2::new(-80.0, 0.0);
        w.step_ticks(5);
        assert!(w.physics[1].alive, "blackhole collision must not instakill");
        assert!(w.hulls[1].hp < hp_before && hp_before - w.hulls[1].hp < 35.0);

        // After 4 years (240 ticks total), mini blackhole evaporates cleanly.
        w.step_ticks(240);
        assert!(w.blackholes.is_empty());
    }

    #[test]
    fn special_project_requires_orbit_and_disappears_after_completion() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            ..MatchConfig::default()
        });
        assert!(!w.galaxy.special_projects.is_empty());
        let sp = w.galaxy.special_projects[0].clone();
        let host_pos = w.galaxy.project_host_position(sp.host, w.time);

        // Cannot start while far away.
        w.physics[0].pos = host_pos + Vec2::new(2500.0, 0.0);
        w.apply_command(0, Command::StartSpecialProject { project_id: sp.id });
        assert!(w.economies[0].active_special_project.is_none());

        // Move into orbit of host and start the project (90 km is inside both planet and star zones).
        w.physics[0].pos = host_pos + Vec2::new(90.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].enter_manual();
        w.apply_command(0, Command::StartSpecialProject { project_id: sp.id });
        assert_eq!(w.economies[0].active_special_project, Some(sp.id));

        // Ensure high output and run until completed.
        for _ in 0..4000 {
            w.economies[0].resources.fuel = w.economies[0].caps.fuel;
            w.economies[0].resources.biomass = w.economies[0].caps.biomass;
            let cur_host = w.galaxy.project_host_position(sp.host, w.time);
            w.physics[0].pos = cur_host + Vec2::new(90.0, 0.0);
            w.physics[0].vel = Vec2::ZERO;
            w.step_ticks(1);
            if w.galaxy.special_projects[0].completed {
                break;
            }
        }
        assert!(w.galaxy.special_projects[0].completed);
        assert!(w.economies[0].active_special_project.is_none());
        let view = w.build_player_view(0);
        assert!(!view.special_projects.iter().any(|p| p.id == sp.id));
        assert!(w.events[0]
            .iter()
            .any(|e| matches!(e, GameEvent::SpecialProjectCompleted { .. })));
    }

    #[test]
    fn lv2_vision_and_cosmic_dust_attenuate_visibility_along_direction() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            ..MatchConfig::default()
        });
        w.galaxy.dust_clouds = vec![crate::world::DustCloud {
            id: 0,
            center: Vec2::new(500.0, 0.0),
            bound_radius: 260.0,
            lobes: vec![crate::world::DustLobe {
                x: 500.0,
                y: 0.0,
                radius: 250.0,
            }],
            seed: 7,
        }];
        let lv1 = 1250.0;
        let lv2 = lv1 * LV2_SENSOR_MULTIPLIER;

        // Clear direction (negative X): sees full Lv1 and Lv2.
        assert!(w.galaxy.can_see_lv1(Vec2::ZERO, Vec2::new(-1200.0, 0.0), lv1));
        assert!(w.galaxy.can_see_lv2(Vec2::ZERO, Vec2::new(-2600.0, 0.0), lv2));

        // Inside dust cloud: Lv1 shrinks to 0.1x (125 km), Lv2 shrinks to 0.4x (1100 km).
        let in_dust = Vec2::new(500.0, 0.0);
        assert!(w.galaxy.can_see_lv1(in_dust, in_dust + Vec2::new(110.0, 0.0), lv1));
        assert!(!w.galaxy.can_see_lv1(in_dust, in_dust + Vec2::new(160.0, 0.0), lv1));

        // Looking through dust along +X blocks sight behind the cloud for Lv1,
        // while Lv2 penetrates deeper (0.4x attenuation).
        assert!(!w.galaxy.can_see_lv1(Vec2::ZERO, Vec2::new(900.0, 0.0), lv1));
        assert!(w.galaxy.can_see_lv2(Vec2::ZERO, Vec2::new(900.0, 0.0), lv2));
    }

    fn gate_encounter() -> GameWorld {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2,
            gate_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);
        w.galaxy.wormholes.clear();
        w.galaxy.dust_clouds.clear();
        w.galaxy.gates[0].pos = Vec2::ZERO;
        w.spawn_gate_guardians(0);
        w.physics[0].pos = Vec2::new(4500.0, 0.0);
        w.physics[1].pos = Vec2::new(500.0, 60.0);
        w.physics[2].pos = Vec2::new(500.0, -60.0);
        for i in 1..=2 {
            w.physics[i].vel = Vec2::ZERO;
            w.navs[i] = ShipNav::default();
            w.economies[i].population = 40.0;
            w.economies[i].active_ratio = 1.0;
            for (slot, bp) in [(2, BlueprintId::RailArtillery), (3, BlueprintId::TorpedoLauncher),
                (4, BlueprintId::SingularityGenerator)] {
                let module = w.alloc_item(bp);
                w.economies[i].slots[slot] = FacilitySlot::active(module, FacilityMode::Normal);
            }
            w.economies[i].snap_workers_to_targets();
        }
        w.update_intel();
        w
    }

    #[test]
    fn keyless_ships_kite_the_same_guard_and_dont_autofire_on_each_other_after_a_kill() {
        let mut w = gate_encounter();
        w.entities[1].hp = 40.0;
        let target = w.entities[1].id;
        w.run_ai_decisions();
        for i in 1..=2 {
            assert_eq!(w.combats[i].target_entity(), Some(target));
            let Some(RouteStop::Waypoint { x, y }) = w.navs[i].route.last().copied() else {
                panic!("both pilots should take up a firing position");
            };
            let range = Vec2::new(x, y).dist(w.entities[1].pos);
            assert!((760.0..1220.0).contains(&range));
        }
        assert!(w.blackholes.is_empty() && w.torpedoes.is_empty());
        w.destroy_non_civ_entity(1);
        w.destroy_non_civ_entity(0);
        w.step_ticks(10);
        assert!(w.tracers.is_empty(), "a lost lock must not break the truce");
    }

    #[test]
    fn a_visible_hit_changes_focus_but_an_unseen_shooter_cannot_recruit_help() {
        let mut w = gate_encounter();
        w.metas[2].personality = None;
        w.combats[1].auto_engage = false;
        w.combats[2].target = Some(CombatTarget::Entity { id: w.entities[0].id });
        w.entities[1].hp = 1.0;
        w.step_economy_and_research(SIM_DT);
        for _ in 0..12 {
            w.combats[2].cooldowns.fill(0.0);
            w.step_combat_and_loot(SIM_DT);
            if w.entities[0].hp < w.entities[0].max_hp {
                break;
            }
        }
        assert!(w.entities[0].hp < w.entities[0].max_hp);
        // Move the third observer into the same engagement after the volley.
        w.physics[0].pos = Vec2::new(500.0, 100.0);
        w.metas[0].personality = Some(AiPersonality::Sentinel);
        w.economies[0].slots[2] =
            FacilitySlot::active(w.alloc_item(BlueprintId::RailArtillery), FacilityMode::Normal);
        w.economies[0].snap_workers_to_targets();
        w.update_intel();
        w.run_ai_decisions();
        assert_eq!(w.combats[1].target_entity(), Some(w.entities[0].id));
        assert_eq!(w.combats[0].target_entity(), Some(w.entities[1].id));
        w.time += 9.0;
        w.run_ai_decisions();
        assert_eq!(w.combats[1].target_entity(), Some(w.entities[1].id));
    }

    #[test]
    fn a_partner_that_attacks_us_loses_protection() {
        let mut w = gate_encounter();
        w.metas[2].personality = None;
        w.combats[2].target = Some(CombatTarget::Ship { id: 1 });
        w.combats[1].auto_engage = false;
        w.step_economy_and_research(SIM_DT);
        for _ in 0..12 {
            w.combats[2].cooldowns.fill(0.0);
            w.step_combat_and_loot(SIM_DT);
            if w.hulls[1].hp < w.hulls[1].max_hp {
                break;
            }
        }
        w.run_ai_decisions();
        assert_eq!(w.combats[1].target_ship(), Some(2));
    }

    #[test]
    fn warlord_can_turn_on_a_weak_rival_but_spares_the_gate_operator() {
        let mut w = gate_encounter();
        w.metas[2].personality = None;
        w.combats[2].auto_engage = false;
        w.techs[1].completed_mask |= TechId::WarpGateActivation.bit();
        w.hulls[2].hp = 60.0;
        w.run_ai_decisions();
        assert!(w.combats[1].target_entity().is_some());
        w.entities.clear();
        w.run_ai_decisions();
        assert_eq!(w.combats[1].target_ship(), Some(2));
        assert!(matches!(w.navs[1].route.last(), Some(RouteStop::DockGate { gate_id: 0 })));
        w.physics[2].pos = Vec2::ZERO;
        w.techs[2].completed_mask |= TechId::WarpGateActivation.bit();
        w.galaxy.gates[0].status = GateStatus::Activating { by_ship: 2, progress: 12.0 };
        w.run_ai_decisions();
        assert_eq!(w.combats[1].target, None);
        assert!(!w.combats[1].auto_engage);
        assert!(w.blackholes.is_empty() && w.torpedoes.is_empty());
        w.techs[1].completed_mask = 0;
        w.step_ticks(60 * 25);
        assert!(w.physics[1].extracted && w.physics[2].extracted);
    }

    #[test]
    fn keyless_scout_uses_only_visible_gate_status_and_blinks_before_closure() {
        let mut w = gate_encounter();
        w.entities.clear();
        w.physics[2].pos = Vec2::new(4500.0, 100.0);
        w.physics[1].pos = Vec2::new(1300.0, 0.0);
        w.galaxy.gates[0].status = GateStatus::Active { closes_at_tick: 60 };
        w.economies[1].slots[5] =
            FacilitySlot::active(w.alloc_item(BlueprintId::PhaseTeleporter), FacilityMode::Normal);
        w.economies[1].snap_workers_to_targets();
        w.run_ai_decisions();
        assert_eq!(w.physics[1].pos, Vec2::new(1300.0, 0.0));
        w.physics[1].pos = Vec2::new(1100.0, 0.0);
        w.run_ai_decisions();
        w.step_ticks(1);
        assert!(w.physics[1].extracted);
    }

    #[test]
    fn cipher_interception_uses_visible_occupancy_not_rival_research_or_nearest_ship() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2, wall_close_speed: 0.0, pulsar_count: 0, ..MatchConfig::default()
        });
        w.entities.clear();
        w.galaxy.dust_clouds.clear();
        w.galaxy.wormholes.clear();
        w.galaxy.special_projects.truncate(1);
        let star_id = w.galaxy.spawn_star_ids[1];
        w.galaxy.special_projects[0].host = ProjectHost::Star { star_id };
        let star = w.galaxy.stars[star_id as usize].pos;
        w.physics[0].pos = star + Vec2::new(230.0, 0.0);
        w.physics[1].pos = star + Vec2::new(920.0, 0.0);
        w.physics[2].pos = star + Vec2::new(1050.0, 0.0);
        w.physics[1].vel = Vec2::ZERO;
        w.navs[1] = ShipNav::default();
        w.metas[2].personality = None;
        w.update_intel();
        w.run_ai_decisions();
        assert!(matches!(w.navs[1].route.last(), Some(RouteStop::FollowShip { target_id: 0, .. })));
        assert_eq!(w.combats[1].target_ship(), Some(0));
        w.metas[1].personality = Some(AiPersonality::Archivist);
        w.run_ai_decisions();
        assert!(matches!(w.navs[1].route.last(), Some(RouteStop::OrbitStar { star_id: s, .. }) if *s == star_id));
        assert_eq!(w.combats[1].target_ship(), Some(0));
        w.metas[1].personality = Some(AiPersonality::Nomad);
        w.physics[0].pos = star + Vec2::new(4000.0, 0.0);
        w.physics[2].pos = star + Vec2::new(5000.0, 0.0);
        w.update_intel();
        w.run_ai_decisions();
        assert_eq!(w.combats[1].target, None);
        assert!(!matches!(w.navs[1].route.last(), Some(RouteStop::OrbitStar { star_id: s, .. }) if *s == star_id));
        w.time += 9.0;
        w.run_ai_decisions();
        assert!(matches!(w.navs[1].route.last(), Some(RouteStop::OrbitStar { star_id: s, .. }) if *s == star_id));
    }

    #[test]
    fn ai_dives_into_active_gate_even_when_outside_death_wall() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 10.0,
            ..MatchConfig::default()
        });
        // Put ship 1 (AI) slightly outside the death wall right next to an ACTIVE (already cleared) gate!
        w.entities.clear();
        let gate_pos = w.galaxy.gates[0].pos;
        w.galaxy.gates[0].status = GateStatus::Active {
            closes_at_tick: 5000,
        };
        w.galaxy.walls.min_x = gate_pos.x + 120.0;
        w.galaxy.walls.max_x = gate_pos.x + 3000.0;
        w.galaxy.walls.min_y = -3000.0;
        w.galaxy.walls.max_y = 3000.0;
        w.galaxy.walls.active = true;
        w.physics[1].pos = gate_pos + Vec2::new(-160.0, 0.0);
        w.physics[1].vel = Vec2::ZERO;
        w.hulls[1].hp = 160.0;
        w.economies[1].resources.fuel = 80.0;

        w.step_ticks(300);
        assert!(
            w.physics[1].extracted,
            "AI with ample HP must dive into a nearby active gate to extract even outside the wall"
        );
    }

    #[test]
    fn gate_guardians_spawn_combat_intruders_and_respawn_when_gate_goes_dormant() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            gate_count: 2,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        assert_eq!(w.entities.len(), 4, "2 guardian drones must spawn per gate");
        assert!(w.entities.iter().all(|e| e.kind == crate::npc::NonCivKind::GateGuardian));

        let gate0_pos = w.galaxy.gates[0].pos;
        // Far away: Fog of War hides guardians.
        w.physics[0].pos = gate0_pos + Vec2::new(4000.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].enter_manual();
        assert!(w.build_player_view(0).entities.is_empty());

        // Enter gate 0 patrol region (within gate clearance ring): both guardians are visible and attack.
        w.physics[0].pos = gate0_pos + Vec2::new(80.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        let view_near = w.build_player_view(0);
        let g0_ids: Vec<u32> = view_near
            .entities
            .iter()
            .filter(|e| e.anchor_gate_id == Some(0))
            .map(|e| e.id)
            .collect();
        assert_eq!(g0_ids.len(), 2);

        // Lock target onto the first guardian and engage.
        w.apply_command(0, Command::SetTargetEntity { target_id: Some(g0_ids[0]) });
        assert_eq!(w.build_player_view(0).self_ship.target_entity, Some(g0_ids[0]));
        assert_eq!(w.build_player_view(0).self_ship.target_ship, None);

        let initial_hp = w.hulls[0].hp;
        w.step_ticks(300); // 5 seconds in combat against 2 guardians
        assert!(
            w.hulls[0].hp < initial_hp,
            "guardians must engage and damage civ ships entering the gate region"
        );

        // Destroy both guardians around gate 0 via combat damage.
        w.physics[0].alive = true;
        w.hulls[0].hp = w.hulls[0].max_hp;
        w.economies[0].resources.fuel = w.economies[0].caps.fuel;
        w.apply_command(0, Command::SetTargetEntity { target_id: None });
        for e in &mut w.entities {
            if e.anchor_gate_id() == Some(0) {
                e.hp = 1.0;
            }
        }
        w.step_ticks(420);
        assert_eq!(
            w.entities.iter().filter(|e| e.anchor_gate_id() == Some(0)).count(),
            0,
            "cleared guardians must stay gone while gate is dormant/activating/active"
        );
        assert!(!w.debris.is_empty(), "destroyed guardians should leave salvage debris");

        // Move ship away so auto-engage doesn't immediately shoot freshly respawned guardians,
        // then advance past the gate's closing tick so it transitions Active -> Dormant.
        w.physics[0].pos = gate0_pos + Vec2::new(2500.0, 0.0);
        let closes_at = w.tick + 10;
        w.galaxy.gates[0].status = GateStatus::Active {
            closes_at_tick: closes_at,
        };
        w.step_ticks(12);
        assert_eq!(w.galaxy.gates[0].status, GateStatus::Dormant);
        let respawned: Vec<_> = w
            .entities
            .iter()
            .filter(|e| e.anchor_gate_id() == Some(0) && e.alive)
            .collect();
        assert_eq!(respawned.len(), 2, "2 guardians must respawn when gate goes dormant");
        assert!(respawned.iter().all(|e| (e.hp - e.max_hp).abs() < 1e-6));
    }

    #[test]
    fn endgame_guardians_have_full_arena_vision_and_hunt_together_after_walls_close() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            gate_count: 1,
            pulsar_count: 0,
            wall_close_speed: 10.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.wormholes.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);

        let gate_pos = Vec2::new(-850.0, -850.0);
        w.galaxy.gates[0].pos = gate_pos;
        w.spawn_gate_guardians(0);

        // Put a dense cosmic dust cloud right across the arena center.
        w.galaxy.dust_clouds = vec![crate::world::DustCloud {
            id: 0,
            center: Vec2::ZERO,
            bound_radius: 420.0,
            lobes: vec![crate::world::DustLobe {
                x: 0.0,
                y: 0.0,
                radius: 420.0,
            }],
            seed: 1,
        }];

        // Extract AI ship so only ship 0 remains in the arena.
        w.physics[1].extracted = true;

        // Park ship 0 in the opposite corner of the final arena (~2500 km away, behind dust).
        let corner = Vec2::new(920.0, 920.0);
        w.physics[0].pos = corner;
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].enter_manual();
        w.combats[0].auto_engage = false;
        w.hulls[0].hp = 400.0;
        w.hulls[0].max_hp = 400.0;

        // Before walls finish closing in, guardians remain tethered to their gate and ignore ship 0.
        assert!(!w.galaxy.walls_closed_in());
        w.step_ticks(360);
        assert!(
            w.entities
                .iter()
                .all(|e| e.target_ship.is_none() && e.pos.dist(gate_pos) < 420.0),
            "before walls close, guardians must stay near their gate and ignore distant ships"
        );
        assert!((w.hulls[0].hp - 400.0).abs() < 1e-6);

        // Close the walls to the final arena.
        w.galaxy.walls.step(1000.0, 1000.0, w.galaxy.wall_min_half);
        assert!(w.galaxy.walls_closed_in());

        // On the very first tick after walls close, guardians have full vision across the final
        // remaining area (ignoring distance and dust) and both immediately lock onto ship 0.
        w.step_ticks(1);
        assert_eq!(w.entities.len(), 2);
        assert!(
            w.entities.iter().all(|e| e.target_ship == Some(0)),
            "guardians must have full vision of the remaining area even across corners and dust"
        );

        // Both guardians fly together across the arena past the old gate leash and attack ship 0.
        let mut max_gate_dist = 0.0f64;
        for _ in 0..2400 {
            w.physics[0].pos = corner;
            w.physics[0].vel = Vec2::ZERO;
            w.step_ticks(1);
            for e in &w.entities {
                max_gate_dist = max_gate_dist.max(e.pos.dist(gate_pos));
            }
            if w.hulls[0].hp < 340.0 {
                break;
            }
        }
        assert!(
            max_gate_dist > crate::npc::GUARDIAN_LEASH_RADIUS + 250.0,
            "endgame guardians must hunt far beyond the old gate leash (max dist={max_gate_dist:.1})"
        );
        assert!(
            w.hulls[0].hp < 340.0,
            "hunting endgame guardians must close in and damage ship 0"
        );
        let pair_sep = w.entities[0].pos.dist(w.entities[1].pos);
        assert!(
            pair_sep < 450.0,
            "coordinated guardians must stay together while engaging (sep={pair_sep:.1})"
        );
    }

    #[test]
    fn endgame_guardians_coordinate_focus_fire_and_stay_together_in_patrol_and_combat() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2,
            gate_count: 2,
            pulsar_count: 0,
            wall_close_speed: 10.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.dust_clouds.clear();
        w.galaxy.wormholes.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);

        // Gate 1 sits outside the final closed walls; gate 0 sits inside.
        w.galaxy.gates[0].pos = Vec2::new(-600.0, -600.0);
        w.galaxy.gates[1].pos = Vec2::new(w.galaxy.wall_min_half + 260.0, 0.0);
        w.spawn_gate_guardians(0);
        w.spawn_gate_guardians(1);
        assert_eq!(w.entities.len(), 4);

        // Disable AI steering on ships 1 and 2 so positions are controlled.
        for i in 0..3 {
            w.metas[i].personality = None;
            w.navs[i].route.clear();
            w.navs[i].enter_manual();
            w.combats[i].auto_engage = false;
            w.physics[i].vel = Vec2::ZERO;
            w.hulls[i].hp = 10_000.0;
            w.hulls[i].max_hp = 10_000.0;
        }
        w.physics[2].extracted = true;

        // First park ships 0 and 1 far outside the closed walls so the pack enters patrol mode.
        w.physics[0].pos = Vec2::new(0.0, 4000.0);
        w.physics[1].pos = Vec2::new(0.0, -4000.0);
        w.galaxy.walls.step(1000.0, 1000.0, w.galaxy.wall_min_half);
        assert!(w.galaxy.walls_closed_in());

        // Step 25 seconds: all 4 guardians (including outer gate 1's pair) must enter the closed
        // arena and regroup tightly together around the shared pack patrol anchor.
        w.step_ticks(1500);
        assert!(
            w.entities.iter().all(|e| e.target_ship.is_none()),
            "guardians patrol when no ships are inside the remaining area or wall edge"
        );
        assert!(
            w.entities.iter().all(|e| !w.galaxy.walls.is_outside(e.pos)),
            "all guardians including outer-gate drones must move inside the closed arena"
        );
        let centroid = w
            .entities
            .iter()
            .fold(Vec2::ZERO, |acc, e| acc + e.pos)
            * (1.0 / w.entities.len() as f64);
        let max_patrol_spread = w
            .entities
            .iter()
            .map(|e| e.pos.dist(centroid))
            .fold(0.0f64, f64::max);
        assert!(
            max_patrol_spread < 420.0,
            "patrolling endgame guardians must stay together in formation (max spread={max_patrol_spread:.1})"
        );

        // Now place two ships inside the final arena on opposite sides: all 4 guardians must
        // coordinate on ONE shared focus target rather than splitting up.
        w.physics[0].pos = Vec2::new(-850.0, 850.0);
        w.physics[1].pos = Vec2::new(850.0, -850.0);
        w.step_ticks(1);
        let focus = w.entities[0]
            .target_ship
            .expect("pack must immediately lock onto a ship inside the final arena");
        assert!(
            w.entities.iter().all(|e| e.target_ship == Some(focus)),
            "all guardians must coordinate and focus-fire the same target"
        );

        // Step 25 seconds of coordinated pursuit/engagement: pack converges around the focus target
        // while staying tightly grouped.
        for _ in 0..1500 {
            w.physics[0].pos = Vec2::new(-850.0, 850.0);
            w.physics[1].pos = Vec2::new(850.0, -850.0);
            w.physics[0].vel = Vec2::ZERO;
            w.physics[1].vel = Vec2::ZERO;
            w.step_ticks(1);
        }
        let combat_centroid = w
            .entities
            .iter()
            .fold(Vec2::ZERO, |acc, e| acc + e.pos)
            * (1.0 / w.entities.len() as f64);
        let max_combat_spread = w
            .entities
            .iter()
            .map(|e| e.pos.dist(combat_centroid))
            .fold(0.0f64, f64::max);
        assert!(
            max_combat_spread < 460.0,
            "hunting endgame guardians must stay grouped together in combat (max spread={max_combat_spread:.1})"
        );

        // Once the focused target is eliminated, the entire pack immediately shifts together to
        // the remaining survivor in the arena.
        let other: u16 = if focus == 0 { 1 } else { 0 };
        w.physics[focus as usize].alive = false;
        w.step_ticks(1);
        assert!(
            w.entities.iter().all(|e| e.target_ship == Some(other)),
            "pack must immediately coordinate onto the next survivor after a kill"
        );
    }

    #[test]
    fn endgame_respawned_guardians_immediately_join_full_vision_hunt() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            gate_count: 1,
            pulsar_count: 0,
            wall_close_speed: 10.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.dust_clouds.clear();
        w.galaxy.wormholes.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);
        w.physics[1].extracted = true;

        w.galaxy.gates[0].pos = Vec2::new(-800.0, -800.0);
        w.entities.clear();
        w.physics[0].pos = Vec2::new(850.0, 850.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].enter_manual();
        w.combats[0].auto_engage = false;

        w.galaxy.walls.step(1000.0, 1000.0, w.galaxy.wall_min_half);
        assert!(w.galaxy.walls_closed_in());

        // Close an active gate after walls have already converged: newly respawned guardians must
        // immediately see ship 0 across the entire remaining arena (~2330 km away) and lock on.
        w.galaxy.gates[0].status = GateStatus::Active {
            closes_at_tick: w.tick + 2,
        };
        w.step_ticks(4);
        assert_eq!(w.galaxy.gates[0].status, GateStatus::Dormant);
        assert_eq!(w.entities.len(), 2);
        assert!(
            w.entities.iter().all(|e| e.target_ship == Some(0)),
            "respawned endgame guardians must immediately lock onto ships anywhere in the final arena"
        );
    }

    #[test]
    fn warp_gate_activation_is_special_project_only_and_spawns_half_civ_count() {
        for ai_count in [1usize, 3, 6, 12] {
            let total_civs = 1 + ai_count;
            let w = GameWorld::new(MatchConfig {
                ai_count,
                ..MatchConfig::default()
            });
            let cipher_count = w
                .galaxy
                .special_projects
                .iter()
                .filter(|p| p.kind == crate::SpecialProjectKind::GateCipher)
                .count();
            assert_eq!(
                cipher_count,
                (total_civs / 2).max(1),
                "expected half civ_count GateCipher projects for {total_civs} civs"
            );
        }

        let mut w = GameWorld::new(MatchConfig {
            ai_count: 3,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        // Even with AncientCipher completed, WarpGateActivation cannot be researched directly.
        w.techs[0].completed_mask |= TechId::AncientCipher.bit();
        assert!(!w.techs[0].can_research(TechId::WarpGateActivation));
        w.apply_command(
            0,
            Command::SetResearchProjects {
                projects: vec![TechId::WarpGateActivation],
            },
        );
        assert!(!w.techs[0].active_projects.contains(&TechId::WarpGateActivation));

        // Completing a GateCipher special project grants WarpGateActivation!
        let cipher_idx = w
            .galaxy
            .special_projects
            .iter()
            .position(|p| p.kind == crate::SpecialProjectKind::GateCipher)
            .expect("at least one GateCipher project");
        let sp = w.galaxy.special_projects[cipher_idx].clone();
        let safe_offset = match sp.host {
            ProjectHost::Star { star_id } => w.galaxy.stars[star_id as usize].radius + 55.0,
            ProjectHost::Planet { planet_id } => w.galaxy.planets[planet_id as usize].radius + 45.0,
        };
        let host_pos = w.galaxy.project_host_position(sp.host, w.time);
        // Keep AI ships far from this cipher so they don't intercept or out-race ship 0.
        let away = if host_pos.len_sq() > 1.0 {
            -host_pos.normalized_or_zero() * 5000.0
        } else {
            Vec2::new(5000.0, 5000.0)
        };
        for i in 1..w.physics.len() {
            w.physics[i].pos = away + Vec2::new((i as f64) * 180.0, 0.0);
            w.physics[i].vel = Vec2::ZERO;
            w.navs[i].route.clear();
            w.navs[i].enter_manual();
        }
        w.physics[0].pos = host_pos + Vec2::new(safe_offset, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.navs[0].route.clear();
        w.navs[0].enter_manual();
        w.apply_command(0, Command::StartSpecialProject { project_id: sp.id });
        assert_eq!(w.economies[0].active_special_project, Some(sp.id));

        for _ in 0..6000 {
            w.economies[0].resources.fuel = w.economies[0].caps.fuel;
            w.economies[0].resources.biomass = w.economies[0].caps.biomass;
            let cur_host = w.galaxy.project_host_position(sp.host, w.time);
            w.physics[0].pos = cur_host + Vec2::new(safe_offset, 0.0);
            w.physics[0].vel = Vec2::ZERO;
            w.step_ticks(1);
            if w.galaxy.special_projects[cipher_idx].completed {
                break;
            }
        }
        assert!(w.galaxy.special_projects[cipher_idx].completed);
        assert!(
            w.techs[0].has(TechId::WarpGateActivation),
            "completing GateCipher special project must grant WarpGateActivation"
        );
    }

    #[test]
    fn civs_start_with_only_one_defense_drone_weapon() {
        let w = GameWorld::new(MatchConfig {
            ai_count: 4,
            ..MatchConfig::default()
        });
        for econ in &w.economies {
            let weapons: Vec<FacilityKind> = econ
                .slots
                .iter()
                .filter_map(|s| s.active_blueprint().map(|bp| bp.spec().kind))
                .filter(|k| k.is_weapon())
                .collect();
            assert_eq!(
                weapons,
                vec![FacilityKind::Drones],
                "every civ must start with only one defense drone as equipped weapon"
            );
        }
    }

    #[test]
    fn ai_commits_to_and_finishes_discovered_special_project() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        // Pick a GateCipher special project and place AI ship 1 nearby so it discovers and commits to it.
        let sp_idx = w
            .galaxy
            .special_projects
            .iter()
            .position(|p| p.kind == crate::SpecialProjectKind::GateCipher)
            .expect("GateCipher project exists");
        let sp = w.galaxy.special_projects[sp_idx].clone();
        let host_pos = w.galaxy.project_host_position(sp.host, w.time);
        w.physics[1].pos = host_pos + Vec2::new(620.0, 0.0);
        w.physics[1].vel = Vec2::ZERO;
        w.navs[1].route.clear();
        w.navs[1].enter_manual();
        w.economies[1].resources.fuel = 100.0;
        w.economies[1].resources.biomass = 100.0;
        // Keep ship 0 & 2 far away so they don't interfere.
        w.physics[0].pos = Vec2::new(-5000.0, -5000.0);
        w.physics[2].pos = Vec2::new(5000.0, 5000.0);

        w.step_ticks(60 * 140); // up to 140 game years
        assert!(
            w.galaxy.special_projects[sp_idx].completed,
            "AI must commit to and finish a discovered special project"
        );
        assert!(
            w.techs[1].has(TechId::WarpGateActivation),
            "AI completing GateCipher must unlock WarpGateActivation"
        );
    }

    #[test]
    fn supports_large_structured_galaxy_up_to_max_range() {
        let cfg = MatchConfig {
            map_half_size: crate::world::MAX_MAP_HALF_SIZE,
            star_density: 0.5,
            pulsar_count: 6,
            gate_count: 4,
            ai_count: 16,
            ..MatchConfig::default()
        };
        assert!(cfg.is_valid());
        let w = GameWorld::new(cfg);
        assert_eq!(w.galaxy.map_half_size, crate::world::MAX_MAP_HALF_SIZE);
        assert!(!w.galaxy.dust_clouds.is_empty());
        assert!(!w.galaxy.special_projects.is_empty());
    }

    #[test]
    fn multiplayer_seats_spawn_scattered_across_galaxy() {
        let w = GameWorld::new(MatchConfig {
            ai_count: 12,
            ..MatchConfig::default()
        });
        let p0 = w.physics[0].pos;
        let p1 = w.physics[1].pos;
        assert!(
            p0.dist(p1) > w.galaxy.map_half_size * 1.15,
            "first two multiplayer seats should spawn on opposite sides of the galaxy (got {:.0} km)",
            p0.dist(p1)
        );
        // Any pair among the first 4 multiplayer seats must be broadly separated.
        for a in 0..4 {
            for b in (a + 1)..4 {
                let d = w.physics[a].pos.dist(w.physics[b].pos);
                assert!(
                    d > w.galaxy.map_half_size * 0.72,
                    "seats {a} and {b} spawned too close ({d:.0} km)"
                );
            }
        }
    }

    #[test]
    fn wormholes_generate_in_well_separated_pairs_and_are_public() {
        let w = GameWorld::new(MatchConfig {
            ai_count: 3,
            ..MatchConfig::default()
        });
        let whs = &w.galaxy.wormholes;
        assert!(
            (4..=6).contains(&whs.len()) && whs.len() % 2 == 0,
            "expected 2-3 paired wormholes (4-6 endpoints), got {}",
            whs.len()
        );
        // Even on maximum-size galaxies, wormholes stay capped at 2-3 pairs.
        let large = GameWorld::new(MatchConfig {
            map_half_size: crate::world::MAX_MAP_HALF_SIZE,
            ai_count: 4,
            ..MatchConfig::default()
        });
        assert!(
            (4..=6).contains(&large.galaxy.wormholes.len()) && large.galaxy.wormholes.len() % 2 == 0,
            "large galaxy should also have 2-3 wormhole pairs, got {}",
            large.galaxy.wormholes.len()
        );
        let min_pair = w.galaxy.map_half_size * 0.72 * 0.75;
        let min_other = (w.galaxy.map_half_size * 0.28).clamp(1050.0, 3200.0) * 0.70;
        for (i, wh) in whs.iter().enumerate() {
            assert_eq!(wh.id as usize, i);
            let partner = &whs[wh.partner_id as usize];
            assert_eq!(partner.partner_id, wh.id, "wormhole pairing must be symmetric");
            assert_ne!(wh.id, wh.partner_id);
            let pair_dist = wh.pos.dist(partner.pos);
            assert!(
                pair_dist >= min_pair,
                "wormhole pair {} <-> {} too close: {:.0} km < {:.0} km",
                wh.name,
                partner.name,
                pair_dist,
                min_pair
            );
            for other in whs {
                if other.id != wh.id {
                    assert!(
                        wh.pos.dist(other.pos) >= min_other,
                        "wormholes {} and {} too close: {:.0} km",
                        wh.name,
                        other.name,
                        wh.pos.dist(other.pos)
                    );
                }
            }
            for star in &w.galaxy.stars {
                assert!(
                    wh.pos.dist(star.pos) >= star.radius + 300.0,
                    "wormhole {} too close to star {}",
                    wh.name,
                    star.name
                );
            }
        }
        // Locations must be visible to all civilizations, just like stars.
        for civ_id in 0..w.metas.len() as ShipId {
            let view = w.build_player_view(civ_id);
            assert_eq!(view.wormholes.len(), whs.len());
        }
    }

    #[test]
    fn wormhole_traversal_requires_stabilization_and_preserves_velocity() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.dust_clouds.clear();
        w.metas[1].is_human = true;
        w.metas[1].personality = None;
        w.apply_command(1, Command::ClearRoute);
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);
        w.galaxy.wormholes = vec![
            crate::world::Wormhole {
                id: 0,
                partner_id: 1,
                name: "WH-1A".to_string(),
                pos: Vec2::new(-2500.0, 0.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
            crate::world::Wormhole {
                id: 1,
                partner_id: 0,
                name: "WH-1B".to_string(),
                pos: Vec2::new(2500.0, 1200.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
        ];

        w.techs[0].completed_mask &= !TechId::WormholeStabilization.bit();
        w.apply_command(0, Command::ClearRoute);
        let init_vel = Vec2::new(110.0, 25.0);
        w.physics[0].pos = Vec2::new(-2620.0, -25.0);
        w.physics[0].vel = init_vel;

        // Without stabilization tech, ship flies straight past WH-1A without teleporting.
        w.step_ticks(120);
        assert!(
            w.physics[0].pos.x < -2000.0,
            "ship without WormholeStabilization must not traverse wormhole (pos={:?})",
            w.physics[0].pos
        );

        // Unlock WormholeStabilization and fly into WH-1A with exact velocity.
        w.techs[0].completed_mask |= TechId::WormholeStabilization.bit();
        w.physics[0].pos = Vec2::new(-2610.0, -15.0);
        w.physics[0].vel = init_vel;
        w.physics[0].wormhole_cooldown = 0.0;
        w.step_ticks(90);

        // Ship must emerge near WH-1B (2500, 1200) preserving exact velocity vector!
        assert!(
            w.physics[0].pos.dist(Vec2::new(2500.0, 1200.0)) < 350.0,
            "stabilized ship must emerge near partner wormhole, got {:?}",
            w.physics[0].pos
        );
        assert!(
            (w.physics[0].vel - init_vel).len() < 1e-6,
            "velocity must be preserved across wormhole transit: expected {:?}, got {:?}",
            init_vel,
            w.physics[0].vel
        );
    }

    #[test]
    fn wormhole_vision_requires_deep_scan_with_eighty_percent_distance() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        w.metas[1].is_human = true;
        w.metas[1].personality = None;
        w.apply_command(0, Command::ClearRoute);
        w.apply_command(1, Command::ClearRoute);
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.dust_clouds.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);
        w.galaxy.wormholes = vec![
            crate::world::Wormhole {
                id: 0,
                partner_id: 1,
                name: "WH-1A".to_string(),
                pos: Vec2::new(-3000.0, 0.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
            crate::world::Wormhole {
                id: 1,
                partner_id: 0,
                name: "WH-1B".to_string(),
                pos: Vec2::new(3000.0, 0.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
        ];

        w.physics[0].pos = Vec2::new(-3400.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.physics[1].vel = Vec2::ZERO;

        // Only WormholeStabilization (no DeepScanArray) -> NO vision across wormhole!
        w.techs[0].completed_mask = TechId::WormholeStabilization.bit();
        w.update_intel();
        w.physics[1].pos = Vec2::new(3100.0, 0.0);
        assert!(
            w.build_player_view(0).contacts.is_empty(),
            "WormholeStabilization alone must not grant cross-wormhole vision"
        );

        // DeepScanArray alone (without WormholeStabilization) -> sensor_range = 1250 + 950 = 2200 km.
        // Distance to WH-1A is 400 km -> remaining = 1800 km -> 80% = 1440 km out of WH-1B!
        w.techs[0].completed_mask = TechId::DeepScanArray.bit();
        w.update_intel();
        assert!((w.intels[0].sensor_range - 2200.0).abs() < 1e-6);

        // Inside 1440 km of WH-1B (at 1400 km): MUST be visible!
        w.physics[1].pos = Vec2::new(4400.0, 0.0);
        assert_eq!(
            w.build_player_view(0).contacts.len(),
            1,
            "ship within 80% cross-wormhole range (1400 <= 1440 km) must be visible with DeepScanArray alone"
        );

        // Outside 1440 km of WH-1B (at 1480 km): MUST NOT be visible!
        w.physics[1].pos = Vec2::new(4480.0, 0.0);
        assert!(
            w.build_player_view(0).contacts.is_empty(),
            "ship beyond 80% cross-wormhole range (1480 > 1440 km) must stay hidden"
        );
    }

    #[test]
    fn autopilot_uses_wormhole_shortcut_only_when_stabilized() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.dust_clouds.clear();
        w.metas[1].is_human = true;
        w.metas[1].personality = None;
        w.apply_command(1, Command::ClearRoute);
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);
        w.galaxy.wormholes = vec![
            crate::world::Wormhole {
                id: 0,
                partner_id: 1,
                name: "WH-1A".to_string(),
                pos: Vec2::new(-3000.0, -450.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
            crate::world::Wormhole {
                id: 1,
                partner_id: 0,
                name: "WH-1B".to_string(),
                pos: Vec2::new(2850.0, 0.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
        ];

        // 1. Without stabilization: autopilot flies directly along +X (not toward WH-1A at -Y).
        w.techs[0].completed_mask = 0;
        w.physics[0].pos = Vec2::new(-3000.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.economies[0].resources.fuel = 120.0;
        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::Waypoint { x: 3000.0, y: 0.0 }],
            },
        );
        w.step_ticks(120);
        assert!(
            w.physics[0].pos.x > -2950.0 && w.physics[0].pos.y.abs() < 10.0,
            "without stabilization autopilot should fly directly toward destination, got {:?}",
            w.physics[0].pos
        );

        // 2. With stabilization: autopilot steers into WH-1A, traverses to WH-1B, and reaches (3000, 0) fast!
        w.techs[0].completed_mask = TechId::WormholeStabilization.bit();
        w.physics[0].pos = Vec2::new(-3000.0, 0.0);
        w.physics[0].vel = Vec2::ZERO;
        w.physics[0].wormhole_cooldown = 0.0;
        w.economies[0].resources.fuel = 120.0;
        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::Waypoint { x: 3000.0, y: 0.0 }],
            },
        );
        // At 104 km/s, direct 6000 km would take > 58 seconds (> 3480 ticks); via WH it takes < 15 seconds (900 ticks)!
        w.step_ticks(900);
        assert!(
            w.physics[0].pos.x > 2500.0,
            "stabilized autopilot must traverse wormhole to reach distant destination fast, got {:?}",
            w.physics[0].pos
        );
    }

    #[test]
    fn ai_civs_strategically_use_wormholes_for_wall_escape_and_cross_map_extraction() {
        // 1. Stabilized AI trapped near closing Death Wall escapes through nearby wormhole into safe center.
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2,
            pulsar_count: 0,
            wall_close_speed: 10.0,
            ..MatchConfig::default()
        });
        w.galaxy.stars.clear();
        w.galaxy.planets.clear();
        w.galaxy.special_projects.clear();
        w.galaxy.dust_clouds.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&[], w.galaxy.map_half_size);
        w.galaxy.wormholes = vec![
            crate::world::Wormhole {
                id: 0,
                partner_id: 1,
                name: "WH-1A".to_string(),
                pos: Vec2::new(-3300.0, 0.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
            crate::world::Wormhole {
                id: 1,
                partner_id: 0,
                name: "WH-1B".to_string(),
                pos: Vec2::new(200.0, 0.0),
                radius: crate::world::WORMHOLE_RADIUS,
            },
        ];
        w.galaxy.walls.min_x = -3450.0;
        w.galaxy.walls.max_x = 3450.0;
        w.galaxy.walls.min_y = -3450.0;
        w.galaxy.walls.max_y = 3450.0;
        w.galaxy.walls.active = true;
        w.time = 30.0;

        // Place AI 1 (Nomad) right near the closing left wall with WormholeStabilization unlocked.
        w.metas[1].personality = Some(AiPersonality::Nomad);
        w.techs[1].completed_mask = TechId::WormholeStabilization.bit();
        w.physics[1].pos = Vec2::new(-3380.0, 0.0);
        w.physics[1].vel = Vec2::ZERO;
        w.economies[1].resources.fuel = 100.0;
        w.economies[1].resources.biomass = 80.0;

        w.step_ticks(300);
        assert!(
            w.physics[1].pos.x > -500.0,
            "AI near closing death wall must escape through nearby wormhole into safe interior, got {:?}",
            w.physics[1].pos
        );

        // 2. AI with WormholeStabilization + DeepScanArray spots an open Warp Gate across a wormhole
        //    and takes the wormhole shortcut to extract!
        w.galaxy.walls.active = false;
        w.galaxy.gates[0].pos = Vec2::new(400.0, 0.0);
        w.galaxy.gates[0].status = GateStatus::Active {
            closes_at_tick: w.tick + 3000,
        };
        w.metas[2].personality = Some(AiPersonality::Opportunist);
        w.techs[2].completed_mask =
            TechId::WormholeStabilization.bit() | TechId::DeepScanArray.bit();
        w.physics[2].pos = Vec2::new(-3550.0, 0.0);
        w.physics[2].vel = Vec2::ZERO;
        w.physics[2].wormhole_cooldown = 0.0;
        w.economies[2].resources.fuel = 110.0;
        w.economies[2].resources.biomass = 80.0;
        w.update_intel();

        // Direct flight from -3550 to +400 is 3950 km (~40+ s / 2400+ ticks); via wormhole it's < 500 km (~10 s)!
        w.step_ticks(720);
        assert!(
            w.physics[2].extracted,
            "AI with WormholeStabilization + DeepScanArray must spot & rush an open gate across a wormhole"
        );
    }

    #[test]
    fn star_harvest_efficiency_ramps_inside_threshold_and_hard_resets_outside() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        let star = w.galaxy.stars[0].clone();
        // Isolate star 0 so no other star contributes solar flux.
        for s in &mut w.galaxy.stars {
            if s.id != star.id {
                s.pos = Vec2::new(50_000.0, 50_000.0);
            }
        }
        w.galaxy.star_grid =
            crate::world::StarSpatialGrid::build(&w.galaxy.stars, w.galaxy.map_half_size);

        // 1. In the outer extraction halo (outside tighter ramp threshold): pinned at 0.5x.
        let outer_r = star.harvest_ramp_distance() + 120.0;
        w.navs[0].enter_manual();
        w.physics[0].pos = star.pos + Vec2::new(outer_r, 0.0);
        w.physics[0].vel = Vec2::new(0.0, (star.mu / outer_r).sqrt());
        w.economies[0].star_harvest_ramp.reset();
        w.step_ticks(120);
        assert_eq!(w.economies[0].rates.refueling_star, Some(star.id));
        assert!(!w.economies[0].rates.star_harvest_ramping);
        assert!((w.economies[0].rates.star_harvest_efficiency - HARVEST_EFF_MIN).abs() < 1e-9);

        // 2. Enter locked orbit inside the ramp threshold: exponential growth 0.5x -> 1.0x (5 yr) -> 2.0x (10 yr).
        let inner_r = star.radius + 115.0;
        assert!(inner_r < star.harvest_ramp_distance());
        w.physics[0].pos = star.pos + Vec2::new(inner_r, 0.0);
        w.physics[0].vel = Vec2::new(0.0, (star.mu / inner_r).sqrt());
        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::OrbitStar {
                    star_id: star.id,
                    radius: inner_r,
                    direction: 1,
                }],
            },
        );
        w.step_ticks(1);
        let rate_start = w.economies[0].rates.flows.fuel_in_solar;
        assert!(w.economies[0].rates.star_harvest_ramping);
        assert!(w.economies[0].rates.star_harvest_efficiency < 0.51);

        // Step to 5.0 simulation years (300 ticks total -> ~1.0x).
        w.step_ticks(299);
        assert!(
            (w.economies[0].rates.star_harvest_efficiency - 1.0).abs() < 0.02,
            "expected ~1.0x at 5 yr, got {}",
            w.economies[0].rates.star_harvest_efficiency
        );

        // Step to 10.0+ simulation years (660 ticks total -> capped at 2.0x).
        w.step_ticks(360);
        let rate_peak = w.economies[0].rates.flows.fuel_in_solar;
        assert!((w.economies[0].rates.star_harvest_efficiency - HARVEST_EFF_MAX).abs() < 1e-9);
        assert!(
            (rate_peak / rate_start - 4.0).abs() < 0.1,
            "peak solar harvest ({rate_peak}) should be ~4x entry rate ({rate_start})"
        );

        // 3. Push ship outside the ramp threshold -> immediate hard reset back to 0.5x.
        w.navs[0].enter_manual();
        w.physics[0].pos = star.pos + Vec2::new(outer_r, 0.0);
        w.physics[0].vel = Vec2::new(0.0, (star.mu / outer_r).sqrt());
        w.step_ticks(1);
        assert!(!w.economies[0].rates.star_harvest_ramping);
        assert!((w.economies[0].rates.star_harvest_efficiency - HARVEST_EFF_MIN).abs() < 1e-9);
    }

    #[test]
    fn planet_harvest_efficiency_ramps_inside_threshold_and_hard_resets_outside() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        let hab = w
            .galaxy
            .planets
            .iter()
            .find(|p| p.kind == PlanetKind::Habitable)
            .unwrap()
            .clone();
        let star = w.galaxy.stars[hab.star_id as usize].clone();

        // 1. Place ship in outer extraction halo (beyond ramp threshold, inside extract_distance).
        let outer_d = (hab.harvest_ramp_distance() + hab.extract_distance()) * 0.5;
        assert!(outer_d > hab.harvest_ramp_distance() && outer_d < hab.extract_distance());
        w.navs[0].enter_manual();
        let p_pos = hab.position_at(star.pos, w.time);
        let radial = (p_pos - star.pos).normalized_or_zero();
        w.physics[0].pos = p_pos + radial * outer_d;
        w.physics[0].vel = hab.velocity_at(w.time);
        w.step_ticks(1);
        assert_eq!(w.economies[0].rates.extracting_planet, Some(hab.id));
        assert!(!w.economies[0].rates.planet_harvest_ramping);
        assert!((w.economies[0].rates.planet_harvest_efficiency - HARVEST_EFF_MIN).abs() < 1e-9);

        // 2. Lock tight orbit inside ramp threshold: efficiency ramps 0.5x -> 1.0x -> 2.0x.
        let orbit_r = (hab.radius * 2.1 + 26.0).max(46.0);
        assert!(orbit_r < hab.harvest_ramp_distance());
        let p_pos = hab.position_at(star.pos, w.time);
        let p_vel = hab.velocity_at(w.time);
        let radial = (p_pos - star.pos).normalized_or_zero();
        let tangent = Vec2::new(-radial.y, radial.x);
        w.physics[0].pos = p_pos + radial * orbit_r;
        w.physics[0].vel = p_vel + tangent * (hab.mu / orbit_r).sqrt();
        w.economies[0].resources.fuel = 180.0;
        w.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::OrbitPlanet {
                    planet_id: hab.id,
                    radius: orbit_r,
                    direction: 1,
                }],
            },
        );
        w.step_ticks(1);
        let bio_start = w.economies[0].rates.flows.biomass_in_planet;
        assert!(w.economies[0].rates.planet_harvest_ramping);
        assert!(w.economies[0].rates.planet_harvest_efficiency < 0.51);

        // 5 yr -> ~1.0x
        w.step_ticks(299);
        assert!(
            (w.economies[0].rates.planet_harvest_efficiency - 1.0).abs() < 0.02,
            "expected ~1.0x at 5 yr, got {}",
            w.economies[0].rates.planet_harvest_efficiency
        );

        // 10+ yr -> capped at 2.0x
        w.step_ticks(360);
        let bio_peak = w.economies[0].rates.flows.biomass_in_planet;
        assert!((w.economies[0].rates.planet_harvest_efficiency - HARVEST_EFF_MAX).abs() < 1e-9);
        assert!(
            (bio_peak / bio_start - 4.0).abs() < 0.1,
            "peak biomass harvest ({bio_peak}) should be ~4x entry rate ({bio_start})"
        );

        // 3. Drive ship outside the inner ramp threshold -> immediate hard reset to 0.5x.
        w.navs[0].enter_manual();
        let p_pos = hab.position_at(star.pos, w.time);
        let radial = (p_pos - star.pos).normalized_or_zero();
        w.physics[0].pos = p_pos + radial * outer_d;
        w.physics[0].vel = hab.velocity_at(w.time);
        w.step_ticks(1);
        assert_eq!(w.economies[0].rates.extracting_planet, Some(hab.id));
        assert!(!w.economies[0].rates.planet_harvest_ramping);
        assert!((w.economies[0].rates.planet_harvest_efficiency - HARVEST_EFF_MIN).abs() < 1e-9);
    }

    #[test]
    fn debris_allows_tech_scavenging_and_per_player_reordering() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        // Give ship 2 two distinct technologies that ship 0 and ship 1 lack.
        w.galaxy.dust_clouds.clear();
        w.techs[0].completed_mask = 0;
        w.techs[1].completed_mask = 0;
        w.techs[2].completed_mask = TechId::RailBallistics.bit() | TechId::PhaseFolding.bit();
        w.physics[2].pos = Vec2::new(600.0, 600.0);
        w.physics[2].vel = Vec2::ZERO;
        w.kill_ship(2, DeathReason::HullDestroyed);

        assert_eq!(w.debris.len(), 1);
        let deb_id = w.debris[0].id;
        let rail_id = w.debris[0]
            .items
            .iter()
            .find(|e| e.item == SalvageItemKind::Tech { tech: TechId::RailBallistics })
            .expect("debris must include destroyed ship's tech")
            .salvage_id;
        let phase_id = w.debris[0]
            .items
            .iter()
            .find(|e| e.item == SalvageItemKind::Tech { tech: TechId::PhaseFolding })
            .expect("debris must include destroyed ship's second tech")
            .salvage_id;
        let mod_id = w.debris[0]
            .items
            .iter()
            .find(|e| matches!(e.item, SalvageItemKind::Module { .. }))
            .expect("debris must include module")
            .salvage_id;

        // Player 0 puts PhaseFolding first; Player 1 puts the module first, then RailBallistics.
        w.apply_command(
            0,
            Command::SetDebrisSalvageOrder {
                debris_id: deb_id,
                order: vec![phase_id, rail_id, mod_id],
            },
        );
        w.apply_command(
            1,
            Command::SetDebrisSalvageOrder {
                debris_id: deb_id,
                order: vec![mod_id, rail_id, phase_id],
            },
        );

        // Place both ships in sensor range so we can compare their independent DebrisViews.
        let deb_pos = w.debris[0].pos;
        w.physics[0].pos = deb_pos + Vec2::new(500.0, 0.0);
        w.physics[1].pos = deb_pos + Vec2::new(-500.0, 0.0);
        let v0 = w.build_player_view(0);
        let v1 = w.build_player_view(1);
        assert_eq!(v0.debris[0].items[0].salvage_id, phase_id);
        assert_eq!(v1.debris[0].items[0].salvage_id, mod_id);

        // Move ship 0 onto debris and scavenge its #1 choice (PhaseFolding).
        w.navs[0].enter_manual();
        w.physics[0].pos = deb_pos;
        w.physics[0].vel = Vec2::ZERO;
        w.physics[1].pos = deb_pos + Vec2::new(-900.0, 0.0);
        let needed_ticks = (SalvageItemKind::Tech { tech: TechId::PhaseFolding }
            .salvage_time(&w.debris[0].resources)
            / SIM_DT)
            .ceil() as u32
            + 2;
        for _ in 0..needed_ticks {
            w.physics[0].pos = w.debris[0].pos;
            w.step_combat_and_loot(SIM_DT);
        }
        assert!(
            w.techs[0].has(TechId::PhaseFolding),
            "ship 0 should have scavenged PhaseFolding first"
        );
        assert!(
            !w.techs[0].has(TechId::RailBallistics),
            "ship 0 should not have scavenged RailBallistics yet"
        );
        assert!(w.events[0]
            .iter()
            .any(|e| matches!(e, GameEvent::TechSalvaged { tech: TechId::PhaseFolding, .. })));

        // Already-unlocked techs are hidden from the viewer's DebrisView and skipped during scavenging.
        w.techs[1].completed_mask |= TechId::RailBallistics.bit();
        w.apply_command(
            1,
            Command::SetDebrisSalvageOrder {
                debris_id: deb_id,
                order: vec![rail_id, mod_id],
            },
        );
        w.physics[1].pos = w.debris[0].pos + Vec2::new(-300.0, 0.0);
        let v1_after = w.build_player_view(1);
        assert!(
            !v1_after.debris[0]
                .items
                .iter()
                .any(|e| e.item == SalvageItemKind::Tech { tech: TechId::RailBallistics }),
            "unlocked techs must be hidden from that player's scavenging list"
        );
        let next_for_1 = w.debris[0]
            .next_salvageable_for(1, &w.techs[1], &w.economies[1])
            .unwrap();
        assert_eq!(next_for_1.salvage_id, mod_id);
    }

    #[test]
    fn dismantling_module_refunds_one_third_and_blocks_factory_queue() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        w.galaxy.planets.clear();
        w.galaxy.stars.clear();
        w.galaxy.star_grid = crate::world::StarSpatialGrid::build(&w.galaxy.stars, w.galaxy.map_half_size);
        let bp = BlueprintId::LightArtillery;
        let module = w.alloc_item(bp);
        w.economies[0].inventory.clear();
        w.economies[0].inventory.push(module);
        w.economies[0].resources = ResourcePool::new(50.0, 100.0, 60.0);
        w.economies[0].active_ratio = 0.0;
        w.economies[0].snap_workers_to_targets();

        // Queue dismantle, then queue a build behind it; dismantle must block the build until complete.
        w.apply_command(0, Command::DismantleModule { item_id: module.item_id });
        w.apply_command(0, Command::QueueFactory { blueprint: BlueprintId::ResearchLab });
        assert!(w.economies[0].inventory.is_empty());
        assert_eq!(w.economies[0].factory_queue.len(), 2);
        assert!(matches!(
            w.economies[0].factory_queue[0],
            FactoryJob::Dismantle { module: m } if m.item_id == module.item_id
        ));

        let fuel_before = w.economies[0].resources.fuel;
        let min_before = w.economies[0].resources.mineral;
        let work = bp.spec().dismantle_work();
        let half_ticks = ((work * 0.5) / (BASE_FACTORY_WORK_RATE * SIM_DT)) as u32;
        for _ in 0..half_ticks {
            w.step_economy_and_research(SIM_DT);
        }
        // Still dismantling: queue still has 2 jobs, no refund yet.
        assert_eq!(w.economies[0].factory_queue.len(), 2);
        assert!((w.economies[0].resources.mineral - min_before).abs() < 1e-6);

        // Finish dismantling -> 1/3 build cost refunded and build job becomes active!
        for _ in 0..(half_ticks + 60) {
            w.step_economy_and_research(SIM_DT);
            if w.economies[0].factory_queue.len() == 1 {
                break;
            }
        }
        assert_eq!(w.economies[0].factory_queue.len(), 1);
        assert!(matches!(w.economies[0].factory_queue[0], FactoryJob::Build { .. }));
        let expected = bp.spec().dismantle_yield();
        assert!((w.economies[0].resources.fuel - (fuel_before + expected.fuel)).abs() < 1e-4);
        assert!((w.economies[0].resources.mineral - (min_before + expected.mineral)).abs() < 1e-4);
        assert!(w.events[0]
            .iter()
            .any(|e| matches!(e, GameEvent::ModuleDismantled { blueprint, .. } if *blueprint == bp)));

        // Cancelling a queued dismantle returns the module intact to cargo.
        let m2 = w.alloc_item(BlueprintId::DefenseDrones);
        w.economies[0].inventory.push(m2);
        w.apply_command(0, Command::DismantleModule { item_id: m2.item_id });
        assert_eq!(w.economies[0].factory_queue.len(), 2);
        w.apply_command(0, Command::CancelFactoryQueue { queue_index: 1 });
        assert!(w.economies[0].inventory.iter().any(|m| m.item_id == m2.item_id));
    }

    #[test]
    fn unequipping_module_costs_75_percent_equip_time_and_blocks_slot() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        let slot_bp = match w.economies[0].slots[0] {
            FacilitySlot::Active { module, .. } => module.blueprint,
            _ => panic!("slot 0 should be active"),
        };
        let expected_unequip = slot_bp.spec().equip_time * UNEQUIP_TIME_RATIO;
        let inv_before = w.economies[0].inventory.len();
        let spare = w.economies[0].inventory[0];

        w.apply_command(0, Command::UnequipSlot { slot_index: 0 });
        assert!(matches!(
            w.economies[0].slots[0],
            FacilitySlot::Unequipping { remaining, total, .. }
                if (remaining - expected_unequip).abs() < 1e-9 && (total - expected_unequip).abs() < 1e-9
        ));
        assert_eq!(w.economies[0].inventory.len(), inv_before);

        // Cannot bypass unequip timer by equipping into an unequipping or active slot.
        w.apply_command(0, Command::EquipModule { slot_index: 0, item_id: spare.item_id });
        assert!(matches!(w.economies[0].slots[0], FacilitySlot::Unequipping { .. }));
        w.apply_command(0, Command::EquipModule { slot_index: 1, item_id: spare.item_id });
        assert!(matches!(w.economies[0].slots[1], FacilitySlot::Active { .. }));

        // Halfway through: still unequipping.
        let half_ticks = ((expected_unequip * 0.5) / SIM_DT) as u32;
        for _ in 0..half_ticks {
            w.step_economy_and_research(SIM_DT);
        }
        assert!(matches!(w.economies[0].slots[0], FacilitySlot::Unequipping { .. }));

        // After full unequip duration: slot becomes Empty and module returns to inventory.
        for _ in 0..(half_ticks + 10) {
            w.step_economy_and_research(SIM_DT);
        }
        assert!(w.economies[0].slots[0].is_empty());
        assert_eq!(w.economies[0].inventory.len(), inv_before + 1);
    }

    #[test]
    fn ai_adapts_to_debris_tech_ordering_dismantling_harvest_ramp_and_endgame_pack() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 2,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        let ai_id = 1usize;

        // 1. AI prioritizes WarpGateActivation tech in visible debris and reorders salvage sequence.
        w.galaxy.dust_clouds.clear();
        w.techs[ai_id].completed_mask = 0;
        let mod_item = w.alloc_item(BlueprintId::LightArtillery);
        let deb_id = w.alloc_entity_id();
        w.debris.push(DebrisField {
            id: deb_id,
            original_ship_name: "Fallen Carrier".into(),
            color: "#ff9900".into(),
            pos: w.physics[ai_id].pos + Vec2::new(320.0, 0.0),
            vel: Vec2::ZERO,
            resources: ResourcePool::new(15.0, 0.0, 20.0),
            initial_resources: ResourcePool::new(15.0, 0.0, 20.0),
            items: vec![
                SalvageItem {
                    salvage_id: 10,
                    item: SalvageItemKind::Module { module: mod_item },
                },
                SalvageItem {
                    salvage_id: 11,
                    item: SalvageItemKind::Tech {
                        tech: TechId::WarpGateActivation,
                    },
                },
            ],
            salvage_orders: vec![(ai_id as ShipId, vec![10, 11])],
            active_looter: None,
            active_salvage_id: None,
            salvage_progress: 0.0,
        });
        w.economies[ai_id].resources = ResourcePool::new(120.0, 120.0, 80.0);
        let mut cmds = Vec::new();
        let ctx = AiContext {
            ship_id: ai_id as ShipId,
            personality: AiPersonality::Warlord,
            time: w.time,
            galaxy: &w.galaxy,
            metas: &w.metas,
            physics: &w.physics,
            hulls: &w.hulls,
            economies: &w.economies,
            techs: &w.techs,
            navs: &w.navs,
            combats: &w.combats,
            intels: &w.intels,
            entities: &w.entities,
            debris: &w.debris,
            visible_blackholes: &[],
        };
        decide_ai_commands(&ctx, &mut Rng::new(1), &mut cmds);
        assert!(
            cmds.iter().any(|c| matches!(
                c,
                Command::SetDebrisSalvageOrder { debris_id, order }
                    if *debris_id == deb_id && order.first() == Some(&11)
            )),
            "AI must reorder WarpGateActivation ahead of modules: {cmds:?}"
        );

        // 2. AI dismantles surplus cargo module when all 6 slots are full with equal/better modules.
        w.debris.clear();
        for s in 0..FACILITY_SLOTS {
            let m = w.alloc_item(BlueprintId::RailArtillery);
            w.economies[ai_id].slots[s] = FacilitySlot::active(m, FacilityMode::Normal);
        }
        let junk = w.alloc_item(BlueprintId::ResearchLab);
        w.economies[ai_id].inventory = vec![junk];
        w.economies[ai_id].factory_queue.clear();
        w.economies[ai_id].resources = ResourcePool::new(80.0, 120.0, 40.0);
        cmds.clear();
        let ctx = AiContext {
            ship_id: ai_id as ShipId,
            personality: AiPersonality::Warlord,
            time: w.time,
            galaxy: &w.galaxy,
            metas: &w.metas,
            physics: &w.physics,
            hulls: &w.hulls,
            economies: &w.economies,
            techs: &w.techs,
            navs: &w.navs,
            combats: &w.combats,
            intels: &w.intels,
            entities: &w.entities,
            debris: &w.debris,
            visible_blackholes: &[],
        };
        decide_ai_commands(&ctx, &mut Rng::new(2), &mut cmds);
        assert!(
            cmds.iter()
                .any(|c| matches!(c, Command::DismantleModule { item_id } if *item_id == junk.item_id)),
            "AI should dismantle surplus low-priority module when slots are full: {cmds:?}"
        );

        // 3. AI commits to a ramped star harvest past the old 76 fuel threshold.
        let star = w.galaxy.stars.iter().find(|s| !s.is_pulsar).unwrap().clone();
        w.physics[ai_id].pos = star.pos + Vec2::new(star.radius + 115.0, 0.0);
        w.navs[ai_id].mode = NavMode::Orbiting;
        w.navs[ai_id].route = vec![RouteStop::OrbitStar {
            star_id: star.id,
            radius: star.radius + 115.0,
            direction: 1,
        }];
        w.economies[ai_id].resources = ResourcePool::new(96.0, 140.0, 100.0);
        w.economies[ai_id].rates.refueling_star = Some(star.id);
        w.economies[ai_id].rates.star_harvest_ramping = true;
        w.economies[ai_id].rates.star_harvest_efficiency = 1.85;
        cmds.clear();
        let ctx = AiContext {
            ship_id: ai_id as ShipId,
            personality: AiPersonality::Archivist,
            time: w.time,
            galaxy: &w.galaxy,
            metas: &w.metas,
            physics: &w.physics,
            hulls: &w.hulls,
            economies: &w.economies,
            techs: &w.techs,
            navs: &w.navs,
            combats: &w.combats,
            intels: &w.intels,
            entities: &w.entities,
            debris: &w.debris,
            visible_blackholes: &[],
        };
        decide_ai_commands(&ctx, &mut Rng::new(3), &mut cmds);
        assert!(
            !cmds.iter().any(|c| matches!(c, Command::SetRoute { .. })),
            "AI ramped at 1.85x with 96 fuel should stay to top off instead of resetting ramp: {cmds:?}"
        );
    }
}
