import assert from 'node:assert/strict';
import test from 'node:test';
import {
  circleIntersectsViewport,
  collectWormholeFovSources,
  computeMaskClipRect,
  computeVisibilityPolygon,
  dustOpticalDistance,
  dustRayReach,
  FogMemory,
  isViewportInsideCircle,
  starSystemRevealRadius,
  SYSTEM_REVEAL_GRACE,
  wormholeVisionRadius,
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
      sensor_range_lv2: overrides.sensor_range_lv2 ?? (overrides.sensor_range ?? 1600) * 2.2,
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
        star_harvest_efficiency: 0.5, star_harvest_ramping: false,
        planet_harvest_efficiency: 0.5, planet_harvest_ramping: false,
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
      active_special_project: null,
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
    wormholes: overrides.wormholes ?? [],
    contacts: [],
    torpedoes: [],
    blackholes: [],
    tracers: [],
    debris: [],
    special_projects: [],
    dust_clouds: overrides.dust_clouds ?? [],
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
  // Star 2 (Antares at 3800, 2600) is within Lv2 range (dist ≈ 2668 <= 3520), so the star system itself is explored ("been there")
  assert.equal(mem.classifyPoint(3800, 2600, v1), 'explored');
  // Empty void between the ship and Antares (e.g. 3400, 2000 — outside Lv1 and outside Antares's system radius) stays unexplored!
  assert.equal(mem.classifyPoint(3400, 2000, v1), 'unexplored');
  // Beyond Lv2 vision remains unexplored
  assert.equal(mem.classifyPoint(3800, 4200, v1), 'unexplored');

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

test('Cosmic dust clouds attenuate Lv1 (0.1x) and Lv2 (0.4x) directional vision accurately', () => {
  const clouds = [
    {
      id: 0,
      center: { x: 500, y: 0 },
      bound_radius: 300,
      seed: 1,
      lobes: [{ x: 500, y: 0, radius: 250 }],
    },
  ];
  // Sightline straight through center of dust lobe: 500 km clear + 500 km dust
  // With Lv1 mult 0.1 -> optical distance = 500 + 500/0.1 = 5500 km
  const optLv1 = dustOpticalDistance(0, 0, 1000, 0, 0.1, clouds);
  assert.ok(Math.abs(optLv1 - 5500) < 1e-4, `expected 5500 km optical distance, got ${optLv1}`);

  // Clear direction (+y): full reach for both Lv1 (1000) and Lv2 (2200)
  const clearLv1 = dustRayReach(0, 0, 0, 1, 1000, 0.1, clouds);
  const clearLv2 = dustRayReach(0, 0, 0, 1, 2200, 0.4, clouds);
  assert.ok(Math.abs(clearLv1 - 1000) < 1e-3);
  assert.ok(Math.abs(clearLv2 - 2200) < 1e-3);

  // Blocked direction (+x through cloud): Lv1 shrinks drastically (effective distance = clear + 10*dust)
  // After 250 km clear, remaining budget 750 km -> only 75 km into dust = 325 km total!
  const blockedLv1 = dustRayReach(0, 0, 1, 0, 1000, 0.1, clouds);
  assert.ok(Math.abs(blockedLv1 - 325) < 2, `expected ~325 km Lv1 reach, got ${blockedLv1}`);

  // Lv2 (0.4x -> 2.5x cost inside dust): 250 clear + 500*2.5 = 1500 budget consumed through cloud, leaving 700 clear after -> 1450 km total!
  const blockedLv2 = dustRayReach(0, 0, 1, 0, 2200, 0.4, clouds);
  assert.ok(Math.abs(blockedLv2 - 1450) < 3, `expected ~1450 km Lv2 reach, got ${blockedLv2}`);

  const poly = computeVisibilityPolygon(0, 0, 1000, 0.1, clouds, 36);
  assert.ok(poly !== null);
  assert.equal(poly.length, 36 * 2);
  assert.ok(poly[0] < 340, 'ray 0 (+x) is clipped by dust cloud');

  // FogMemory.classifyPoint respects dust cloud shadow for Lv1 and Lv2 star-system reveals
  const mem = new FogMemory();
  const v = makeView({
    pos: { x: 0, y: 0 },
    sensor_range: 1000,
    sensor_range_lv2: 2200,
    dust_clouds: clouds,
    stars: [
      { id: 0, name: 'Solis', pos: { x: 0, y: 0 }, radius: 80, mu: 1200000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 1, surveyed: true },
      // Star 1 behind dust cloud at x=1200: inside Lv2 (1450 reach) -> system marked explored
      { id: 1, name: 'Vega', pos: { x: 1200, y: 0 }, radius: 80, mu: 1200000, style: 'blue', is_pulsar: false, exposure_radius: 0, seed: 2, surveyed: false },
      // Star 2 further behind dust cloud at x=1800: blocked from Lv2 (1450 reach) -> stays unexplored
      { id: 2, name: 'Shadow', pos: { x: 1800, y: 0 }, radius: 80, mu: 1200000, style: 'ember', is_pulsar: false, exposure_radius: 0, seed: 3, surveyed: false },
      // Star 3 in clear +Y at y=1900 with furthest planet at orbit 420: inside Lv2 -> system explored up to 420+radius+grace, void between stays unexplored
      { id: 3, name: 'ClearSys', pos: { x: 0, y: 1900 }, radius: 80, mu: 1200000, style: 'gold', is_pulsar: false, exposure_radius: 0, seed: 4, surveyed: false },
    ],
    planets: [
      { id: 10, star_id: 3, name: 'ClearSys Outer', kind: 'ringed', pos: { x: 420, y: 1900 }, radius: 20, orbit_range: 420, seed: 10, currently_visible: false },
    ],
  });
  mem.sync(v);
  assert.equal(mem.classifyPoint(0, 900, v), 'fov');
  // Empty void between ship Lv1 (1000) and ClearSys (1900 - 600 = 1300): stays unexplored!
  assert.equal(mem.classifyPoint(0, 1180, v), 'unexplored');
  // Inside ClearSys system (star + furthest planet 420 + 20 + grace 160 = 600 km): marked explored ("been there")!
  assert.equal(starSystemRevealRadius(v.stars[3], v.planets), 420 + 20 + SYSTEM_REVEAL_GRACE);
  assert.equal(mem.classifyPoint(0, 1900, v), 'explored');
  assert.equal(mem.classifyPoint(450, 1900, v), 'explored');
  assert.equal(mem.classifyPoint(800, 1900, v), 'unexplored');
  // Behind dust cloud: Vega (1200, 0) within Lv2 dust reach is explored; Shadow (1800, 0) blocked by dust stays unexplored; void at (750, 0) stays unexplored!
  assert.equal(mem.classifyPoint(1200, 0, v), 'explored');
  assert.equal(mem.classifyPoint(750, 0, v), 'unexplored');
  assert.equal(mem.classifyPoint(1800, 0, v), 'unexplored');
});

test('cross-wormhole vision projects 80% remaining sensor range out of paired wormhole', () => {
  const wormholes = [
    { id: 0, partner_id: 1, name: 'WH-1A', pos: { x: 400, y: 0 }, radius: 56 },
    { id: 1, partner_id: 0, name: 'WH-1B', pos: { x: 4000, y: 0 }, radius: 56 },
  ];
  const v = makeView({
    pos: { x: 0, y: 0 },
    sensor_range: 2000,
    wormholes,
  });

  // Remaining range at WH-1A is 2000 - 400 = 1600 -> 80% gives 1280 km around WH-1B!
  assert.equal(wormholeVisionRadius(v, wormholes[1], 2000, 0.1), 1280);
  assert.equal(wormholeVisionRadius(v, wormholes[0], 2000, 0.1), 0);
  assert.equal(collectWormholeFovSources(v, false).length, 0);
  const sources = collectWormholeFovSources(v, true);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].id, 1);
  assert.equal(sources[0].radius, 1280);

  const mem = new FogMemory();
  mem.sync(v, false);
  assert.equal(mem.classifyPoint(5200, 0, v, false), 'unexplored');

  mem.sync(v, true);
  assert.equal(mem.classifyPoint(5200, 0, v, true), 'fov');
  assert.equal(mem.classifyPoint(5350, 0, v, true), 'unexplored');
});

