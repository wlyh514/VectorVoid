import assert from 'node:assert/strict';
import test from 'node:test';
import {
  circleIntersectsViewport,
  computeMaskClipRect,
  FogMemory,
  isViewportInsideCircle,
} from '../src/render/fogOfWar.ts';

function makeView(overrides = {}) {
  return {
    tick: overrides.tick ?? 100,
    time: 10,
    time_years: 10,
    years_per_second: 1,
    map_half_size: overrides.map_half_size ?? 5600,
    match_state: { phase: 'running' },
    walls: { min_x: -5600, max_x: 5600, min_y: -5600, max_y: 5600, shrink_speed: 8.5, active: false },
    self_ship: {
      id: overrides.shipId ?? 0,
      name: 'Vanguard',
      color: '#74e2f2',
      pos: overrides.pos ?? { x: 0, y: 0 },
      vel: { x: 0, y: 0 },
      thrust: { x: 0, y: 0 },
      heading: 0,
      engine_power: 0,
      gravity: { x: 0, y: 0 },
      drive_penalty: { x: 0, y: 0 },
      net_accel: { x: 0, y: 0 },
      alive: overrides.alive ?? true,
      extracted: false,
      death_reason: null,
      hp: 180,
      max_hp: 180,
      taking_wall_damage: false,
      sensor_range: overrides.sensor_range ?? 1600,
      resources: { fuel: 100, biomass: 100, mineral: 100 },
      caps: { fuel: 120, biomass: 120, mineral: 120 },
      population: 40,
      max_population: 80,
      active_ratio: 0.85,
      biomass_depleted: false,
      slots: [],
      weapon_cooldowns: [],
      inventory: [],
      factory_queue: [],
      factory_progress: 0,
      rates: {
        fuel_net: 0, biomass_net: 0, mineral_net: 0, pop_growth: 0, research_rate: 0, pulsar_bonus: 0,
        active_population: 34, workers_per_slot: 5, refueling_star: null, extracting_planet: null,
        looting_debris: null, docking_gate: null,
        flows: {
          fuel_in_solar: 0, fuel_in_planet: 0, fuel_in_debris: 0, fuel_out_engines: 0,
          fuel_out_facilities: 0, fuel_out_weapons: 0, biomass_in_planet: 0, biomass_in_debris: 0,
          biomass_out_crew: 0, mineral_in_rocky: 0, mineral_in_ringed: 0, mineral_in_debris: 0,
          factory_mineral_rate: 0, factory_fuel_rate: 0, factory_biomass_rate: 0,
        },
      },
      completed_tech_mask: 0,
      tech_progress: [],
      active_projects: [],
      max_research_projects: 1,
      nav_mode: 'manual',
      cruise_speed: 100,
      route: [],
      orbit_captured: false,
      target_ship: null,
      auto_engage: true,
      drone_jamming: 0,
    },
    stars: overrides.stars ?? [
      { id: 0, name: 'Solis', pos: { x: 0, y: 0 }, radius: 80, mu: 1200000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 101, surveyed: true },
      { id: 1, name: 'Vela-X Pulsar', pos: { x: -3000, y: 0 }, radius: 68, mu: 1400000, style: 'pulsar', is_pulsar: true, exposure_radius: 1280, seed: 202, surveyed: true },
      { id: 2, name: 'Antares', pos: { x: 3800, y: 2600 }, radius: 84, mu: 1200000, style: 'ember', is_pulsar: false, exposure_radius: 0, seed: 303, surveyed: false },
    ],
    planets: overrides.planets ?? [],
    gates: [],
    contacts: [],
    mines: [],
    tracers: [],
    debris: [],
    route_preview: { points: [], estimated_time: 0, estimated_fuel_cost: 0, fuel_after: 100, runs_out_of_fuel: false, impact_hazard: false },
    events: [],
    civs: [],
  };
}

test('FogMemory tracks unexplored, explored, and current FOV (including pulsar exposure)', () => {
  const mem = new FogMemory();
  const v0 = makeView({ pos: { x: 0, y: 0 }, sensor_range: 1600, tick: 10 });
  const r0 = mem.sync(v0);
  assert.equal(r0.reset, true);
  assert.ok(r0.stamps.length >= 1);

  assert.equal(mem.classifyPoint(200, 100, v0), 'fov');
  assert.equal(mem.classifyPoint(-3000, 0, v0), 'fov'); // Exposed by Rare Pulse Star
  assert.equal(mem.classifyPoint(3800, 2600, v0), 'unexplored');

  // Move far away: origin transitions from fov -> explored, new position becomes fov
  const v1 = makeView({ pos: { x: 3200, y: 0 }, sensor_range: 1600, tick: 20 });
  const r1 = mem.sync(v1);
  assert.equal(r1.reset, false);
  assert.ok(r1.stamps.length > 1, 'long travel subdivides into continuous corridor stamps');

  assert.equal(mem.classifyPoint(0, 0, v1), 'explored');
  assert.equal(mem.classifyPoint(1600, 0, v1), 'fov'); // edge of new FOV + explored midpoint
  assert.equal(mem.classifyPoint(3200, 0, v1), 'fov');
  assert.equal(mem.classifyPoint(3800, 2600, v1), 'unexplored');

  // When ship is destroyed, its sensor FOV drops back to explored while pulsar stays live FOV
  const vDead = makeView({ pos: { x: 3200, y: 0 }, sensor_range: 1600, tick: 30, alive: false });
  mem.sync(vDead);
  assert.equal(mem.classifyPoint(3200, 0, vDead), 'explored');
  assert.equal(mem.classifyPoint(-3000, 0, vDead), 'fov');
});

