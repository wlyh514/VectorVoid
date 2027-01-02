import { DEFAULT_MATCH_CONFIG } from '../configStorage.ts';
import type {
  BlueprintSpec,
  FacilitySlot,
  PlayerView,
  SpecialProjectSpec,
  StaticCatalog,
  TechSpec,
} from '../protocol.ts';
import type { LobbyRoom, LobbyState } from '../kernel/lobbyClient.ts';

export const PANEL_WORKSPACE = { initialWindow: 'resources', secondaryWindow: 'ship' } as const;
export const DUST_FOCUS = { x: 480, y: -1860 };
export const MAP_ZOOMS = [0.015, 0.0228, 0.02483, 0.0263, 0.028, 0.0294, 0.065, 0.14, 0.22, 0.24, 0.35, 1.2, 2.1] as const;

export const MENU_STATES = [
  'title',
  'paused',
  'online',
  'room-pilot',
  'room-spectator',
  'finished',
  'leave',
] as const;

export const MOCK_REMOTE_SESSION = {
  guestShipId: 1,
};

const MOCK_ROOMS = [
  { id: 'outer-reach', name: 'Outer Reach', players: 2, capacity: 4, started: false },
  { id: 'umbra', name: 'Umbra Run', players: 5, capacity: 6, started: true },
  { id: 'nocturne', name: 'Nocturne', players: 2, capacity: 2, started: false },
] as const;

const MOCK_ROOM: LobbyRoom = {
  id: MOCK_ROOMS[0].id,
  name: MOCK_ROOMS[0].name,
  self: 'host',
  host: 'host',
  capacity: 4,
  started: false,
  config: { ...DEFAULT_MATCH_CONFIG, ai_count: 3 },
  members: [
    { id: 'host', name: 'Vanguard', ready: true, spectator: false, in_game: false },
    { id: 'pilot', name: 'Nightjar', ready: false, spectator: false, in_game: false },
    { id: 'spectator', name: 'Meridian', ready: false, spectator: true, in_game: false },
  ],
};

const MOCK_BROWSE: LobbyState = {
  connection: 'online', rooms: MOCK_ROOMS, room: null, error: null, pending: false,
};

export const LOBBY_STATES = {
  browse: MOCK_BROWSE,
  empty: { ...MOCK_BROWSE, rooms: [] },
  offline: { ...MOCK_BROWSE, connection: 'offline', error: { kind: 'disconnected' } },
  host: { ...MOCK_BROWSE, room: MOCK_ROOM },
  pilot: { ...MOCK_BROWSE, room: { ...MOCK_ROOM, self: 'pilot' } },
  spectator: { ...MOCK_BROWSE, room: { ...MOCK_ROOM, self: 'spectator' } },
  liveRoom: {
    ...MOCK_BROWSE,
    room: {
      ...MOCK_ROOM,
      started: true,
      members: [
        { id: 'host', name: 'Vanguard', ready: true, spectator: false, in_game: false },
        { id: 'pilot', name: 'Nightjar', ready: true, spectator: false, in_game: true },
        { id: 'spectator', name: 'Meridian', ready: false, spectator: true, in_game: true },
      ],
    },
  },
} satisfies Record<string, LobbyState>;

