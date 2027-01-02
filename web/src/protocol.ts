export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export type ResourceKind = 'fuel' | 'biomass' | 'mineral';

export interface ResourcePool {
  readonly fuel: number;
  readonly biomass: number;
  readonly mineral: number;
}

export type FacilityKind =
  | 'research'
  | 'artillery'
  | 'drones'
  | 'torpedo_launcher'
  | 'repair'
  | 'teleporter'
  | 'blackhole_generator';

export type FacilityMode = 'off' | 'normal' | 'prioritized';

export type BlueprintId =
  | 'research_lab'
  | 'quantum_observatory'
  | 'light_artillery'
  | 'rail_artillery'
  | 'defense_drones'
  | 'swarm_drones'
  | 'torpedo_launcher'
  | 'repair_bay'
  | 'phase_teleporter'
  | 'singularity_generator';

export type TechId =
  | 'wideband_sensors'
  | 'deep_scan_array'
  | 'quantum_optics'
  | 'ion_injectors'
  | 'solar_collectors'
  | 'closed_loop_bio'
  | 'core_drills'
  | 'composite_hull'
  | 'rail_ballistics'
  | 'swarm_guidance'
  | 'proximity_torpedoes'
  | 'ancient_cipher'
  | 'warp_gate_activation'
  | 'phase_folding'
  | 'singularity_forge'
  | 'classical_mechanics'
  | 'field_theory'
  | 'statistical_mechanics'
  | 'quantum_theory'
  | 'wormhole_stabilization';

export type TechCategory = 'surveillance' | 'efficiency' | 'blueprints' | 'extraction' | 'theoretical_physics';

export interface WeaponStats {
  readonly range: number;
  readonly accuracy: number;
  readonly damage: number;
  readonly cooldown: number;
  readonly fuel_per_shot: number;
  readonly mineral_per_shot: number;
  readonly artillery_jamming: number;
}

export interface AbilityStats {
  readonly range: number;
  readonly fuel_cost: number;
  readonly cooldown: number;
  readonly duration: number;
}

export interface BlueprintSpec {
  readonly id: BlueprintId;
  readonly kind: FacilityKind;
  readonly tier: number;
  readonly equip_time: number;
  readonly build_cost: ResourcePool;
  readonly build_work: number;
  readonly fuel_upkeep: number;
  readonly workstations: number;
  readonly unlock_tech: TechId | null;
  readonly research_per_worker: number;
  readonly weapon: WeaponStats | null;
  readonly hull_repair?: {
    readonly hp_per_worker: number;
    readonly workstations: number;
    readonly mineral_per_hp: number;
  };
  readonly ability?: AbilityStats;
}

export type SpecialProjectQueue = 'research' | 'manufacture';

export type SpecialProjectKind =
  | 'ancient_data_vault'
  | 'precursor_relic'
  | 'solar_anomaly'
  | 'derelict_shipyard'
  | 'bio_sanctuary'
  | 'gate_cipher';

export type NonCivKind = 'gate_guardian';

export type SpecialRewardKind =
  | { readonly kind: 'resources'; readonly fuel: number; readonly biomass: number; readonly mineral: number; readonly pop: number }
  | { readonly kind: 'research_progress'; readonly amount: number }
  | { readonly kind: 'complete_tech'; readonly preferred: TechId | null }
  | { readonly kind: 'grant_module'; readonly blueprint: BlueprintId }
  | { readonly kind: 'combo_resources_and_research'; readonly fuel: number; readonly biomass: number; readonly mineral: number; readonly research: number };

export interface LootTableEntry {
  readonly probability: number;
  readonly reward: SpecialRewardKind;
}

export interface SpecialProjectSpec {
  readonly id: SpecialProjectKind;
  readonly queue: SpecialProjectQueue;
  readonly work_required: number;
  readonly loot: readonly LootTableEntry[];
}

export interface TechSpec {
  readonly id: TechId;
  readonly category: TechCategory;
  readonly cost: number;
  readonly tier: number;
  readonly researchable: boolean;
  readonly prereq_a: TechId | null;
  readonly prereq_b: TechId | null;
  readonly sensor_bonus: number;
  readonly fuel_efficiency_bonus: number;
  readonly solar_refuel_bonus: number;
  readonly bio_efficiency_bonus: number;
  readonly mining_bonus: number;
  readonly max_hp_bonus: number;
  readonly research_bonus: number;
  readonly unlocks_gate_activation: boolean;
  readonly unlocks_wormhole_travel: boolean;
  readonly unlocks_blueprint: BlueprintId | null;
}