test('FogMemory seeds explored regions for previously surveyed systems and resets cleanly on new match', () => {
  const mem = new FogMemory();
  const v = makeView({
    pos: { x: 0, y: 0 },
    sensor_range: 1200,
    tick: 500,
    stars: [
      { id: 0, name: 'Solis', pos: { x: 0, y: 0 }, radius: 80, mu: 1200000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 11, surveyed: true },
      { id: 1, name: 'Lyra', pos: { x: 3400, y: -2200 }, radius: 82, mu: 1200000, style: 'blue', is_pulsar: false, exposure_radius: 0, seed: 22, surveyed: true },
      { id: 2, name: 'Antares', pos: { x: -3400, y: 2200 }, radius: 82, mu: 1200000, style: 'ember', is_pulsar: false, exposure_radius: 0, seed: 33, surveyed: false },
    ],
  });
  mem.sync(v);
  assert.equal(mem.classifyPoint(3400, -2200, v), 'explored');
  assert.equal(mem.classifyPoint(-3400, 2200, v), 'unexplored');

  // Tick rewind (new match) clears prior explored state
  const vReset = makeView({
    pos: { x: -3400, y: 2200 },
    sensor_range: 1200,
    tick: 0,
    stars: [
      { id: 0, name: 'Solis', pos: { x: 0, y: 0 }, radius: 80, mu: 1200000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 99, surveyed: false },
    ],
  });
  const res = mem.sync(vReset);
  assert.equal(res.reset, true);
  assert.equal(mem.classifyPoint(3400, -2200, vReset), 'unexplored');
  assert.equal(mem.classifyPoint(-3400, 2200, vReset), 'fov');
});

test('computeMaskClipRect clips accurately at wide overview and close zoom', () => {
  const overview = computeMaskClipRect(7560, 512, 0, 0, 0.05, 1000, 800);
  assert.ok(overview !== null);
  assert.ok(Math.abs(overview.srcX) < 1e-6);
  assert.ok(Math.abs(overview.srcW - 512) < 1e-6);

  const close = computeMaskClipRect(7560, 512, 1000, -500, 1.5, 1200, 800);
  assert.ok(close !== null);
  assert.ok(close.dstX >= -1e-6 && close.dstY >= -1e-6);
  assert.ok(close.dstW <= 1200.001 && close.dstH <= 800.001);
  assert.ok(close.srcW > 0 && close.srcW < 512);

  // Off-world camera returns null
  const offWorld = computeMaskClipRect(7560, 512, 50000, 50000, 1.0, 800, 600);
  assert.equal(offWorld, null);
});

test('FogMemory.hydrate reconstructs exact explored sweeps and continues incrementally', () => {
  const mem = new FogMemory();
  const v = makeView({ pos: { x: 2400, y: 0 }, sensor_range: 1200, tick: 600 });
  const res = mem.hydrate(v, [
    { x: -1600, y: -1200, radius: 1200 },
    { x: 0, y: -600, radius: 1200 },
    { x: 2400, y: 0, radius: 1200 },
  ]);
  assert.equal(res.reset, true);
  assert.equal(mem.classifyPoint(-1600, -1200, v), 'explored');
  assert.equal(mem.classifyPoint(0, -600, v), 'explored');
  assert.equal(mem.classifyPoint(2400, 0, v), 'fov');
  assert.equal(mem.classifyPoint(3800, 2600, v), 'unexplored');

  // Subsequent forward tick keeps hydrated memory without resetting.
  const vNext = makeView({ pos: { x: 2500, y: 0 }, sensor_range: 1200, tick: 610 });
  const next = mem.sync(vNext);
  assert.equal(next.reset, false);
  assert.equal(mem.classifyPoint(-1600, -1200, vNext), 'explored');
});

test('circleIntersectsViewport and isViewportInsideCircle cull off-screen and enclosing rings', () => {
  // Circle centered on viewport with radius smaller than viewport -> intersects
  assert.equal(circleIntersectsViewport(500, 400, 300, 1000, 800, 4), true);
  assert.equal(isViewportInsideCircle(500, 400, 300, 1000, 800), false);

  // Circle completely enclosing the viewport (half-diagonal = hypot(500, 400) ≈ 640.3) -> perimeter off-screen
  assert.equal(isViewportInsideCircle(500, 400, 700, 1000, 800), true);
  assert.equal(circleIntersectsViewport(500, 400, 700, 1000, 800, 4), false);

  // Margin keeps ring visible when perimeter is within stroke margin of a corner
  assert.equal(circleIntersectsViewport(500, 400, 642, 1000, 800, 6), true);

  // Circle far outside viewport -> rejected
  assert.equal(circleIntersectsViewport(2000, 400, 300, 1000, 800, 4), false);

  // Off-center circle whose arc crosses into viewport -> intersects
  assert.equal(circleIntersectsViewport(-200, 400, 300, 1000, 800, 4), true);
});