export const MOCK_BLUEPRINTS: readonly BlueprintSpec[] = [
  {
    id: 'research_lab',
    kind: 'research',
    tier: 1,
    equip_time: 5,
    build_cost: { fuel: 6, biomass: 0, mineral: 28 },
    build_work: 22,
    fuel_upkeep: 0.22,
    workstations: 7,
    unlock_tech: null,
    research_per_worker: 0.28,
    weapon: null,
  },
  {
    id: 'quantum_observatory',
    kind: 'research',
    tier: 2,
    equip_time: 8,
    build_cost: { fuel: 14, biomass: 0, mineral: 62 },
    build_work: 42,
    fuel_upkeep: 0.38,
    workstations: 7,
    unlock_tech: 'quantum_optics',
    research_per_worker: 0.52,
    weapon: null,
  },
  {
    id: 'light_artillery',
    kind: 'artillery',
    tier: 1,
    equip_time: 10,
    build_cost: { fuel: 8, biomass: 0, mineral: 34 },
    build_work: 26,
    fuel_upkeep: 0.16,
    workstations: 6,
    unlock_tech: null,
    research_per_worker: 0,
    weapon: {
      range: 980,
      accuracy: 0.62,
      damage: 26,
      cooldown: 5.4,
      fuel_per_shot: 2.2,
      mineral_per_shot: 1.5,
      artillery_jamming: 0,
    },
  },
  {
    id: 'rail_artillery',
    kind: 'artillery',
    tier: 2,
    equip_time: 14,
    build_cost: { fuel: 16, biomass: 0, mineral: 70 },
    build_work: 48,
    fuel_upkeep: 0.28,
    workstations: 6,
    unlock_tech: 'rail_ballistics',
    research_per_worker: 0,
    weapon: {
      range: 1220,
      accuracy: 0.7,
      damage: 44,
      cooldown: 6.2,
      fuel_per_shot: 3.6,
      mineral_per_shot: 2.8,
      artillery_jamming: 0,
    },
  },
  {
    id: 'defense_drones',
    kind: 'drones',
    tier: 1,
    equip_time: 9,
    build_cost: { fuel: 6, biomass: 0, mineral: 32 },
    build_work: 24,
    fuel_upkeep: 0.12,
    workstations: 5,
    unlock_tech: null,
    research_per_worker: 0,
    weapon: {
      range: 390,
      accuracy: 0.88,
      damage: 9,
      cooldown: 1.7,
      fuel_per_shot: 0.35,
      mineral_per_shot: 0,
      artillery_jamming: 0.24,
    },
  },
  {
    id: 'swarm_drones',
    kind: 'drones',
    tier: 2,
    equip_time: 12,
    build_cost: { fuel: 12, biomass: 0, mineral: 64 },
    build_work: 44,
    fuel_upkeep: 0.2,
    workstations: 5,
    unlock_tech: 'swarm_guidance',
    research_per_worker: 0,
    weapon: {
      range: 460,
      accuracy: 0.92,
      damage: 14.5,
      cooldown: 1.45,
      fuel_per_shot: 0.45,
      mineral_per_shot: 0,
      artillery_jamming: 0.36,
    },
  },
  {
    id: 'torpedo_launcher',
    kind: 'torpedo_launcher',
    tier: 1,
    equip_time: 11,
    build_cost: { fuel: 8, biomass: 0, mineral: 40 },
    build_work: 30,
    fuel_upkeep: 0.08,
    workstations: 3,
    unlock_tech: 'proximity_torpedoes',
    research_per_worker: 0,
    weapon: {
      range: 240,
      accuracy: 1,
      damage: 68,
      cooldown: 9,
      fuel_per_shot: 2,
      mineral_per_shot: 0,
      artillery_jamming: 0,
    },
  },
  {
    id: 'repair_bay',
    kind: 'repair',
    tier: 2,
    equip_time: 7,
    build_cost: { fuel: 8, biomass: 0, mineral: 36 },
    build_work: 32,
    fuel_upkeep: 0.12,
    workstations: 5,
    unlock_tech: 'composite_hull',
    research_per_worker: 0,
    weapon: null,
    hull_repair: { hp_per_worker: 0.35, workstations: 5, mineral_per_hp: 0.4 },
  },
  {
    id: 'phase_teleporter',
    kind: 'teleporter',
    tier: 2,
    equip_time: 10,
    build_cost: { fuel: 10, biomass: 0, mineral: 48 },
    build_work: 36,
    fuel_upkeep: 0.14,
    workstations: 3,
    unlock_tech: 'phase_folding',
    research_per_worker: 0,
    weapon: null,
    ability: { range: 1350, fuel_cost: 14, cooldown: 12, duration: 0 },
  },
  {
    id: 'singularity_generator',
    kind: 'blackhole_generator',
    tier: 3,
    equip_time: 14,
    build_cost: { fuel: 16, biomass: 0, mineral: 74 },
    build_work: 52,
    fuel_upkeep: 0.24,
    workstations: 4,
    unlock_tech: 'singularity_forge',
    research_per_worker: 0,
    weapon: null,
    ability: { range: 640, fuel_cost: 28, cooldown: 22, duration: 4 },
  },
];