export interface StaticCatalog {
  readonly map_half_size: number;
  readonly facility_slots: number;
  readonly gate_activate_time: number;
  readonly gate_dock_radius: number;
  readonly gate_extract_radius: number;
  readonly base_factory_work_rate: number;
  readonly base_pop_growth_rate: number;
  readonly crew_activate_rate: number;
  readonly crew_transfer_rate: number;
  readonly star_harvest_ramp_margin: number;
  readonly planet_extract_range_factor: number;
  readonly planet_extract_range_bonus: number;
  readonly planet_harvest_ramp_ratio: number;
  readonly harvest_eff_min: number;
  readonly harvest_eff_max: number;
  readonly unequip_time_ratio: number;
  readonly dismantle_refund_ratio: number;
  readonly dismantle_work_ratio: number;
  readonly blueprints: readonly BlueprintSpec[];
  readonly techs: readonly TechSpec[];
  readonly special_projects: readonly SpecialProjectSpec[];
}

export type StarStyle = 'ember' | 'gold' | 'blue' | 'pulsar';
export type PlanetKind = 'habitable' | 'rocky' | 'ringed';
export type DeathReason = 'hull_destroyed' | 'star_impact' | 'death_wall';
export type ProjectileKind = 'artillery' | 'drone_beam' | 'torpedo_blast' | 'teleport_blink';
export type NavMode = 'manual' | 'autopilot' | 'orbiting' | 'following';

export interface ModuleItem {
  readonly item_id: number;
  readonly blueprint: BlueprintId;
}

export type FacilitySlot =
  | { readonly state: 'empty' }
  | {
      readonly state: 'equipping';
      readonly module: ModuleItem;
      readonly remaining: number;
      readonly total: number;
    }
  | {
      readonly state: 'unequipping';
      readonly module: ModuleItem;
      readonly remaining: number;
      readonly total: number;
    }
  | {
      readonly state: 'active';
      readonly module: ModuleItem;
      readonly mode: FacilityMode;
      readonly workers: number;
      readonly target_workers: number;
    };

export type FactoryJobView =
  | { readonly kind: 'build'; readonly blueprint: BlueprintId }
  | { readonly kind: 'dismantle'; readonly item_id: number; readonly blueprint: BlueprintId };

/** Coordinates are flybys. Star and planet stops capture only at the end of a route. */
export type RouteStop =
  | { readonly kind: 'waypoint'; readonly x: number; readonly y: number }
  | { readonly kind: 'orbit_star'; readonly star_id: number; readonly radius: number; readonly direction: -1 | 1 }
  | { readonly kind: 'orbit_planet'; readonly planet_id: number; readonly radius: number; readonly direction: -1 | 1 }
  | { readonly kind: 'dock_gate'; readonly gate_id: number }
  | { readonly kind: 'follow_ship'; readonly target_id: number; readonly stand_off: number }
  | { readonly kind: 'loot_debris'; readonly debris_id: number }
  | { readonly kind: 'enter_wormhole'; readonly wormhole_id: number };

export type GateStatus =
  | { readonly state: 'dormant' }
  | { readonly state: 'activating'; readonly by_ship: number; readonly progress: number }
  | { readonly state: 'active'; readonly closes_at_tick: number };

export type MatchState =
  | { readonly phase: 'running' }
  | { readonly phase: 'paused' }
  | { readonly phase: 'extracted'; readonly winner_id: number }
  | { readonly phase: 'defeated'; readonly reason: DeathReason };