test('wormhole traversal and phase blink do not stamp explored fog along the intervening line', () => {
  const wormholes = [
    { id: 0, partner_id: 1, name: 'WH-1A', pos: { x: -3000, y: 0 }, radius: 56 },
    { id: 1, partner_id: 0, name: 'WH-1B', pos: { x: 3000, y: 0 }, radius: 56 },
  ];
  const stars = [];

  // 1. Consecutive-tick wormhole traversal
  const mem = new FogMemory();
  const before = makeView({
    tick: 100,
    pos: { x: -2940, y: 0 },
    sensor_range: 1250,
    stars,
    wormholes,
  });
  const after = makeView({
    tick: 101,
    pos: { x: 3070, y: 0 },
    sensor_range: 1250,
    stars,
    wormholes,
  });

  mem.sync(before, false);
  const res = mem.sync(after, false);

  assert.equal(res.stamps.length, 1);
  assert.equal(mem.isExplored(0, 0), false);
  assert.equal(mem.classifyPoint(0, 0, after, false), 'unexplored');
  assert.equal(mem.classifyPoint(3070, 0, after, false), 'fov');
  assert.equal(mem.isExplored(-2940, 0), true);
  assert.equal(mem.isExplored(3070, 0), true);

  // 2. Throttled-frame wormhole traversal (large tick gap between frames)
  const memThrottled = new FogMemory();
  memThrottled.sync(makeView({ tick: 100, pos: { x: -2800, y: 120 }, sensor_range: 1250, stars, wormholes }), false);
  const resThrottled = memThrottled.sync(
    makeView({ tick: 500, pos: { x: 2850, y: -100 }, sensor_range: 1250, stars, wormholes }),
    false,
  );
  assert.equal(resThrottled.stamps.length, 1);
  assert.equal(memThrottled.isExplored(0, 0), false);

  // 3. Phase Blink jump (1350 km in 1 tick, no wormholes)
  const memBlink = new FogMemory();
  memBlink.sync(makeView({ tick: 100, pos: { x: -2000, y: 0 }, sensor_range: 400, stars }), false);
  const resBlink = memBlink.sync(makeView({ tick: 101, pos: { x: -650, y: 0 }, sensor_range: 400, stars }), false);
  assert.equal(resBlink.stamps.length, 1);
  assert.equal(memBlink.isExplored(-1325, 0), false);

  // 4. Legitimate continuous flight over a frame skip still fills the corridor smoothly
  const memFlight = new FogMemory();
  memFlight.sync(makeView({ tick: 100, pos: { x: -2000, y: 0 }, sensor_range: 300, stars }), false);
  const resFlight = memFlight.sync(makeView({ tick: 160, pos: { x: -1200, y: 0 }, sensor_range: 300, stars }), false);
  assert.ok(resFlight.stamps.length > 1, 'continuous flight should interpolate corridor stamps');
  assert.equal(memFlight.isExplored(-1600, 0), true);
});