export const MOCK_TECHS: readonly TechSpec[] = [
  { id: 'wideband_sensors', category: 'surveillance', cost: 28, tier: 3, researchable: true, prereq_a: 'field_theory', prereq_b: null, sensor_bonus: 650, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'deep_scan_array', category: 'surveillance', cost: 56, tier: 4, researchable: true, prereq_a: 'wideband_sensors', prereq_b: null, sensor_bonus: 950, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'quantum_optics', category: 'surveillance', cost: 88, tier: 5, researchable: true, prereq_a: 'deep_scan_array', prereq_b: 'quantum_theory', sensor_bonus: 1100, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0.2, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'quantum_observatory' },
  { id: 'ion_injectors', category: 'efficiency', cost: 34, tier: 2, researchable: true, prereq_a: 'classical_mechanics', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0.22, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'solar_collectors', category: 'efficiency', cost: 42, tier: 3, researchable: true, prereq_a: 'statistical_mechanics', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0.45, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'closed_loop_bio', category: 'efficiency', cost: 46, tier: 3, researchable: true, prereq_a: 'statistical_mechanics', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0.3, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'core_drills', category: 'efficiency', cost: 44, tier: 2, researchable: true, prereq_a: 'classical_mechanics', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0.45, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'composite_hull', category: 'efficiency', cost: 52, tier: 3, researchable: true, prereq_a: 'core_drills', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 80, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'repair_bay' },
  { id: 'rail_ballistics', category: 'blueprints', cost: 68, tier: 3, researchable: true, prereq_a: 'ion_injectors', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'rail_artillery' },
  { id: 'swarm_guidance', category: 'blueprints', cost: 64, tier: 4, researchable: true, prereq_a: 'wideband_sensors', prereq_b: null, sensor_bonus: 200, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'swarm_drones' },
  { id: 'proximity_torpedoes', category: 'blueprints', cost: 48, tier: 3, researchable: true, prereq_a: 'core_drills', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'torpedo_launcher' },
  { id: 'ancient_cipher', category: 'extraction', cost: 76, tier: 1, researchable: true, prereq_a: null, prereq_b: null, sensor_bonus: 250, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0.12, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'warp_gate_activation', category: 'extraction', cost: 0, tier: 2, researchable: false, prereq_a: null, prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: true, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'phase_folding', category: 'blueprints', cost: 64, tier: 4, researchable: true, prereq_a: 'ion_injectors', prereq_b: 'wideband_sensors', sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'phase_teleporter' },
  { id: 'singularity_forge', category: 'blueprints', cost: 96, tier: 5, researchable: true, prereq_a: 'phase_folding', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: 'singularity_generator' },
  { id: 'classical_mechanics', category: 'theoretical_physics', cost: 10, tier: 1, researchable: true, prereq_a: null, prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0.01, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'field_theory', category: 'theoretical_physics', cost: 14, tier: 2, researchable: true, prereq_a: 'classical_mechanics', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0.01, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'statistical_mechanics', category: 'theoretical_physics', cost: 14, tier: 2, researchable: true, prereq_a: 'classical_mechanics', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0.01, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'quantum_theory', category: 'theoretical_physics', cost: 18, tier: 3, researchable: true, prereq_a: 'field_theory', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0.01, unlocks_gate_activation: false, unlocks_wormhole_travel: false, unlocks_blueprint: null },
  { id: 'wormhole_stabilization', category: 'efficiency', cost: 48, tier: 4, researchable: true, prereq_a: 'quantum_theory', prereq_b: null, sensor_bonus: 0, fuel_efficiency_bonus: 0, solar_refuel_bonus: 0, bio_efficiency_bonus: 0, mining_bonus: 0, max_hp_bonus: 0, research_bonus: 0, unlocks_gate_activation: false, unlocks_wormhole_travel: true, unlocks_blueprint: null },
];

export const MOCK_SPECIAL_PROJECTS: readonly SpecialProjectSpec[] = [
  {
    id: 'ancient_data_vault',
    queue: 'research',
    work_required: 34,
    loot: [
      { probability: 0.45, reward: { kind: 'research_progress', amount: 65 } },
      { probability: 0.35, reward: { kind: 'complete_tech', preferred: 'ancient_cipher' } },
      { probability: 0.2, reward: { kind: 'complete_tech', preferred: null } },
    ],
  },
  {
    id: 'precursor_relic',
    queue: 'research',
    work_required: 44,
    loot: [
      { probability: 0.4, reward: { kind: 'complete_tech', preferred: 'phase_folding' } },
      { probability: 0.35, reward: { kind: 'grant_module', blueprint: 'quantum_observatory' } },
      { probability: 0.25, reward: { kind: 'combo_resources_and_research', fuel: 60, biomass: 40, mineral: 80, research: 45 } },
    ],
  },
  {
    id: 'solar_anomaly',
    queue: 'research',
    work_required: 30,
    loot: [
      { probability: 0.5, reward: { kind: 'combo_resources_and_research', fuel: 95, biomass: 0, mineral: 40, research: 40 } },
      { probability: 0.3, reward: { kind: 'complete_tech', preferred: 'solar_collectors' } },
      { probability: 0.2, reward: { kind: 'grant_module', blueprint: 'phase_teleporter' } },
    ],
  },
  {
    id: 'derelict_shipyard',
    queue: 'manufacture',
    work_required: 36,
    loot: [
      { probability: 0.4, reward: { kind: 'grant_module', blueprint: 'rail_artillery' } },
      { probability: 0.35, reward: { kind: 'resources', fuel: 70, biomass: 25, mineral: 130, pop: 0 } },
      { probability: 0.25, reward: { kind: 'complete_tech', preferred: 'composite_hull' } },
    ],
  },
  {
    id: 'bio_sanctuary',
    queue: 'research',
    work_required: 38,
    loot: [
      { probability: 0.45, reward: { kind: 'resources', fuel: 20, biomass: 95, mineral: 20, pop: 18 } },
      { probability: 0.35, reward: { kind: 'complete_tech', preferred: 'closed_loop_bio' } },
      { probability: 0.2, reward: { kind: 'grant_module', blueprint: 'repair_bay' } },
    ],
  },
  {
    id: 'gate_cipher',
    queue: 'research',
    work_required: 68,
    loot: [
      { probability: 1.0, reward: { kind: 'complete_tech', preferred: 'warp_gate_activation' } },
    ],
  },
];

