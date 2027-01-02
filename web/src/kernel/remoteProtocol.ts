import type { MessageInitShape } from '@bufbuild/protobuf';
import type * as Domain from '../protocol.ts';
import type { InspectTarget } from './types.ts';
import * as Wire from './wire_pb.ts';

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing or unsupported ${field}`);
  return value;
}

function enumCodec<D extends string, W extends number>(values: Record<D, W>) {
  const names = new Map<W, D>();
  for (const name in values) names.set(values[name], name);
  const decode = (value: W): D => required(names.get(value), 'enum value');
  return {
    decode,
    optional: (value: W | undefined): D | null => value === undefined ? null : decode(value),
    encode: (name: D): W => values[name],
  };
}

const facilityMode = enumCodec<Domain.FacilityMode, Wire.FacilityMode>({
  off: Wire.FacilityMode.OFF,
  normal: Wire.FacilityMode.NORMAL,
  prioritized: Wire.FacilityMode.PRIORITIZED,
});
const blueprint = enumCodec<Domain.BlueprintId, Wire.BlueprintId>({
  research_lab: Wire.BlueprintId.RESEARCH_LAB,
  quantum_observatory: Wire.BlueprintId.QUANTUM_OBSERVATORY,
  light_artillery: Wire.BlueprintId.LIGHT_ARTILLERY,
  rail_artillery: Wire.BlueprintId.RAIL_ARTILLERY,
  defense_drones: Wire.BlueprintId.DEFENSE_DRONES,
  swarm_drones: Wire.BlueprintId.SWARM_DRONES,
  torpedo_launcher: Wire.BlueprintId.TORPEDO_LAUNCHER,
  repair_bay: Wire.BlueprintId.REPAIR_BAY,
  phase_teleporter: Wire.BlueprintId.PHASE_TELEPORTER,
  singularity_generator: Wire.BlueprintId.SINGULARITY_GENERATOR,
});
const tech = enumCodec<Domain.TechId, Wire.TechId>({
  wideband_sensors: Wire.TechId.WIDEBAND_SENSORS,
  deep_scan_array: Wire.TechId.DEEP_SCAN_ARRAY,
  quantum_optics: Wire.TechId.QUANTUM_OPTICS,
  ion_injectors: Wire.TechId.ION_INJECTORS,
  solar_collectors: Wire.TechId.SOLAR_COLLECTORS,
  closed_loop_bio: Wire.TechId.CLOSED_LOOP_BIO,
  core_drills: Wire.TechId.CORE_DRILLS,
  composite_hull: Wire.TechId.COMPOSITE_HULL,
  rail_ballistics: Wire.TechId.RAIL_BALLISTICS,
  swarm_guidance: Wire.TechId.SWARM_GUIDANCE,
  proximity_torpedoes: Wire.TechId.PROXIMITY_TORPEDOES,
  ancient_cipher: Wire.TechId.ANCIENT_CIPHER,
  warp_gate_activation: Wire.TechId.WARP_GATE_ACTIVATION,
  phase_folding: Wire.TechId.PHASE_FOLDING,
  singularity_forge: Wire.TechId.SINGULARITY_FORGE,
  classical_mechanics: Wire.TechId.CLASSICAL_MECHANICS,
  field_theory: Wire.TechId.FIELD_THEORY,
  statistical_mechanics: Wire.TechId.STATISTICAL_MECHANICS,
  quantum_theory: Wire.TechId.QUANTUM_THEORY,
  wormhole_stabilization: Wire.TechId.WORMHOLE_STABILIZATION,
});
const facilityKind = enumCodec<Domain.FacilityKind, Wire.FacilityKind>({
  research: Wire.FacilityKind.RESEARCH,
  artillery: Wire.FacilityKind.ARTILLERY,
  drones: Wire.FacilityKind.DRONES,
  torpedo_launcher: Wire.FacilityKind.TORPEDO_LAUNCHER,
  repair: Wire.FacilityKind.REPAIR,
  teleporter: Wire.FacilityKind.TELEPORTER,
  blackhole_generator: Wire.FacilityKind.BLACKHOLE_GENERATOR,
});
const specialProjectQueue = enumCodec<Domain.SpecialProjectQueue, Wire.SpecialProjectQueue>({
  research: Wire.SpecialProjectQueue.RESEARCH,
  manufacture: Wire.SpecialProjectQueue.MANUFACTURE,
});
const specialProjectKind = enumCodec<Domain.SpecialProjectKind, Wire.SpecialProjectKind>({
  ancient_data_vault: Wire.SpecialProjectKind.ANCIENT_DATA_VAULT,
  precursor_relic: Wire.SpecialProjectKind.PRECURSOR_RELIC,
  solar_anomaly: Wire.SpecialProjectKind.SOLAR_ANOMALY,
  derelict_shipyard: Wire.SpecialProjectKind.DERELICT_SHIPYARD,
  bio_sanctuary: Wire.SpecialProjectKind.BIO_SANCTUARY,
  gate_cipher: Wire.SpecialProjectKind.GATE_CIPHER,
});
const nonCivKind = enumCodec<Domain.NonCivKind, Wire.NonCivKind>({
  gate_guardian: Wire.NonCivKind.GATE_GUARDIAN,
});
const techCategory = enumCodec<Domain.TechCategory, Wire.TechCategory>({
  surveillance: Wire.TechCategory.SURVEILLANCE,
  efficiency: Wire.TechCategory.EFFICIENCY,
  blueprints: Wire.TechCategory.BLUEPRINTS,
  extraction: Wire.TechCategory.EXTRACTION,
  theoretical_physics: Wire.TechCategory.THEORETICAL_PHYSICS,
});
const starStyle = enumCodec<Domain.StarStyle, Wire.StarStyle>({
  ember: Wire.StarStyle.EMBER,
  gold: Wire.StarStyle.GOLD,
  blue: Wire.StarStyle.BLUE,
  pulsar: Wire.StarStyle.PULSAR,
});
const planetKind = enumCodec<Domain.PlanetKind, Wire.PlanetKind>({
  habitable: Wire.PlanetKind.HABITABLE,
  rocky: Wire.PlanetKind.ROCKY,
  ringed: Wire.PlanetKind.RINGED,
});
const deathReason = enumCodec<Domain.DeathReason, Wire.DeathReason>({
  hull_destroyed: Wire.DeathReason.HULL_DESTROYED,
  star_impact: Wire.DeathReason.STAR_IMPACT,
  death_wall: Wire.DeathReason.DEATH_WALL,
});
const projectileKind = enumCodec<Domain.ProjectileKind, Wire.ProjectileKind>({
  artillery: Wire.ProjectileKind.ARTILLERY,
  drone_beam: Wire.ProjectileKind.DRONE_BEAM,
  torpedo_blast: Wire.ProjectileKind.TORPEDO_BLAST,
  teleport_blink: Wire.ProjectileKind.TELEPORT_BLINK,
});
const navMode = enumCodec<Domain.NavMode, Wire.NavMode>({
  manual: Wire.NavMode.MANUAL,
  autopilot: Wire.NavMode.AUTOPILOT,
  orbiting: Wire.NavMode.ORBITING,
  following: Wire.NavMode.FOLLOWING,
});
const resourceKind = enumCodec<Domain.ResourceKind, Wire.ResourceKind>({
  fuel: Wire.ResourceKind.FUEL,
  biomass: Wire.ResourceKind.BIOMASS,
  mineral: Wire.ResourceKind.MINERAL,
});

function fromVec({ x, y }: Wire.Vec2): Domain.Vec2 {
  return { x, y };
}

function fromResources({ fuel, biomass, mineral }: Wire.ResourcePool): Domain.ResourcePool {
  return { fuel, biomass, mineral };
}

function fromWeapon(w: Wire.WeaponStats): Domain.WeaponStats {
  return {
    range: w.range, accuracy: w.accuracy, damage: w.damage, cooldown: w.cooldown,
    fuel_per_shot: w.fuelPerShot, mineral_per_shot: w.mineralPerShot, artillery_jamming: w.artilleryJamming,
  };
}

function fromBlueprint(b: Wire.BlueprintSpec): Domain.BlueprintSpec {
  return {
    id: blueprint.decode(b.id), kind: facilityKind.decode(b.kind), tier: b.tier,
    equip_time: b.equipTime, build_cost: fromResources(required(b.buildCost, 'build cost')),
    build_work: b.buildWork, fuel_upkeep: b.fuelUpkeep, workstations: b.workstations,
    unlock_tech: tech.optional(b.unlockTech), research_per_worker: b.researchPerWorker,
    weapon: b.weapon ? fromWeapon(b.weapon) : null,
    ...(b.hullRepair ? {
      hull_repair: {
        hp_per_worker: b.hullRepair.hpPerWorker,
        workstations: b.hullRepair.workstations,
        mineral_per_hp: b.hullRepair.mineralPerHp,
      },
    } : {}),
    ...(b.ability ? {
      ability: {
        range: b.ability.range,
        fuel_cost: b.ability.fuelCost,
        cooldown: b.ability.cooldown,
        duration: b.ability.duration,
      },
    } : {}),
  };
}

function fromSpecialReward({ kind }: Wire.SpecialRewardKind): Domain.SpecialRewardKind {
  switch (kind.case) {
    case 'resources':
      return {
        kind: 'resources',
        fuel: kind.value.fuel,
        biomass: kind.value.biomass,
        mineral: kind.value.mineral,
        pop: kind.value.pop,
      };
    case 'researchProgress':
      return { kind: 'research_progress', amount: kind.value.amount };
    case 'completeTech':
      return { kind: 'complete_tech', preferred: tech.optional(kind.value.preferred) };
    case 'grantModule':
      return { kind: 'grant_module', blueprint: blueprint.decode(kind.value.blueprint) };
    case 'comboResourcesAndResearch':
      return {
        kind: 'combo_resources_and_research',
        fuel: kind.value.fuel,
        biomass: kind.value.biomass,
        mineral: kind.value.mineral,
        research: kind.value.research,
      };
    default:
      throw new Error('Missing or unsupported special reward kind');
  }
}

function fromSpecialProjectSpec(s: Wire.SpecialProjectSpec): Domain.SpecialProjectSpec {
  return {
    id: specialProjectKind.decode(s.id),
    queue: specialProjectQueue.decode(s.queue),
    work_required: s.workRequired,
    loot: s.loot.map((entry) => ({
      probability: entry.probability,
      reward: fromSpecialReward(required(entry.reward, 'loot reward')),
    })),
  };
}

function fromTech(t: Wire.TechSpec): Domain.TechSpec {
  return {
    id: tech.decode(t.id), category: techCategory.decode(t.category), cost: t.cost, tier: t.tier,
    researchable: t.researchable,
    prereq_a: tech.optional(t.prereqA), prereq_b: tech.optional(t.prereqB), sensor_bonus: t.sensorBonus,
    fuel_efficiency_bonus: t.fuelEfficiencyBonus, solar_refuel_bonus: t.solarRefuelBonus,
    bio_efficiency_bonus: t.bioEfficiencyBonus, mining_bonus: t.miningBonus, max_hp_bonus: t.maxHpBonus,
    research_bonus: t.researchBonus, unlocks_gate_activation: t.unlocksGateActivation,
    unlocks_wormhole_travel: t.unlocksWormholeTravel,
    unlocks_blueprint: blueprint.optional(t.unlocksBlueprint),
  };
}

export function fromCatalog(c: Wire.StaticCatalog): Domain.StaticCatalog {
  return {
    map_half_size: c.mapHalfSize, facility_slots: c.facilitySlots, gate_activate_time: c.gateActivateTime,
    gate_dock_radius: c.gateDockRadius, gate_extract_radius: c.gateExtractRadius,
    base_factory_work_rate: c.baseFactoryWorkRate, base_pop_growth_rate: c.basePopGrowthRate,
    crew_activate_rate: c.crewActivateRate, crew_transfer_rate: c.crewTransferRate,
    star_harvest_ramp_margin: c.starHarvestRampMargin,
    planet_extract_range_factor: c.planetExtractRangeFactor,
    planet_extract_range_bonus: c.planetExtractRangeBonus,
    planet_harvest_ramp_ratio: c.planetHarvestRampRatio,
    harvest_eff_min: c.harvestEffMin,
    harvest_eff_max: c.harvestEffMax,
    unequip_time_ratio: c.unequipTimeRatio,
    dismantle_refund_ratio: c.dismantleRefundRatio,
    dismantle_work_ratio: c.dismantleWorkRatio,
    blueprints: c.blueprints.map(fromBlueprint), techs: c.techs.map(fromTech),
    special_projects: c.specialProjects.map(fromSpecialProjectSpec),
  };
}

function fromModule(m: Wire.ModuleItem): Domain.ModuleItem {
  return { item_id: m.itemId, blueprint: blueprint.decode(m.blueprint) };
}

function fromFactoryJob({ kind }: Wire.FactoryJob): Domain.FactoryJobView {
  switch (kind.case) {
    case 'build':
      return { kind: 'build', blueprint: blueprint.decode(kind.value.blueprint) };
    case 'dismantle':
      return {
        kind: 'dismantle',
        item_id: kind.value.itemId,
        blueprint: blueprint.decode(kind.value.blueprint),
      };
    default:
      throw new Error('Missing or unsupported factory job kind');
  }
}

function fromSlot({ state }: Wire.FacilitySlot): Domain.FacilitySlot {
  switch (state.case) {
    case 'empty': return { state: 'empty' };
    case 'equipping': {
      const { module, remaining, total } = state.value;
      return { state: 'equipping', module: fromModule(required(module, 'equipping module')), remaining, total };
    }
    case 'unequipping': {
      const { module, remaining, total } = state.value;
      return { state: 'unequipping', module: fromModule(required(module, 'unequipping module')), remaining, total };
    }
    case 'active':
      return {
        state: 'active',
        module: fromModule(required(state.value.module, 'active module')),
        mode: facilityMode.decode(state.value.mode),
        workers: state.value.workers,
        target_workers: state.value.targetWorkers,
      };
    default: throw new Error('Missing or unsupported facility slot state');
  }
}

function orbitDirection(value: number): -1 | 1 {
  if (value === -1 || value === 1) return value;
  throw new Error('Invalid orbit direction');
}

function fromRouteStop({ kind }: Wire.RouteStop): Domain.RouteStop {
  switch (kind.case) {
    case 'waypoint': return { kind: 'waypoint', ...fromVec(kind.value) };
    case 'orbitStar':
      return { kind: 'orbit_star', star_id: kind.value.starId, radius: kind.value.radius, direction: orbitDirection(kind.value.direction) };
    case 'orbitPlanet':
      return { kind: 'orbit_planet', planet_id: kind.value.planetId, radius: kind.value.radius, direction: orbitDirection(kind.value.direction) };
    case 'dockGate': return { kind: 'dock_gate', gate_id: kind.value.gateId };
    case 'followShip': return { kind: 'follow_ship', target_id: kind.value.targetId, stand_off: kind.value.standOff };
    case 'lootDebris': return { kind: 'loot_debris', debris_id: kind.value.debrisId };
    case 'enterWormhole': return { kind: 'enter_wormhole', wormhole_id: kind.value.wormholeId };
    default: throw new Error('Missing or unsupported route stop kind');
  }
}

function fromGateStatus({ state }: Wire.GateStatus): Domain.GateStatus {
  switch (state.case) {
    case 'dormant': return { state: 'dormant' };
    case 'activating': return { state: 'activating', by_ship: state.value.byShip, progress: state.value.progress };
    case 'active': return { state: 'active', closes_at_tick: Number(state.value.closesAtTick) };
    default: throw new Error('Missing or unsupported gate state');
  }
}

function fromMatchState({ phase }: Wire.MatchState): Domain.MatchState {
  switch (phase.case) {
    case 'running': return { phase: 'running' };
    case 'paused': return { phase: 'paused' };
    case 'extracted': return { phase: 'extracted', winner_id: phase.value.winnerId };
    case 'defeated': return { phase: 'defeated', reason: deathReason.decode(phase.value.reason) };
    default: throw new Error('Missing or unsupported match phase');
  }
}

function fromGameEvent({ kind, time }: Wire.GameEvent): Domain.GameEvent {
  switch (kind.case) {
    case 'techCompleted': return { kind: 'tech_completed', time, tech: tech.decode(kind.value.tech) };
    case 'moduleBuilt': return { kind: 'module_built', time, blueprint: blueprint.decode(kind.value.blueprint) };
    case 'biomassDepleted': return { kind: 'biomass_depleted', time };
    case 'gateActivated': return { kind: 'gate_activated', time, gate_name: kind.value.gateName };
    case 'shipDestroyed': return { kind: 'ship_destroyed', time, ship_name: kind.value.shipName, reason: deathReason.decode(kind.value.reason) };
    case 'shipExtracted': return { kind: 'ship_extracted', time, ship_name: kind.value.shipName };
    case 'lootSalvaged': return { kind: 'loot_salvaged', time, blueprint: blueprint.decode(kind.value.blueprint) };
    case 'techSalvaged': return { kind: 'tech_salvaged', time, tech: tech.decode(kind.value.tech) };
    case 'moduleDismantled': return { kind: 'module_dismantled', time, blueprint: blueprint.decode(kind.value.blueprint) };
    case 'underAttack': return { kind: 'under_attack', time, attacker_name: kind.value.attackerName, weapon: projectileKind.decode(kind.value.weapon) };
    case 'wallWarning': return { kind: 'wall_warning', time };
    case 'specialProjectCompleted':
      return {
        kind: 'special_project_completed',
        time,
        project_kind: specialProjectKind.decode(kind.value.projectKind),
        reward: fromSpecialReward(required(kind.value.reward, 'special project reward')),
      };
    default: throw new Error('Missing or unsupported game event kind');
  }
}

function fromWalls(w: Wire.DeathWalls): Domain.DeathWalls {
  return { min_x: w.minX, max_x: w.maxX, min_y: w.minY, max_y: w.maxY, shrink_speed: w.shrinkSpeed, active: w.active };
}

function fromFlows(f: Wire.ResourceFlows): Domain.ResourceFlows {
  return {
    fuel_in_solar: f.fuelInSolar, fuel_in_planet: f.fuelInPlanet, fuel_in_debris: f.fuelInDebris,
    fuel_out_engines: f.fuelOutEngines, fuel_out_facilities: f.fuelOutFacilities, fuel_out_weapons: f.fuelOutWeapons,
    biomass_in_planet: f.biomassInPlanet, biomass_in_debris: f.biomassInDebris, biomass_out_crew: f.biomassOutCrew,
    mineral_in_rocky: f.mineralInRocky, mineral_in_ringed: f.mineralInRinged, mineral_in_debris: f.mineralInDebris,
    mineral_out_repair: f.mineralOutRepair, mineral_out_weapons: f.mineralOutWeapons,
    factory_mineral_rate: f.factoryMineralRate, factory_fuel_rate: f.factoryFuelRate, factory_biomass_rate: f.factoryBiomassRate,
  };
}

function fromRates(r: Wire.EconomyRates): Domain.EconomyRates {
  return {
    fuel_net: r.fuelNet, biomass_net: r.biomassNet, mineral_net: r.mineralNet, pop_growth: r.popGrowth,
    research_rate: r.researchRate, pulsar_bonus: r.pulsarBonus, active_population: r.activePopulation,
    target_active_population: r.targetActivePopulation,
    workers_per_slot: r.workersPerSlot, refueling_star: r.refuelingStar ?? null,
    extracting_planet: r.extractingPlanet ?? null, looting_debris: r.lootingDebris ?? null,
    docking_gate: r.dockingGate ?? null,
    star_harvest_efficiency: r.starHarvestEfficiency,
    star_harvest_ramping: r.starHarvestRamping,
    planet_harvest_efficiency: r.planetHarvestEfficiency,
    planet_harvest_ramping: r.planetHarvestRamping,
    flows: fromFlows(required(r.flows, 'resource flows')),
  };
}

function fromOwnShip(s: Wire.OwnShipView): Domain.OwnShipView {
  return {
    id: s.id, name: s.name, color: s.color, pos: fromVec(required(s.pos, 'ship position')),
    vel: fromVec(required(s.vel, 'ship velocity')), thrust: fromVec(required(s.thrust, 'ship thrust')),
    heading: s.heading, engine_power: s.enginePower, gravity: fromVec(required(s.gravity, 'ship gravity')),
    drive_penalty: fromVec(required(s.drivePenalty, 'ship drive penalty')),
    net_accel: fromVec(required(s.netAccel, 'ship net acceleration')),
    alive: s.alive, extracted: s.extracted, death_reason: deathReason.optional(s.deathReason), hp: s.hp, max_hp: s.maxHp,
    taking_wall_damage: s.takingWallDamage, sensor_range: s.sensorRange, sensor_range_lv2: s.sensorRangeLv2,
    resources: fromResources(required(s.resources, 'ship resources')), caps: fromResources(required(s.caps, 'ship resource caps')),
    population: s.population, max_population: s.maxPopulation, active_ratio: s.activeRatio, biomass_depleted: s.biomassDepleted,
    slots: s.slots.map(fromSlot), weapon_cooldowns: s.weaponCooldowns, inventory: s.inventory.map(fromModule),
    auto_equip: s.autoEquip,
    factory_queue: s.factoryQueue.map(fromFactoryJob), factory_progress: s.factoryProgress,
    active_special_project: s.activeSpecialProject ?? null,
    rates: fromRates(required(s.rates, 'ship economy rates')), completed_tech_mask: s.completedTechMask,
    tech_progress: s.techProgress, active_projects: s.activeProjects.map(tech.decode),
    max_research_projects: s.maxResearchProjects, nav_mode: navMode.decode(s.navMode), cruise_speed: s.cruiseSpeed,
    route: s.route.map(fromRouteStop), orbit_captured: s.orbitCaptured, target_ship: s.targetShip ?? null,
    target_entity: s.targetEntity ?? null,
    auto_engage: s.autoEngage, drone_jamming: s.droneJamming,
  };
}

function applyOwnShip(s: Domain.OwnShipView, p: Wire.OwnShipPatch): Domain.OwnShipView {
  return {
    id: p.id ?? s.id, name: p.name ?? s.name, color: p.color ?? s.color,
    pos: p.pos ? fromVec(p.pos) : s.pos, vel: p.vel ? fromVec(p.vel) : s.vel,
    thrust: p.thrust ? fromVec(p.thrust) : s.thrust,
    heading: p.heading ?? s.heading, engine_power: p.enginePower ?? s.engine_power,
    gravity: p.gravity ? fromVec(p.gravity) : s.gravity,
    drive_penalty: p.drivePenalty ? fromVec(p.drivePenalty) : s.drive_penalty,
    net_accel: p.netAccel ? fromVec(p.netAccel) : s.net_accel,
    alive: p.alive ?? s.alive, extracted: p.extracted ?? s.extracted,
    death_reason: p.deathReason ? deathReason.optional(p.deathReason.value) : s.death_reason,
    hp: p.hp ?? s.hp, max_hp: p.maxHp ?? s.max_hp,
    taking_wall_damage: p.takingWallDamage ?? s.taking_wall_damage, sensor_range: p.sensorRange ?? s.sensor_range,
    sensor_range_lv2: p.sensorRangeLv2 ?? s.sensor_range_lv2,
    resources: p.resources ? fromResources(p.resources) : s.resources,
    caps: p.caps ? fromResources(p.caps) : s.caps,
    population: p.population ?? s.population, max_population: p.maxPopulation ?? s.max_population,
    active_ratio: p.activeRatio ?? s.active_ratio, biomass_depleted: p.biomassDepleted ?? s.biomass_depleted,
    slots: p.slots ? p.slots.items.map(fromSlot) : s.slots,
    weapon_cooldowns: p.weaponCooldowns?.items ?? s.weapon_cooldowns,
    inventory: p.inventory ? p.inventory.items.map(fromModule) : s.inventory,
    auto_equip: p.autoEquip ?? s.auto_equip,
    factory_queue: p.factoryQueue ? p.factoryQueue.items.map(fromFactoryJob) : s.factory_queue,
    factory_progress: p.factoryProgress ?? s.factory_progress,
    active_special_project: p.activeSpecialProject ? p.activeSpecialProject.value ?? null : s.active_special_project,
    rates: p.rates ? fromRates(p.rates) : s.rates,
    completed_tech_mask: p.completedTechMask ?? s.completed_tech_mask,
    tech_progress: p.techProgress?.items ?? s.tech_progress,
    active_projects: p.activeProjects ? p.activeProjects.items.map(tech.decode) : s.active_projects,
    max_research_projects: p.maxResearchProjects ?? s.max_research_projects,
    nav_mode: p.navMode === undefined ? s.nav_mode : navMode.decode(p.navMode),
    cruise_speed: p.cruiseSpeed ?? s.cruise_speed,
    route: p.route ? p.route.items.map(fromRouteStop) : s.route, orbit_captured: p.orbitCaptured ?? s.orbit_captured,
    target_ship: p.targetShip ? p.targetShip.value ?? null : s.target_ship,
    target_entity: p.targetEntity ? p.targetEntity.value ?? null : s.target_entity,
    auto_engage: p.autoEngage ?? s.auto_engage, drone_jamming: p.droneJamming ?? s.drone_jamming,
  };
}

function fromStar(s: Wire.StarView): Domain.StarView {
  return {
    id: s.id, name: s.name, pos: fromVec(required(s.pos, 'star position')), radius: s.radius, mu: s.mu,
    style: starStyle.decode(s.style), is_pulsar: s.isPulsar, exposure_radius: s.exposureRadius,
    seed: s.seed, surveyed: s.surveyed,
  };
}

function fromPlanet(p: Wire.PlanetView): Domain.PlanetView {
  return {
    id: p.id, star_id: p.starId, name: p.name, kind: planetKind.decode(p.kind),
    pos: fromVec(required(p.pos, 'planet position')), radius: p.radius, orbit_range: p.orbitRange,
    seed: p.seed, currently_visible: p.currentlyVisible,
  };
}

function applyPlanet(p: Domain.PlanetView, u: Wire.PlanetUpdate): Domain.PlanetView {
  return {
    id: p.id, star_id: u.starId ?? p.star_id, name: u.name ?? p.name,
    kind: u.kind === undefined ? p.kind : planetKind.decode(u.kind),
    pos: u.pos ? fromVec(u.pos) : p.pos, radius: u.radius ?? p.radius, orbit_range: u.orbitRange ?? p.orbit_range,
    seed: u.seed ?? p.seed, currently_visible: u.currentlyVisible ?? p.currently_visible,
  };
}

function fromGate(g: Wire.WarpGateView): Domain.WarpGateView {
  return { id: g.id, name: g.name, pos: fromVec(required(g.pos, 'gate position')), status: g.status ? fromGateStatus(g.status) : null };
}

function fromWormhole(w: Wire.WormholeView): Domain.WormholeView {
  return {
    id: w.id,
    partner_id: w.partnerId,
    name: w.name,
    pos: fromVec(required(w.pos, 'wormhole position')),
    radius: w.radius,
  };
}

function fromContact(c: Wire.ContactShipView): Domain.ContactShipView {
  return {
    id: c.id, name: c.name, color: c.color,
    pos: fromVec(required(c.pos, 'contact position')), vel: fromVec(required(c.vel, 'contact velocity')),
    heading: c.heading, engine_power: c.enginePower, hp: c.hp, max_hp: c.maxHp,
    drone_jamming: c.droneJamming, exposed_by_pulsar: c.exposedByPulsar,
  };
}

function applyContact(c: Domain.ContactShipView, u: Wire.ContactUpdate): Domain.ContactShipView {
  return {
    id: c.id, name: u.name ?? c.name, color: u.color ?? c.color,
    pos: u.pos ? fromVec(u.pos) : c.pos, vel: u.vel ? fromVec(u.vel) : c.vel,
    heading: u.heading ?? c.heading, engine_power: u.enginePower ?? c.engine_power,
    hp: u.hp ?? c.hp, max_hp: u.maxHp ?? c.max_hp,
    drone_jamming: u.droneJamming ?? c.drone_jamming, exposed_by_pulsar: u.exposedByPulsar ?? c.exposed_by_pulsar,
  };
}

function fromEntity(e: Wire.NonCivEntityView): Domain.NonCivEntityView {
  return {
    id: e.id,
    kind: nonCivKind.decode(e.kind),
    name: e.name,
    color: e.color,
    pos: fromVec(required(e.pos, 'entity position')),
    vel: fromVec(required(e.vel, 'entity velocity')),
    heading: e.heading,
    engine_power: e.enginePower,
    hp: e.hp,
    max_hp: e.maxHp,
    drone_jamming: e.droneJamming,
    exposed_by_pulsar: e.exposedByPulsar,
    anchor_gate_id: e.anchorGateId ?? null,
  };
}

function applyEntity(e: Domain.NonCivEntityView, u: Wire.NonCivEntityUpdate): Domain.NonCivEntityView {
  return {
    id: e.id,
    kind: u.kind === undefined ? e.kind : nonCivKind.decode(u.kind),
    name: u.name ?? e.name,
    color: u.color ?? e.color,
    pos: u.pos ? fromVec(u.pos) : e.pos,
    vel: u.vel ? fromVec(u.vel) : e.vel,
    heading: u.heading ?? e.heading,
    engine_power: u.enginePower ?? e.engine_power,
    hp: u.hp ?? e.hp,
    max_hp: u.maxHp ?? e.max_hp,
    drone_jamming: u.droneJamming ?? e.drone_jamming,
    exposed_by_pulsar: u.exposedByPulsar ?? e.exposed_by_pulsar,
    anchor_gate_id: u.anchorGateId ? u.anchorGateId.value ?? null : e.anchor_gate_id,
  };
}

function fromTorpedo(t: Wire.TorpedoView): Domain.TorpedoView {
  return {
    id: t.id, owner: t.owner, is_friendly: t.isFriendly,
    pos: fromVec(required(t.pos, 'torpedo position')), vel: fromVec(required(t.vel, 'torpedo velocity')),
  };
}

function fromTracer(t: Wire.CombatTracer): Domain.CombatTracer {
  return {
    id: t.id, kind: projectileKind.decode(t.kind), attacker: t.attacker,
    from: fromVec(required(t.from, 'tracer origin')), to: fromVec(required(t.to, 'tracer destination')),
    hit: t.hit, ttl: t.ttl, max_ttl: t.maxTtl,
  };
}

function fromSalvageItem(s: Wire.SalvageItem): Domain.SalvageItemView {
  let item: Domain.SalvageItemKind;
  switch (s.item.case) {
    case 'resource':
      item = { kind: 'resource', resource: resourceKind.decode(s.item.value) };
      break;
    case 'module':
      item = { kind: 'module', module: fromModule(s.item.value) };
      break;
    case 'tech':
      item = { kind: 'tech', tech: tech.decode(s.item.value) };
      break;
    default:
      throw new Error('Missing or unsupported salvage item kind');
  }
  return {
    salvage_id: s.salvageId,
    item,
    salvage_time: s.salvageTime,
    amount: s.amount,
  };
}

function fromDebris(d: Wire.DebrisView): Domain.DebrisView {
  return {
    id: d.id, original_ship_name: d.originalShipName, color: d.color, pos: fromVec(required(d.pos, 'debris position')),
    resources: fromResources(required(d.resources, 'debris resources')), module_count: d.moduleCount,
    salvage_progress: d.salvageProgress,
    active_salvage_id: d.activeSalvageId ?? null,
    items: d.items.map(fromSalvageItem),
  };
}

function fromBlackhole(b: Wire.MiniBlackholeView): Domain.MiniBlackholeView {
  return {
    id: b.id, owner: b.owner, is_friendly: b.isFriendly,
    pos: fromVec(required(b.pos, 'blackhole position')),
    radius: b.radius, remaining: b.remaining, max_lifetime: b.maxLifetime,
  };
}

function fromProjectHost({ kind }: Wire.ProjectHost): Domain.ProjectHost {
  switch (kind.case) {
    case 'starId': return { kind: 'star', star_id: kind.value };
    case 'planetId': return { kind: 'planet', planet_id: kind.value };
    default: throw new Error('Missing or unsupported project host');
  }
}

function fromSpecialProject(sp: Wire.SpecialProjectView): Domain.SpecialProjectView {
  return {
    id: sp.id,
    kind: specialProjectKind.decode(sp.kind),
    host: fromProjectHost(required(sp.host, 'project host')),
    progress: sp.progress,
    work_required: sp.workRequired,
    active: sp.active,
    can_work: sp.canWork,
  };
}

function fromDustCloud(d: Wire.DustCloud): Domain.DustCloud {
  return {
    id: d.id,
    center: fromVec(required(d.center, 'dust cloud center')),
    bound_radius: d.boundRadius,
    lobes: d.lobes.map((l) => ({ x: l.x, y: l.y, radius: l.radius })),
    seed: d.seed,
  };
}

function fromRoutePreview(r: Wire.RoutePreview): Domain.RoutePreview {
  return {
    samples: r.samples,
    points: r.points, estimated_time: r.estimatedTime, estimated_fuel_cost: r.estimatedFuelCost,
    fuel_after: r.fuelAfter, runs_out_of_fuel: r.runsOutOfFuel, impact_hazard: r.impactHazard,
  };
}

function fromCiv(c: Wire.CivSummary): Domain.CivSummary {
  return { id: c.id, name: c.name, color: c.color, alive: c.alive, extracted: c.extracted, is_self: c.isSelf };
}

export function fromPlayerView(v: Wire.PlayerView): Domain.PlayerView {
  return {
    tick: Number(v.tick), time: v.time, time_years: v.timeYears, years_per_second: v.yearsPerSecond,
    map_half_size: v.mapHalfSize, match_state: fromMatchState(required(v.matchState, 'match state')),
    walls: fromWalls(required(v.walls, 'death walls')), self_ship: fromOwnShip(required(v.selfShip, 'own ship')),
    stars: v.stars.map(fromStar), planets: v.planets.map(fromPlanet), gates: v.gates.map(fromGate),
    wormholes: v.wormholes.map(fromWormhole),
    contacts: v.contacts.map(fromContact),
    entities: v.entities.map(fromEntity),
    torpedoes: v.torpedoes.map(fromTorpedo), blackholes: v.blackholes.map(fromBlackhole),
    tracers: v.tracers.map(fromTracer), debris: v.debris.map(fromDebris),
    special_projects: v.specialProjects.map(fromSpecialProject),
    dust_clouds: v.dustClouds.map(fromDustCloud),
    route_preview: fromRoutePreview(required(v.routePreview, 'route preview')),
    events: v.events.map(fromGameEvent), civs: v.civs.map(fromCiv),
  };
}

function applyEntities<W extends { id: number }, D extends { readonly id: number }, U extends { id: number }>(
  previous: readonly D[],
  patch: { upserts: readonly W[]; updates?: readonly U[]; removals: readonly number[]; order?: Wire.Order | undefined } | undefined,
  decode: (entity: W) => D,
  update?: (previous: D, patch: U) => D,
): readonly D[] {
  if (!patch || (!patch.order && !patch.removals.length && !patch.upserts.length && !patch.updates?.length)) return previous;
  const byId = new Map<number, D>();
  for (const entity of previous) byId.set(entity.id, entity);
  for (const id of patch.removals) byId.delete(id);
  for (const entity of patch.upserts) byId.set(entity.id, decode(entity));
  if (patch.updates?.length) {
    const apply = required(update, 'entity update decoder');
    for (const patchEntity of patch.updates) {
      byId.set(patchEntity.id, apply(required(byId.get(patchEntity.id), 'updated entity'), patchEntity));
    }
  }
  if (!patch.order) return Array.from(byId.values());

  if (patch.order.ids.length !== byId.size) throw new Error('Incomplete patch entity order');
  return patch.order.ids.map((id) => {
    const entity = required(byId.get(id), 'ordered entity');
    byId.delete(id);
    return entity;
  });
}

export function applyViewPatch(v: Domain.PlayerView, p: Wire.ViewPatch): Domain.PlayerView {
  return {
    tick: p.tick === undefined ? v.tick : Number(p.tick), time: p.time ?? v.time,
    time_years: p.timeYears ?? v.time_years, years_per_second: p.yearsPerSecond ?? v.years_per_second,
    map_half_size: p.mapHalfSize ?? v.map_half_size, match_state: p.matchState ? fromMatchState(p.matchState) : v.match_state,
    walls: p.walls ? fromWalls(p.walls) : v.walls, self_ship: p.selfShip ? applyOwnShip(v.self_ship, p.selfShip) : v.self_ship,
    stars: applyEntities(v.stars, p.stars, fromStar), planets: applyEntities(v.planets, p.planets, fromPlanet, applyPlanet),
    gates: applyEntities(v.gates, p.gates, fromGate),
    wormholes: applyEntities(v.wormholes, p.wormholes, fromWormhole),
    contacts: applyEntities(v.contacts, p.contacts, fromContact, applyContact),
    entities: applyEntities(v.entities, p.entities, fromEntity, applyEntity),
    torpedoes: applyEntities(v.torpedoes, p.torpedoes, fromTorpedo),
    blackholes: applyEntities(v.blackholes, p.blackholes, fromBlackhole),
    tracers: applyEntities(v.tracers, p.tracers, fromTracer),
    debris: applyEntities(v.debris, p.debris, fromDebris),
    special_projects: applyEntities(v.special_projects, p.specialProjects, fromSpecialProject),
    dust_clouds: applyEntities(v.dust_clouds, p.dustClouds, fromDustCloud),
    route_preview: p.routePreview ? fromRoutePreview(p.routePreview) : v.route_preview,
    events: p.events ? p.events.items.map(fromGameEvent) : v.events, civs: applyEntities(v.civs, p.civs, fromCiv),
  };
}

function toRouteStop(stop: Domain.RouteStop): MessageInitShape<typeof Wire.RouteStopSchema> {
  switch (stop.kind) {
    case 'waypoint': return { kind: { case: 'waypoint', value: { x: stop.x, y: stop.y } } };
    case 'orbit_star':
      return { kind: { case: 'orbitStar', value: { starId: stop.star_id, radius: stop.radius, direction: stop.direction } } };
    case 'orbit_planet':
      return { kind: { case: 'orbitPlanet', value: { planetId: stop.planet_id, radius: stop.radius, direction: stop.direction } } };
    case 'dock_gate': return { kind: { case: 'dockGate', value: { gateId: stop.gate_id } } };
    case 'follow_ship': return { kind: { case: 'followShip', value: { targetId: stop.target_id, standOff: stop.stand_off } } };
    case 'loot_debris': return { kind: { case: 'lootDebris', value: { debrisId: stop.debris_id } } };
    case 'enter_wormhole': return { kind: { case: 'enterWormhole', value: { wormholeId: stop.wormhole_id } } };
  }
}

export function toCommand(c: Domain.Command): MessageInitShape<typeof Wire.CommandSchema> {
  switch (c.type) {
    case 'set_manual_thrust': return { action: { case: 'setManualThrust', value: { x: c.x, y: c.y } } };
    case 'cut_thrust': return { action: { case: 'cutThrust', value: {} } };
    case 'set_cruise_speed': return { action: { case: 'setCruiseSpeed', value: { speed: c.speed } } };
    case 'set_route': return { action: { case: 'setRoute', value: { stops: c.stops.map(toRouteStop) } } };
    case 'push_route_stop': return { action: { case: 'pushRouteStop', value: { stop: toRouteStop(c.stop) } } };
    case 'clear_route': return { action: { case: 'clearRoute', value: {} } };
    case 'set_active_pop_ratio': return { action: { case: 'setActivePopRatio', value: { ratio: c.ratio } } };
    case 'equip_module': return { action: { case: 'equipModule', value: { slotIndex: c.slot_index, itemId: c.item_id } } };
    case 'unequip_slot': return { action: { case: 'unequipSlot', value: { slotIndex: c.slot_index } } };
    case 'set_slot_mode': return { action: { case: 'setSlotMode', value: { slotIndex: c.slot_index, mode: facilityMode.encode(c.mode) } } };
    case 'set_auto_equip': return { action: { case: 'setAutoEquip', value: { enabled: c.enabled } } };
    case 'queue_factory': return { action: { case: 'queueFactory', value: { blueprint: blueprint.encode(c.blueprint) } } };
    case 'dismantle_module': return { action: { case: 'dismantleModule', value: { itemId: c.item_id } } };
    case 'cancel_factory_queue': return { action: { case: 'cancelFactoryQueue', value: { queueIndex: c.queue_index } } };
    case 'set_debris_salvage_order': return { action: { case: 'setDebrisSalvageOrder', value: { debrisId: c.debris_id, order: [...c.order] } } };
    case 'set_research_projects': return { action: { case: 'setResearchProjects', value: { projects: c.projects.map(tech.encode) } } };
    case 'set_target_ship':
      return { action: { case: 'setTargetShip', value: c.target_id === null ? {} : { targetId: c.target_id } } };
    case 'set_target_entity':
      return { action: { case: 'setTargetEntity', value: c.target_id === null ? {} : { targetId: c.target_id } } };
    case 'set_auto_engage': return { action: { case: 'setAutoEngage', value: { enabled: c.enabled } } };
    case 'launch_torpedo': return { action: { case: 'launchTorpedo', value: { vx: c.vx, vy: c.vy } } };
    case 'teleport': return { action: { case: 'teleport', value: { x: c.x, y: c.y } } };
    case 'spawn_blackhole': return { action: { case: 'spawnBlackhole', value: { x: c.x, y: c.y } } };
    case 'start_special_project': return { action: { case: 'startSpecialProject', value: { projectId: c.project_id } } };
    case 'cancel_special_project': return { action: { case: 'cancelSpecialProject', value: {} } };
    case 'set_paused': return { action: { case: 'setPaused', value: { paused: c.paused } } };
    case 'set_game_speed': return { action: { case: 'setGameSpeed', value: { speed: c.speed } } };
  }
}

export function toMatchConfig(c: Domain.MatchConfig): MessageInitShape<typeof Wire.MatchConfigSchema> {
  return {
    seed: BigInt(c.seed), playerName: c.player_name, playerColor: c.player_color, aiCount: c.ai_count,
    mapHalfSize: c.map_half_size, starDensity: c.star_density, planetRarity: c.planet_rarity,
    pulsarCount: c.pulsar_count, gateCount: c.gate_count, wallCloseSpeed: c.wall_close_speed, yearsPerSecond: c.years_per_second,
    researchProgressMultiplier: c.research_progress_multiplier,
  };
}

export function toInspectTarget(
  target: InspectTarget,
  mapFocus?: number,
): MessageInitShape<typeof Wire.InspectTargetSchema> {
  if (target === 'map') {
    return mapFocus !== undefined && mapFocus !== 0
      ? { kind: { case: 'map', value: {} }, mapFocus }
      : { kind: { case: 'map', value: {} } };
  }
  return { kind: { case: 'civ', value: target } };
}

export function fromInspectTarget(target: Wire.InspectTarget | undefined): InspectTarget | null {
  if (!target) return null;
  switch (target.kind.case) {
    case 'map': return 'map';
    case 'civ': return target.kind.value;
    default: throw new Error('Missing inspection target');
  }
}

export function fromViewHistory(history: Wire.ViewHistory): Domain.ViewHistory {
  return {
    tick: Number(history.tick),
    fog_stamps: history.fogStamps.map((s) => ({ x: s.x, y: s.y, radius: s.radius })),
    traces: history.traces.map((tr) => ({
      id: tr.id,
      is_self: tr.isSelf,
      segments: tr.segments.map((seg) => ({
        points: seg.points.map((p) => ({ x: p.x, y: p.y, time: p.time })),
      })),
      last_observed_tick: Number(tr.lastObservedTick),
      last_observed_time: tr.lastObservedTime,
    })),
  };
}