export type GameEvent =
  | { readonly kind: 'tech_completed'; readonly time: number; readonly tech: TechId }
  | { readonly kind: 'module_built'; readonly time: number; readonly blueprint: BlueprintId }
  | { readonly kind: 'biomass_depleted'; readonly time: number }
  | { readonly kind: 'gate_activated'; readonly time: number; readonly gate_name: string }
  | { readonly kind: 'ship_destroyed'; readonly time: number; readonly ship_name: string; readonly reason: DeathReason }
  | { readonly kind: 'ship_extracted'; readonly time: number; readonly ship_name: string }
  | { readonly kind: 'loot_salvaged'; readonly time: number; readonly blueprint: BlueprintId }
  | { readonly kind: 'tech_salvaged'; readonly time: number; readonly tech: TechId }
  | { readonly kind: 'module_dismantled'; readonly time: number; readonly blueprint: BlueprintId }
  | { readonly kind: 'under_attack'; readonly time: number; readonly attacker_name: string; readonly weapon: ProjectileKind }
  | { readonly kind: 'wall_warning'; readonly time: number }
  | { readonly kind: 'special_project_completed'; readonly time: number; readonly project_kind: SpecialProjectKind; readonly reward: SpecialRewardKind };

export interface DeathWalls {
  readonly min_x: number;
  readonly max_x: number;
  readonly min_y: number;
  readonly max_y: number;
  readonly shrink_speed: number;
  readonly active: boolean;
}

export interface StarView {
  readonly id: number;
  readonly name: string;
  readonly pos: Vec2;
  readonly radius: number;
  readonly mu: number;
  readonly style: StarStyle;
  readonly is_pulsar: boolean;
  readonly exposure_radius: number;
  readonly seed: number;
  readonly surveyed: boolean;
}

export interface PlanetView {
  readonly id: number;
  readonly star_id: number;
  readonly name: string;
  readonly kind: PlanetKind;
  readonly pos: Vec2;
  readonly radius: number;
  readonly orbit_range: number;
  readonly seed: number;
  readonly currently_visible: boolean;
}

export interface WarpGateView {
  readonly id: number;
  readonly name: string;
  readonly pos: Vec2;
  readonly status: GateStatus | null;
}

export interface WormholeView {
  readonly id: number;
  readonly partner_id: number;
  readonly name: string;
  readonly pos: Vec2;
  readonly radius: number;
}

export interface ResourceFlows {
  readonly fuel_in_solar: number;
  readonly fuel_in_planet: number;
  readonly fuel_in_debris: number;
  readonly fuel_out_engines: number;
  readonly fuel_out_facilities: number;
  readonly fuel_out_weapons: number;
  readonly biomass_in_planet: number;
  readonly biomass_in_debris: number;
  readonly biomass_out_crew: number;
  readonly mineral_in_rocky: number;
  readonly mineral_in_ringed: number;
  readonly mineral_in_debris: number;
  readonly mineral_out_repair: number;
  readonly mineral_out_weapons: number;
  readonly factory_mineral_rate: number;
  readonly factory_fuel_rate: number;
  readonly factory_biomass_rate: number;
}

export interface EconomyRates {
  readonly fuel_net: number;
  readonly biomass_net: number;
  readonly mineral_net: number;
  readonly pop_growth: number;
  readonly research_rate: number;
  readonly pulsar_bonus: number;
  readonly active_population: number;
  readonly target_active_population: number;
  readonly workers_per_slot: number;
  readonly refueling_star: number | null;
  readonly extracting_planet: number | null;
  readonly looting_debris: number | null;
  readonly docking_gate: number | null;
  readonly star_harvest_efficiency: number;
  readonly star_harvest_ramping: boolean;
  readonly planet_harvest_efficiency: number;
  readonly planet_harvest_ramping: boolean;
  readonly flows: ResourceFlows;
}

export interface OwnShipView {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly pos: Vec2;
  readonly vel: Vec2;
  readonly thrust: Vec2;
  readonly heading: number;
  readonly engine_power: number;
  readonly gravity: Vec2;
  readonly drive_penalty: Vec2;
  readonly net_accel: Vec2;
  readonly alive: boolean;
  readonly extracted: boolean;
  readonly death_reason: DeathReason | null;
  readonly hp: number;
  readonly max_hp: number;
  readonly taking_wall_damage: boolean;
  readonly sensor_range: number;
  readonly sensor_range_lv2: number;
  readonly resources: ResourcePool;
  readonly caps: ResourcePool;
  readonly population: number;
  readonly max_population: number;
  readonly active_ratio: number;
  readonly biomass_depleted: boolean;
  readonly slots: readonly FacilitySlot[];
  readonly weapon_cooldowns: readonly number[];
  readonly inventory: readonly ModuleItem[];
  readonly auto_equip: boolean;
  readonly factory_queue: readonly FactoryJobView[];
  readonly factory_progress: number;
  readonly active_special_project: number | null;
  readonly rates: EconomyRates;
  readonly completed_tech_mask: number;
  readonly tech_progress: readonly number[];
  readonly active_projects: readonly TechId[];
  readonly max_research_projects: number;
  readonly nav_mode: NavMode;
  readonly cruise_speed: number;
  readonly route: readonly RouteStop[];
  readonly orbit_captured: boolean;
  readonly target_ship: number | null;
  readonly target_entity: number | null;
  readonly auto_engage: boolean;
  readonly drone_jamming: number;
}