export const MOCK_CATALOG: StaticCatalog = {
  map_half_size: 5600,
  facility_slots: 6,
  gate_activate_time: 24,
  gate_dock_radius: 135,
  gate_extract_radius: 62,
  base_factory_work_rate: 1.8,
  base_pop_growth_rate: 0.28,
  crew_activate_rate: 1.0,
  crew_transfer_rate: 2.0,
  star_harvest_ramp_margin: 190,
  planet_extract_range_factor: 2.6,
  planet_extract_range_bonus: 95,
  planet_harvest_ramp_ratio: 0.72,
  harvest_eff_min: 0.5,
  harvest_eff_max: 2.0,
  unequip_time_ratio: 0.75,
  dismantle_refund_ratio: 1 / 3,
  dismantle_work_ratio: 0.5,
  blueprints: MOCK_BLUEPRINTS,
  techs: MOCK_TECHS,
  special_projects: MOCK_SPECIAL_PROJECTS,
};

function makeSlots(repairBay: boolean, biomassDepleted = false): FacilitySlot[] {
  const z = (v: number) => (biomassDepleted ? 0 : v);
  return [
    { state: 'active', module: { item_id: 1, blueprint: 'research_lab' }, mode: 'normal', workers: z(5.2), target_workers: z(7.0) },
    { state: 'active', module: { item_id: 2, blueprint: 'light_artillery' }, mode: 'prioritized', workers: z(6.0), target_workers: z(6.0) },
    { state: 'active', module: { item_id: 3, blueprint: 'defense_drones' }, mode: 'normal', workers: z(5.0), target_workers: z(5.0) },
    { state: 'active', module: { item_id: 4, blueprint: 'torpedo_launcher' }, mode: 'normal', workers: z(1.4), target_workers: z(3) },
    repairBay
      ? { state: 'active', module: { item_id: 5, blueprint: 'repair_bay' }, mode: 'prioritized', workers: z(4.2), target_workers: z(5.0) }
      : { state: 'equipping', module: { item_id: 6, blueprint: 'phase_teleporter' }, remaining: 4.2, total: 10 },
    { state: 'empty' },
  ];
}

