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
  | 'residential'
  | 'research'
  | 'artillery'
  | 'drones'
  | 'mine_launcher'
  | 'storage'
  | 'factory'
  | 'repair';

export type BlueprintId =
  | 'habitat_module'
  | 'bio_arcology'
  | 'research_lab'
  | 'quantum_observatory'
  | 'light_artillery'
  | 'rail_artillery'
  | 'defense_drones'
  | 'swarm_drones'
  | 'mine_launcher'
  | 'cargo_hold'
  | 'deep_vault'
  | 'fabricator'
  | 'heavy_fabricator'
  | 'repair_bay';

export type TechId =
  | 'wideband_sensors'
  | 'deep_scan_array'
  | 'quantum_optics'
  | 'ion_injectors'
  | 'solar_collectors'
  | 'closed_loop_bio'
  | 'core_drills'
  | 'composite_hull'
  | 'rapid_fab'
  | 'rail_ballistics'
  | 'swarm_guidance'
  | 'proximity_mines'
  | 'ancient_cipher'
  | 'warp_gate_activation';

export type TechCategory = 'surveillance' | 'efficiency' | 'blueprints' | 'extraction';

export interface WeaponStats {
  readonly range: number;
  readonly accuracy: number;
  readonly damage: number;
  readonly cooldown: number;
  readonly fuel_per_shot: number;
  readonly artillery_jamming: number;
}

export interface BlueprintSpec {
  readonly id: BlueprintId;
  readonly kind: FacilityKind;
  readonly tier: number;
  readonly equip_time: number;
  readonly build_cost: ResourcePool;
  readonly build_work: number;
  readonly fuel_upkeep: number;
  readonly unlock_tech: TechId | null;
  readonly pop_growth_per_worker: number;
  readonly pop_cap_bonus: number;
  readonly research_per_worker: number;
  readonly factory_work_per_worker: number;
  readonly storage_bonus: ResourcePool;
  readonly weapon: WeaponStats | null;
  readonly hull_repair?: {
    readonly hp_per_worker: number;
    readonly workstations: number;
  };
}

export interface TechSpec {
  readonly id: TechId;
  readonly category: TechCategory;
  readonly cost: number;
  readonly tier: number;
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
  readonly unlocks_blueprint: BlueprintId | null;
}

export interface StaticCatalog {
  readonly map_half_size: number;
  readonly facility_slots: number;
  readonly gate_activate_time: number;
  readonly gate_dock_radius: number;
  readonly gate_extract_radius: number;
  readonly blueprints: readonly BlueprintSpec[];
  readonly techs: readonly TechSpec[];
}

export type StarStyle = 'ember' | 'gold' | 'blue' | 'pulsar';
export type PlanetKind = 'habitable' | 'rocky' | 'ringed';
export type DeathReason = 'hull_destroyed' | 'star_impact' | 'death_wall';
export type ProjectileKind = 'artillery' | 'drone_beam' | 'mine_blast';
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
      readonly state: 'active';
      readonly module: ModuleItem;
      readonly enabled: boolean;
    };

export type RouteStop =
  | { readonly kind: 'waypoint'; readonly x: number; readonly y: number }
  | { readonly kind: 'orbit_star'; readonly star_id: number; readonly radius: number; readonly direction: -1 | 1 }
  | { readonly kind: 'orbit_planet'; readonly planet_id: number; readonly radius: number; readonly direction: -1 | 1 }
  | { readonly kind: 'dock_gate'; readonly gate_id: number }
  | { readonly kind: 'follow_ship'; readonly target_id: number; readonly stand_off: number }
  | { readonly kind: 'loot_debris'; readonly debris_id: number };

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
  | { readonly kind: 'under_attack'; readonly time: number; readonly attacker_name: string; readonly weapon: ProjectileKind }
  | { readonly kind: 'wall_warning'; readonly time: number };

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
  readonly workers_per_slot: number;
  readonly refueling_star: number | null;
  readonly extracting_planet: number | null;
  readonly looting_debris: number | null;
  readonly docking_gate: number | null;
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
  readonly resources: ResourcePool;
  readonly caps: ResourcePool;
  readonly population: number;
  readonly max_population: number;
  readonly active_ratio: number;
  readonly biomass_depleted: boolean;
  readonly slots: readonly FacilitySlot[];
  readonly weapon_cooldowns: readonly number[];
  readonly inventory: readonly ModuleItem[];
  readonly factory_queue: readonly BlueprintId[];
  readonly factory_progress: number;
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

export interface MineView {
  readonly id: number;
  readonly owner: number;
  readonly is_friendly: boolean;
  readonly pos: Vec2;
  readonly armed: boolean;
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

export interface DebrisView {
  readonly id: number;
  readonly original_ship_name: string;
  readonly color: string;
  readonly pos: Vec2;
  readonly resources: ResourcePool;
  readonly module_count: number;
  readonly salvage_progress: number;
}

export interface RoutePreview {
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
  readonly contacts: readonly ContactShipView[];
  readonly mines: readonly MineView[];
  readonly tracers: readonly CombatTracer[];
  readonly debris: readonly DebrisView[];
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
  | { readonly type: 'toggle_slot'; readonly slot_index: number; readonly enabled: boolean }
  | { readonly type: 'queue_factory'; readonly blueprint: BlueprintId }
  | { readonly type: 'cancel_factory_queue'; readonly queue_index: number }
  | { readonly type: 'set_research_projects'; readonly projects: readonly TechId[] }
  | { readonly type: 'set_target_ship'; readonly target_id: number | null }
  | { readonly type: 'set_auto_engage'; readonly enabled: boolean }
  | { readonly type: 'deploy_mine'; readonly dir_x: number; readonly dir_y: number }
  | { readonly type: 'set_paused'; readonly paused: boolean }
  | { readonly type: 'set_game_speed'; readonly speed: number };

/** Selected target on the star chart for contextual inspection & route actions. */
export type ChartSelection =
  | { readonly kind: 'none' }
  | { readonly kind: 'star'; readonly starId: number }
  | { readonly kind: 'planet'; readonly planetId: number }
  | { readonly kind: 'gate'; readonly gateId: number }
  | { readonly kind: 'contact'; readonly shipId: number }
  | { readonly kind: 'debris'; readonly debrisId: number };