export interface ContactShipView {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly pos: Vec2;
  readonly vel: Vec2;
  readonly heading: number;
  readonly engine_power: number;
  readonly hp: number;
  readonly max_hp: number;
  readonly drone_jamming: number;
  readonly exposed_by_pulsar: boolean;
}

export interface NonCivEntityView {
  readonly id: number;
  readonly kind: NonCivKind;
  readonly name: string;
  readonly color: string;
  readonly pos: Vec2;
  readonly vel: Vec2;
  readonly heading: number;
  readonly engine_power: number;
  readonly hp: number;
  readonly max_hp: number;
  readonly drone_jamming: number;
  readonly exposed_by_pulsar: boolean;
  readonly anchor_gate_id: number | null;
}

export interface TorpedoView {
  readonly id: number;
  readonly owner: number;
  readonly is_friendly: boolean;
  readonly pos: Vec2;
  readonly vel: Vec2;
}

export interface CombatTracer {
  readonly id: number;
  readonly kind: ProjectileKind;
  readonly attacker: number;
  readonly from: Vec2;
  readonly to: Vec2;
  readonly hit: boolean;
  readonly ttl: number;
  readonly max_ttl: number;
}

export type SalvageItemKind =
  | { readonly kind: 'resource'; readonly resource: ResourceKind }
  | { readonly kind: 'module'; readonly module: ModuleItem }
  | { readonly kind: 'tech'; readonly tech: TechId };

export interface SalvageItemView {
  readonly salvage_id: number;
  readonly item: SalvageItemKind;
  readonly salvage_time: number;
  readonly amount: number;
}

export interface DebrisView {
  readonly id: number;
  readonly original_ship_name: string;
  readonly color: string;
  readonly pos: Vec2;
  readonly resources: ResourcePool;
  readonly module_count: number;
  readonly salvage_progress: number;
  readonly active_salvage_id: number | null;
  readonly items: readonly SalvageItemView[];
}

export interface MiniBlackholeView {
  readonly id: number;
  readonly owner: number;
  readonly is_friendly: boolean;
  readonly pos: Vec2;
  readonly radius: number;
  readonly remaining: number;
  readonly max_lifetime: number;
}

export type ProjectHost =
  | { readonly kind: 'star'; readonly star_id: number }
  | { readonly kind: 'planet'; readonly planet_id: number };

export interface SpecialProjectView {
  readonly id: number;
  readonly kind: SpecialProjectKind;
  readonly host: ProjectHost;
  readonly progress: number;
  readonly work_required: number;
  readonly active: boolean;
  readonly can_work: boolean;
}