export function createMockPlayerView(overrides?: {
  biomassDepleted?: boolean;
  lowFuel?: boolean;
  criticalHull?: boolean;
  incomingAttack?: boolean;
  torpedoCooldown?: number;
  pulsarBoost?: boolean;
  researchProgressMultiplier?: number;
  phase?: PlayerView['match_state'];
  navMode?: PlayerView['self_ship']['nav_mode'];
  repairBay?: boolean;
  autoEquip?: boolean;
  yearsPerSecond?: number;
}): PlayerView {
  // Mechanics, field and quantum theory plus sensors, injectors, drills and torpedoes.
  const repairBay = overrides?.repairBay ?? false;
  const completedMask = (1 << 0) | (1 << 3) | (1 << 6) | (1 << 10)
    | (1 << 15) | (1 << 16) | (1 << 18) | (repairBay ? 1 << 7 : 0);
  const pulsarBoost = overrides?.pulsarBoost ?? true;
  const researchProgressMultiplier = overrides?.researchProgressMultiplier ?? 1;
  const biomassDepleted = overrides?.biomassDepleted ?? false;
  const lowFuel = overrides?.lowFuel ?? false;
  const criticalHull = overrides?.criticalHull ?? false;
  const yearsPerSecond = overrides?.yearsPerSecond ?? 1.0;
  const navMode = overrides?.navMode ?? 'autopilot';
  const incomingAttack = overrides?.incomingAttack ?? false;

  return {
    tick: 11280,
    time: 188,
    time_years: 188,
    years_per_second: yearsPerSecond,
    map_half_size: 5600,
    match_state: overrides?.phase ?? { phase: 'running' },
    walls: {
      min_x: -4180,
      max_x: 4180,
      min_y: -4180,
      max_y: 4180,
      shrink_speed: 8.5,
      active: true,
    },
    self_ship: {
      id: 0,
      name: 'Vanguard',
      color: '#74e2f2',
      pos: { x: 1840, y: -1120 },
      vel: { x: -46, y: -62 },
      thrust: { x: -0.45, y: -0.62 },
      heading: -2.2,
      engine_power: 0.72,
      gravity: { x: -16, y: 12 },
      drive_penalty: { x: 4, y: 5 },
      net_accel: { x: -31, y: -14 },
      alive: !overrides?.phase || overrides.phase.phase !== 'defeated',
      extracted: overrides?.phase?.phase === 'extracted',
      death_reason: overrides?.phase?.phase === 'defeated' ? overrides.phase.reason : null,
      hp: criticalHull ? 42 : repairBay ? 214 : 154,
      max_hp: repairBay ? 260 : 180,
      taking_wall_damage: criticalHull,
      sensor_range: 1900,
      sensor_range_lv2: 4180,
      resources: {
        fuel: lowFuel ? 14 : 112,
        biomass: biomassDepleted ? 0 : 94,
        mineral: 86,
      },
      caps: { fuel: 200, biomass: 200, mineral: 220 },
      population: 34.4,
      max_population: 60,
      active_ratio: biomassDepleted ? 0 : 0.85,
      biomass_depleted: biomassDepleted,
      slots: makeSlots(repairBay, biomassDepleted),
      weapon_cooldowns: [0, 2.3, 0.4, overrides?.torpedoCooldown ?? 0, 0, 0],
      inventory: [
        { item_id: 21, blueprint: 'research_lab' },
        { item_id: 22, blueprint: 'defense_drones' },
      ],
      auto_equip: overrides?.autoEquip ?? true,
      factory_queue: [
        { kind: 'build', blueprint: 'defense_drones' },
        { kind: 'dismantle', item_id: 99, blueprint: 'light_artillery' },
      ],
      factory_progress: 14.5,
      rates: {
        fuel_net: (lowFuel ? -3.4 : 1.8) - (repairBay ? 0.12 : 0),
        biomass_net: biomassDepleted ? -1.9 : 2.1,
        mineral_net: 3.4 - (repairBay ? 0.59 : 0),
        pop_growth: biomassDepleted ? 0 : 0.28,
        research_rate: (pulsarBoost ? 4.2 : 1.75) * researchProgressMultiplier,
        pulsar_bonus: pulsarBoost ? 1.4 : 0,
        active_population: biomassDepleted ? 0 : repairBay ? 21.8 : 17.6,
        target_active_population: biomassDepleted ? 0 : 29.24,
        workers_per_slot: biomassDepleted ? 0 : repairBay ? 5.1 : 5.4,
        refueling_star: lowFuel ? null : 0,
        extracting_planet: 1,
        looting_debris: null,
        docking_gate: null,
        star_harvest_efficiency: lowFuel ? 0.5 : 1.45,
        star_harvest_ramping: !lowFuel,
        planet_harvest_efficiency: 1.8,
        planet_harvest_ramping: true,
        flows: {
          fuel_in_solar: lowFuel ? 0 : 3.9,
          fuel_in_planet: lowFuel ? 0 : 0.9,
          fuel_in_debris: 0,
          fuel_out_engines: lowFuel ? 2.4 : 1.6,
          fuel_out_facilities: repairBay ? 0.62 : 0.50,
          fuel_out_weapons: 0.4,
          biomass_in_planet: biomassDepleted ? 0 : 3.02,
          biomass_in_debris: 0,
          biomass_out_crew: biomassDepleted ? 0 : 0.92,
          mineral_in_rocky: 2.8,
          mineral_in_ringed: 0.6,
          mineral_in_debris: 0,
          mineral_out_repair: repairBay ? 0.59 : 0,
          mineral_out_weapons: 0.35,
          factory_mineral_rate: 1.45,
          factory_fuel_rate: 0.2,
          factory_biomass_rate: 0,
        },
      },
      completed_tech_mask: completedMask,
      tech_progress: [28, 22, 0, 34, 0, 0, 44, repairBay ? 52 : 0, 0, 0, 48, 52, 0, 0, 0, 10, 14, 0, 18, 0],
      active_projects: ['ancient_cipher'],
      active_special_project: null,
      max_research_projects: 1,
      nav_mode: navMode,
      cruise_speed: 108,
      route: navMode === 'orbiting' ? [{ kind: 'orbit_star', star_id: 0, radius: 240, direction: 1 }] : [
        { kind: 'waypoint', x: 1450, y: -780 },
        { kind: 'orbit_planet', planet_id: 3, radius: 56, direction: 1 },
        { kind: 'dock_gate', gate_id: 0 },
      ],
      orbit_captured: navMode === 'orbiting' || navMode === 'following',
      target_ship: 1,
      target_entity: null,
      auto_engage: true,
      drone_jamming: 0.24,
    },
    stars: [
      { id: 0, name: 'Solis', pos: { x: 2180, y: -1160 }, radius: 84, mu: 1220000, style: 'blue', is_pulsar: false, exposure_radius: 0, seed: 101, surveyed: true },
      { id: 1, name: 'Vela-X Pulsar', pos: { x: 1120, y: -680 }, radius: 68, mu: 1480000, style: 'pulsar', is_pulsar: true, exposure_radius: 1280, seed: 202, surveyed: true },
      { id: 2, name: 'Antares', pos: { x: -2450, y: -1820 }, radius: 92, mu: 1320000, style: 'ember', is_pulsar: false, exposure_radius: 0, seed: 303, surveyed: false },
      { id: 3, name: 'Helios', pos: { x: -1750, y: 2150 }, radius: 86, mu: 1180000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 404, surveyed: false },
      { id: 4, name: 'Chronos Beacon', pos: { x: -1680, y: -420 }, radius: 70, mu: 1450000, style: 'pulsar', is_pulsar: true, exposure_radius: 1280, seed: 505, surveyed: true },
      { id: 5, name: 'Aether Pulsar', pos: { x: 420, y: 2350 }, radius: 66, mu: 1410000, style: 'pulsar', is_pulsar: true, exposure_radius: 1280, seed: 606, surveyed: true },
      { id: 6, name: 'Lyra', pos: { x: 3560, y: -2320 }, radius: 82, mu: 1240000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 707, surveyed: true },
    ],
    planets: [
      { id: 0, star_id: 0, name: 'Solis Vela', kind: 'habitable', pos: { x: 2010, y: -1340 }, radius: 14, orbit_range: 250, seed: 11, currently_visible: true },
      { id: 1, star_id: 0, name: 'Solis Opal', kind: 'rocky', pos: { x: 2490, y: -960 }, radius: 13, orbit_range: 370, seed: 12, currently_visible: true },
      { id: 2, star_id: 0, name: 'Solis Enyo', kind: 'ringed', pos: { x: 2350, y: -640 }, radius: 22, orbit_range: 550, seed: 13, currently_visible: true },
      { id: 3, star_id: 1, name: 'Vela-X Rhea', kind: 'habitable', pos: { x: 1370, y: -860 }, radius: 15, orbit_range: 310, seed: 14, currently_visible: true },
      { id: 4, star_id: 1, name: 'Vela-X Ceres', kind: 'rocky', pos: { x: 860, y: -390 }, radius: 13, orbit_range: 390, seed: 15, currently_visible: false },
      { id: 5, star_id: 6, name: 'Lyra Pallas', kind: 'habitable', pos: { x: 3780, y: -2140 }, radius: 15, orbit_range: 280, seed: 16, currently_visible: false },
      { id: 6, star_id: 6, name: 'Lyra Kora', kind: 'ringed', pos: { x: 3250, y: -2650 }, radius: 21, orbit_range: 450, seed: 17, currently_visible: false },
    ],
    gates: [
      { id: 0, name: 'Gate Alpha', pos: { x: 960, y: -410 }, status: { state: 'activating', by_ship: 3, progress: 11.4 } },
      { id: 1, name: 'Gate Beta', pos: { x: -820, y: -790 }, status: null },
      { id: 2, name: 'Gate Gamma', pos: { x: 740, y: 980 }, status: { state: 'active', closes_at_tick: (184 + 30) * 60 } },
      { id: 3, name: 'Gate Delta', pos: { x: -940, y: 860 }, status: { state: 'dormant' } },
    ],
    wormholes: [
      { id: 0, partner_id: 1, name: 'WH-1A', pos: { x: 1620, y: -1560 }, radius: 56 },
      { id: 1, partner_id: 0, name: 'WH-1B', pos: { x: -2150, y: 1420 }, radius: 56 },
      { id: 2, partner_id: 3, name: 'WH-2A', pos: { x: -1620, y: -1940 }, radius: 56 },
      { id: 3, partner_id: 2, name: 'WH-2B', pos: { x: 2480, y: 1760 }, radius: 56 },
    ],
    contacts: [
      {
        id: 1,
        name: 'Khorne Vector',
        color: '#f47272',
        pos: { x: 1480, y: -920 },
        vel: { x: 52, y: -18 },
        heading: -0.35,
        engine_power: 0.85,
        hp: 128,
        max_hp: 180,
        drone_jamming: 0.24,
        exposed_by_pulsar: true,
      },
      {
        id: 2,
        name: 'Lyra Archive',
        color: '#b794ff',
        pos: { x: 1190, y: -460 },
        vel: { x: -38, y: 44 },
        heading: 2.25,
        engine_power: 0.42,
        hp: 165,
        max_hp: 180,
        drone_jamming: 0.48,
        exposed_by_pulsar: true,
      },
    ],
    entities: [
      {
        id: 501,
        kind: 'gate_guardian',
        name: 'Gate Alpha Guardian I',
        color: '#ff5e6c',
        pos: { x: 1230, y: -410 },
        vel: { x: 0, y: 64 },
        heading: 1.57,
        engine_power: 0.4,
        hp: 340,
        max_hp: 340,
        drone_jamming: 0.28,
        exposed_by_pulsar: true,
        anchor_gate_id: 0,
      },
      {
        id: 502,
        kind: 'gate_guardian',
        name: 'Gate Alpha Guardian II',
        color: '#ff5e6c',
        pos: { x: 690, y: -410 },
        vel: { x: 0, y: -64 },
        heading: -1.57,
        engine_power: 0.4,
        hp: 265,
        max_hp: 340,
        drone_jamming: 0.28,
        exposed_by_pulsar: false,
        anchor_gate_id: 0,
      },
    ],
    torpedoes: [
      { id: 90, owner: 0, is_friendly: true, pos: { x: 1610, y: -1130 }, vel: { x: -162, y: 92 } },
      { id: 91, owner: 1, is_friendly: false, pos: { x: 1940, y: -904 }, vel: { x: -64, y: -198 } },
    ],
    blackholes: [
      {
        id: 150,
        owner: 0,
        is_friendly: true,
        pos: { x: 1540, y: -760 },
        radius: 28,
        remaining: 2.8,
        max_lifetime: 4.0,
      },
    ],
    tracers: [
      { id: 200, kind: 'artillery', attacker: 0, from: { x: 1840, y: -1120 }, to: { x: 1480, y: -920 }, hit: true, ttl: 0.34, max_ttl: 0.45 },
      { id: 201, kind: 'drone_beam', attacker: 1, from: { x: 1480, y: -920 }, to: incomingAttack ? { x: 1840, y: -1120 } : { x: 1710, y: -1050 }, hit: incomingAttack, ttl: 0.18, max_ttl: 0.25 },
    ],
    debris: [
      {
        id: 300,
        original_ship_name: 'Serein Drift',
        color: '#6ee7a8',
        pos: { x: 1610, y: -1290 },
        resources: { fuel: 44, biomass: 52, mineral: 68 },
        module_count: 2,
        salvage_progress: 0.45,
        active_salvage_id: 1,
        items: [
          {
            salvage_id: 1,
            item: { kind: 'tech', tech: 'phase_folding' },
            salvage_time: 5.2,
            amount: 0,
          },
          {
            salvage_id: 2,
            item: { kind: 'module', module: { item_id: 301, blueprint: 'rail_artillery' } },
            salvage_time: 3.2,
            amount: 0,
          },
          {
            salvage_id: 3,
            item: { kind: 'module', module: { item_id: 302, blueprint: 'repair_bay' } },
            salvage_time: 3.2,
            amount: 0,
          },
          {
            salvage_id: 4,
            item: { kind: 'resource', resource: 'fuel' },
            salvage_time: 2.2,
            amount: 44,
          },
          {
            salvage_id: 5,
            item: { kind: 'resource', resource: 'mineral' },
            salvage_time: 3.4,
            amount: 68,
          },
          {
            salvage_id: 6,
            item: { kind: 'resource', resource: 'biomass' },
            salvage_time: 2.6,
            amount: 52,
          },
        ],
      },
    ],
    special_projects: [
      {
        id: 400,
        kind: 'solar_anomaly',
        host: { kind: 'star', star_id: 1 },
        progress: 12,
        work_required: 30,
        active: false,
        can_work: false,
      },
      {
        id: 402,
        kind: 'gate_cipher',
        host: { kind: 'star', star_id: 6 },
        progress: 24,
        work_required: 68,
        active: false,
        can_work: true,
      },
      {
        id: 401,
        kind: 'bio_sanctuary',
        host: { kind: 'planet', planet_id: 0 },
        progress: 16,
        work_required: 32,
        active: false,
        can_work: true,
      },
    ],
    dust_clouds: [
      {
        id: 500,
        center: DUST_FOCUS,
        bound_radius: 1220,
        seed: 701,
        lobes: [
          { x: -180, y: -1620, radius: 340 },
          { x: 160, y: -1780, radius: 460 },
          { x: 540, y: -1980, radius: 410 },
          { x: 920, y: -1860, radius: 330 },
          { x: 1220, y: -2060, radius: 240 },
          { x: 310, y: -2280, radius: 290 },
          { x: 640, y: -2420, radius: 210 },
          { x: 680, y: -1580, radius: 260 },
        ],
      },
      {
        id: 501,
        center: { x: -560, y: 180 },
        bound_radius: 1320,
        seed: 702,
        lobes: [
          { x: -1140, y: -120, radius: 350 },
          { x: -820, y: 120, radius: 480 },
          { x: -420, y: 310, radius: 430 },
          { x: -40, y: 140, radius: 360 },
          { x: 260, y: 340, radius: 250 },
          { x: -540, y: 690, radius: 310 },
          { x: -240, y: 840, radius: 220 },
          { x: -940, y: 520, radius: 270 },
        ],
      },
    ],
    route_preview: {
      samples: navMode === 'orbiting' ? [
        { elapsed: 0, fuel: lowFuel ? 14 : 112, stop: 0, vx: -46, vy: -62 },
        { elapsed: 26.4, fuel: lowFuel ? 0 : 87.4, stop: 0, vx: 62, vy: -46 },
      ] : [
        { elapsed: 0, fuel: lowFuel ? 14 : 112, stop: 0, vx: -46, vy: -62 },
        { elapsed: 3, fuel: lowFuel ? 9 : 106, stop: 0, vx: -58, vy: 50 },
        { elapsed: 5, fuel: lowFuel ? 5 : 101, stop: 0, vx: -82, vy: 70 },
        { elapsed: 9, fuel: lowFuel ? 4 : 100, stop: 1, vx: -82, vy: 70 },
        { elapsed: 12, fuel: lowFuel ? 2 : 96, stop: 1, vx: -108, vy: 0 },
        { elapsed: 14, fuel: lowFuel ? 1 : 95, stop: 2, vx: -108, vy: 0 },
        { elapsed: 17, fuel: lowFuel ? 0 : 92, stop: 2, vx: -75, vy: 76 },
        { elapsed: 24, fuel: lowFuel ? 0 : 92, stop: 2, vx: -75, vy: 76 },
        { elapsed: 26.4, fuel: lowFuel ? 0 : 87.4, stop: lowFuel ? 2 : 3, vx: 0, vy: 0 },
      ],
      points: [1840, -1120, 1740, -1040, 1630, -940, 1520, -840, 1450, -780, 1340, -680, 1180, -540, 960, -410],
      estimated_time: 26.4,
      estimated_fuel_cost: lowFuel ? 32.8 : 24.6,
      fuel_after: lowFuel ? 0 : 87.4,
      runs_out_of_fuel: lowFuel,
      impact_hazard: false,
    },
    events: [
      { kind: 'tech_completed', time: 54, tech: 'wideband_sensors' },
      { kind: 'module_built', time: 92, blueprint: 'torpedo_launcher' },
      { kind: 'ship_destroyed', time: 136, ship_name: 'Serein Drift', reason: 'hull_destroyed' },
      { kind: 'ship_destroyed', time: 140, ship_name: 'Ashen Meridian', reason: 'star_impact' },
      { kind: 'under_attack', time: 172, attacker_name: 'Khorne Vector', weapon: 'artillery' },
      { kind: 'gate_activated', time: 184, gate_name: 'Gate Gamma' },
      ...(incomingAttack ? [{ kind: 'under_attack', time: 187.8, attacker_name: 'Khorne Vector', weapon: 'drone_beam' } as const] : []),
    ],
    civs: [
      { id: 0, name: 'Vanguard', color: '#74e2f2', alive: true, extracted: false, is_self: true },
      { id: 1, name: 'Khorne Vector', color: '#f47272', alive: true, extracted: false, is_self: false },
      { id: 2, name: 'Lyra Archive', color: '#b794ff', alive: true, extracted: false, is_self: false },
      { id: 3, name: 'Bastion Prime', color: '#f7be7c', alive: true, extracted: false, is_self: false },
      { id: 4, name: 'Hephaestus Co.', color: '#f4a261', alive: true, extracted: false, is_self: false },
      { id: 5, name: 'Serein Drift', color: '#6ee7a8', alive: false, extracted: false, is_self: false },
    ],
  };
}