export interface DustLobe {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface DustCloud {
  readonly id: number;
  readonly center: Vec2;
  readonly bound_radius: number;
  readonly lobes: readonly DustLobe[];
  readonly seed: number;
}

export interface RouteSample {
  readonly elapsed: number;
  readonly fuel: number;
  readonly stop: number;
  readonly vx: number;
  readonly vy: number;
}

export interface RoutePreview {
  readonly samples: readonly RouteSample[];
  readonly points: readonly number[];
  readonly estimated_time: number;
  readonly estimated_fuel_cost: number;
  readonly fuel_after: number;
  readonly runs_out_of_fuel: boolean;
  readonly impact_hazard: boolean;
}

export interface CivSummary {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly alive: boolean;
  readonly extracted: boolean;
  readonly is_self: boolean;
}

export interface PlayerView {
  readonly tick: number;
  readonly time: number;
  readonly time_years: number;
  readonly years_per_second: number;
  readonly map_half_size: number;
  readonly match_state: MatchState;
  readonly walls: DeathWalls;
  readonly self_ship: OwnShipView;
  readonly stars: readonly StarView[];
  readonly planets: readonly PlanetView[];
  readonly gates: readonly WarpGateView[];
  readonly wormholes: readonly WormholeView[];
  readonly contacts: readonly ContactShipView[];
  readonly entities: readonly NonCivEntityView[];
  readonly torpedoes: readonly TorpedoView[];
  readonly blackholes: readonly MiniBlackholeView[];
  readonly tracers: readonly CombatTracer[];
  readonly debris: readonly DebrisView[];
  readonly special_projects: readonly SpecialProjectView[];
  readonly dust_clouds: readonly DustCloud[];
  readonly route_preview: RoutePreview;
  readonly events: readonly GameEvent[];
  readonly civs: readonly CivSummary[];
}

export interface FogStampView {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface TracePointView {
  readonly x: number;
  readonly y: number;
  readonly time: number;
}

export interface TraceSegmentView {
  readonly points: readonly TracePointView[];
}

export interface CivTraceView {
  readonly id: number;
  readonly is_self: boolean;
  readonly segments: readonly TraceSegmentView[];
  readonly last_observed_tick: number;
  readonly last_observed_time: number;
}

export interface ViewHistory {
  readonly tick: number;
  readonly fog_stamps: readonly FogStampView[];
  readonly traces: readonly CivTraceView[];
}

export interface MatchConfig {
  readonly seed: number;
  readonly player_name: string;
  readonly player_color: string;
  readonly ai_count: number;
  readonly map_half_size: number;
  readonly star_density: number;
  readonly planet_rarity: number;
  readonly pulsar_count: number;
  readonly gate_count: number;
  readonly wall_close_speed: number;
  readonly years_per_second: number;
  readonly research_progress_multiplier: number;
}

export type Command =
  | { readonly type: 'set_manual_thrust'; readonly x: number; readonly y: number }
  | { readonly type: 'cut_thrust' }
  | { readonly type: 'set_cruise_speed'; readonly speed: number }
  | { readonly type: 'set_route'; readonly stops: readonly RouteStop[] }
  | { readonly type: 'push_route_stop'; readonly stop: RouteStop }
  | { readonly type: 'clear_route' }
  | { readonly type: 'set_active_pop_ratio'; readonly ratio: number }
  | { readonly type: 'equip_module'; readonly slot_index: number; readonly item_id: number }
  | { readonly type: 'unequip_slot'; readonly slot_index: number }
  | { readonly type: 'set_slot_mode'; readonly slot_index: number; readonly mode: FacilityMode }
  | { readonly type: 'set_auto_equip'; readonly enabled: boolean }
  | { readonly type: 'queue_factory'; readonly blueprint: BlueprintId }
  | { readonly type: 'dismantle_module'; readonly item_id: number }
  | { readonly type: 'cancel_factory_queue'; readonly queue_index: number }
  | { readonly type: 'set_debris_salvage_order'; readonly debris_id: number; readonly order: readonly number[] }
  | { readonly type: 'set_research_projects'; readonly projects: readonly TechId[] }
  | { readonly type: 'set_target_ship'; readonly target_id: number | null }
  | { readonly type: 'set_target_entity'; readonly target_id: number | null }
  | { readonly type: 'set_auto_engage'; readonly enabled: boolean }
  | { readonly type: 'launch_torpedo'; readonly vx: number; readonly vy: number }
  | { readonly type: 'teleport'; readonly x: number; readonly y: number }
  | { readonly type: 'spawn_blackhole'; readonly x: number; readonly y: number }
  | { readonly type: 'start_special_project'; readonly project_id: number }
  | { readonly type: 'cancel_special_project' }
  | { readonly type: 'set_paused'; readonly paused: boolean }
  | { readonly type: 'set_game_speed'; readonly speed: number };

/** Selected target on the star chart for contextual inspection & route actions. */
export type ChartSelection =
  | { readonly kind: 'none' }
  | { readonly kind: 'star'; readonly starId: number }
  | { readonly kind: 'planet'; readonly planetId: number }
  | { readonly kind: 'gate'; readonly gateId: number }
  | { readonly kind: 'contact'; readonly shipId: number }
  | { readonly kind: 'entity'; readonly entityId: number }
  | { readonly kind: 'debris'; readonly debrisId: number }
  | { readonly kind: 'wormhole'; readonly wormholeId: number };