export function createSupplyRun(): PlayerView {
  const view = createMockPlayerView();
  return {
    ...view,
    self_ship: {
      ...view.self_ship,
      route: [{ kind: 'orbit_planet', planet_id: 0, radius: 55, direction: 1 }],
      rates: { ...view.self_ship.rates, extracting_planet: null, biomass_net: -1.4 },
    },
  };
}

export function createGateApproach(crewReady: boolean): PlayerView {
  const view = createMockPlayerView({ biomassDepleted: !crewReady });
  const gateId = 0;
  return {
    ...view,
    gates: view.gates.map((gate) => gate.id === gateId
      ? { ...gate, status: crewReady ? { state: 'activating', by_ship: view.self_ship.id, progress: 16 } : { state: 'dormant' } }
      : gate),
    self_ship: {
      ...view.self_ship,
      pos: { x: 1050, y: -410 },
      completed_tech_mask: view.self_ship.completed_tech_mask | (1 << 12) | (1 << 13),
      active_projects: ['deep_scan_array'],
      route: [{ kind: 'dock_gate', gate_id: gateId }],
      rates: { ...view.self_ship.rates, docking_gate: gateId },
    },
  };
}

/**
 * Archive/final state: match over, anchored to civilization 0 (Vanguard,
 * destroyed) the way a spectator or a finished replay sees the galaxy —
 * Lyra Archive and Bastion Prime extracted, everyone else lost, no live
 * contacts or tracers left on the scope.
 */
export function createFinalStandings(): PlayerView {
  const view = createMockPlayerView({ phase: { phase: 'extracted', winner_id: 2 } });
  return {
    ...view,
    tick: 22440,
    time: 374,
    time_years: 374,
    gates: view.gates.map((gate) => ({ ...gate, status: { state: 'dormant' } })),
    self_ship: {
      ...view.self_ship,
      alive: false,
      extracted: false,
      death_reason: 'hull_destroyed',
      hp: 0,
      thrust: { x: 0, y: 0 },
      engine_power: 0,
    },
    contacts: [],
    tracers: [],
    torpedoes: [],
    civs: view.civs.map((civ) => {
      if (civ.id === 2 || civ.id === 3) return { ...civ, alive: true, extracted: true };
      return { ...civ, alive: false, extracted: false };
    }),
  };
}
