import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { WasmKernel } from '../src/kernel/wasmKernel.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const wasmBytes = readFile(new URL('../public/vv_wasm.wasm', import.meta.url));

async function openWasm() {
  const { instance } = await WebAssembly.instantiate(await wasmBytes, {});
  const ex = instance.exports;
  const outputBytes = (len) => {
    assert.ok(len > 0);
    return new Uint8Array(ex.memory.buffer, ex.vv_out_ptr(), len);
  };
  const readOut = (len) => JSON.parse(decoder.decode(outputBytes(len)));

  const withBytes = (data, fn) => {
    const ptr = ex.vv_alloc(data.length);
    try {
      new Uint8Array(ex.memory.buffer, ptr, data.length).set(data);
      return fn(ptr, data.length);
    } finally {
      ex.vv_dealloc(ptr, data.length);
    }
  };
  const withIn = (obj, fn) => withBytes(encoder.encode(JSON.stringify(obj)), fn);
  const apply = (cmd) => withIn(cmd, ex.vv_apply_command);
  const view = () => readOut(ex.vv_get_view());
  return { ex, outputBytes, readOut, withBytes, withIn, apply, view };
}

test('vv_wasm.wasm initializes, steps, applies commands, and returns valid PlayerView', async () => {
  const { ex, readOut, withIn, apply, view } = await openWasm();

  const catLen = ex.vv_static_catalog();
  const catalog = readOut(catLen);
  assert.equal(catalog.facility_slots, 6);
  assert.equal(catalog.blueprints.length, 10);
  assert.ok(catalog.techs.length >= 12);
  assert.ok(catalog.base_factory_work_rate > 0);
  assert.ok(catalog.base_pop_growth_rate > 0);
  assert.ok(catalog.crew_activate_rate > 0);
  assert.ok(catalog.crew_transfer_rate > catalog.crew_activate_rate);
  assert.equal(catalog.harvest_eff_min, 0.5);
  assert.equal(catalog.harvest_eff_max, 2.0);
  assert.ok(catalog.star_harvest_ramp_margin > 0);
  assert.ok(catalog.planet_harvest_ramp_ratio > 0 && catalog.planet_harvest_ramp_ratio < 1);
  assert.equal(catalog.unequip_time_ratio, 0.75);
  assert.ok(Math.abs(catalog.dismantle_refund_ratio - 1 / 3) < 1e-9);
  assert.equal(catalog.dismantle_work_ratio, 0.5);
  const whTech = catalog.techs.find((t) => t.id === 'wormhole_stabilization');
  assert.ok(whTech && whTech.unlocks_wormhole_travel === true);

  const ok = withIn(
    {
      seed: 42071,
      player_name: 'Vanguard',
      player_color: '#74e2f2',
      ai_count: 5,
      map_half_size: 7200,
      star_density: 1.3,
      planet_rarity: 0.8,
      pulsar_count: 4,
      gate_count: 5,
      wall_close_speed: 6.5,
      years_per_second: 2.0,
    },
    (p, l) => ex.vv_init(p, l, 0),
  );
  assert.equal(ok, 1);

  const v0 = view();
  assert.equal(v0.self_ship.slots.length, 6);
  assert.equal(v0.gates.length, 5);
  assert.ok(v0.wormholes.length >= 4 && v0.wormholes.length <= 6 && v0.wormholes.length % 2 === 0);
  assert.equal(v0.civs.length, 6);
  assert.equal(v0.map_half_size, 7200);
  assert.equal(v0.years_per_second, 2.0);
  assert.equal(v0.stars.filter((s) => s.is_pulsar).length, 4);
  assert.equal(ex.vv_inspect(-1), 0);
  assert.equal(ex.vv_inspect(1), 0);

  // Step 10 ticks in starter star orbit -> transitions to locked Orbiting state
  ex.vv_step(10);
  const vOrbit = view();
  assert.equal(vOrbit.self_ship.nav_mode, 'orbiting');
  const forecast = vOrbit.route_preview;
  assert.equal(forecast.samples[0].fuel, vOrbit.self_ship.resources.fuel);
  assert.equal(forecast.samples.at(-1).fuel, forecast.fuel_after);
  assert.equal(forecast.samples.at(-1).elapsed, forecast.estimated_time);
  assert.ok(Math.abs(vOrbit.time_years - vOrbit.time) < 1e-6);

  // Issue waypoint route command and step 120 ticks (2 simulation seconds = 2 in-game years)
  const cmdOk = apply({ type: 'set_route', stops: [{ kind: 'waypoint', x: 1000, y: -500 }] });
  assert.equal(cmdOk, 1);

  ex.vv_step(120);
  const v1 = view();
  assert.equal(v1.tick, 130);
  assert.ok(v1.time > 2.1);
  assert.ok(Math.abs(v1.time_years - v1.time) < 1e-6);
  assert.ok(v1.route_preview.points.length >= 4);
  assert.equal(typeof v1.self_ship.rates.flows.fuel_out_facilities, 'number');
  assert.ok(v1.self_ship.rates.flows.fuel_out_facilities > 0);
  assert.ok(v1.self_ship.rates.flows.biomass_out_crew > 0);

  // Changing game speed updates tick clock speed metadata without altering time_years or resource rates
  const speedOk = apply({ type: 'set_game_speed', speed: 0.5 });
  assert.equal(speedOk, 1);
  const vSlow = view();
  assert.equal(vSlow.years_per_second, 0.5);
  assert.equal(vSlow.time_years, v1.time_years);
  assert.equal(vSlow.self_ship.rates.flows.biomass_out_crew, v1.self_ship.rates.flows.biomass_out_crew);

  // Visible contacts never expose internal AI strategies
  for (const c of vSlow.contacts) {
    assert.equal('personality' in c, false);
  }

  // Verify max AI civilizations (30 AI + 1 human = 31 civs)
  const ok30 = withIn(
    {
      seed: 42071,
      player_name: 'Vanguard',
      player_color: '#74e2f2',
      ai_count: 30,
    },
    (p, l) => ex.vv_init(p, l, 0),
  );
  assert.equal(ok30, 1);
  const v30 = view();
  assert.equal(v30.civs.length, 31);
  assert.equal(new Set(v30.civs.map((c) => c.name)).size, 31);
});

test('a researched, staffed torpedo launcher fires the requested world velocity once per cooldown', async () => {
  const { ex, withIn, apply, view } = await openWasm();
  assert.equal(withIn({
    seed: 42071, player_name: 'Vanguard', player_color: '#74e2f2', ai_count: 1,
    wall_close_speed: 0, research_progress_multiplier: 10,
  }, (p, l) => ex.vv_init(p, l, 0)), 1);
  for (const tech of ['classical_mechanics', 'core_drills', 'proximity_torpedoes']) {
    assert.equal(apply({ type: 'set_research_projects', projects: [tech] }), 1);
    ex.vv_step(240);
  }
  assert.equal(apply({ type: 'queue_factory', blueprint: 'torpedo_launcher' }), 1);
  ex.vv_step(60 * 32);
  const ship = view().self_ship;
  const launch = { type: 'launch_torpedo', vx: -85, vy: 110 };
  assert.equal(apply(launch), 1);
  apply(launch);
  const fired = view();
  assert.equal(fired.torpedoes.length, 1);
  const [torpedo] = fired.torpedoes;
  assert.equal(torpedo.owner, ship.id);
  assert.deepEqual(torpedo.pos, ship.pos);
  assert.deepEqual(torpedo.vel, { x: -85, y: 110 });
  ex.vv_step(1);
  assert.notDeepEqual(view().torpedoes[0].vel, torpedo.vel);
});

test('spectator matches run every civilization as AI and switch between map and private POVs', async () => {
  const { ex, readOut, withIn, apply, view } = await openWasm();
  assert.equal(withIn({
    seed: 42071, player_name: 'Observer', player_color: '#74e2f2', ai_count: 2,
  }, (p, l) => ex.vv_init(p, l, 1)), 1);

  const map = view();
  assert.equal(map.self_ship.id, 0);
  assert.deepEqual(map.contacts.map((ship) => ship.id), [1, 2]);
  assert.ok(map.gates.every((gate) => gate.status !== null));
  const secondAi = readOut(ex.vv_inspect(2));
  const pov = readOut(ex.vv_inspect(1));
  assert.equal(pov.self_ship.id, 1);
  assert.ok(pov.planets.length < map.planets.length);
  assert.equal(ex.vv_inspect(65537), 0);
  assert.equal(view().self_ship.id, 1);

  const thrust = { type: 'set_manual_thrust', x: 1, y: 0 };
  assert.equal(apply(thrust), 0);
  assert.deepEqual(view().self_ship.thrust, pov.self_ship.thrust);
  assert.equal(apply({ type: 'set_paused', paused: true }), 1);
  ex.vv_step(30);
  assert.equal(view().tick, 0);
  assert.equal(view().match_state.phase, 'paused');
  assert.equal(apply({ type: 'set_game_speed', speed: 2 }), 1);
  assert.equal(apply({ type: 'set_paused', paused: false }), 1);
  ex.vv_step(30);
  assert.equal(view().years_per_second, 2);
  assert.equal(view().self_ship.inventory.length, pov.self_ship.inventory.length - 1);
  assert.equal(readOut(ex.vv_inspect(2)).self_ship.inventory.length, secondAi.self_ship.inventory.length - 1);

  const progressedMap = readOut(ex.vv_inspect(-1));
  assert.equal(progressedMap.self_ship.inventory.length, map.self_ship.inventory.length - 1);
  assert.equal(apply(thrust), 0);
  assert.equal(ex.vv_get_recording(), 0);
});

test('post-death inspection and finished recording replay preserve deterministic snapshots', async () => {
  const { ex, outputBytes, readOut, withBytes, apply, view } = await openWasm();
  // A Rust seed that cannot round-trip through a JS Number.
  assert.notEqual(BigInt(Number('18446744073709545618')), 18446744073709545618n);
  const config = encoder.encode(`{
    "seed": 18446744073709545618,
    "player_name": "Vanguard", "player_color": "#74e2f2", "ai_count": 1,
    "map_half_size": 3200, "star_density": 0.4, "pulsar_count": 0, "wall_close_speed": 30
  }`);
  assert.equal(withBytes(config, (p, l) => ex.vv_init(p, l, 0)), 1);
  const start = view();
  assert.equal(ex.vv_get_recording(), 0);

  ex.vv_step(100);
  assert.equal(apply({ type: 'set_game_speed', speed: 3 }), 1);
  assert.equal(apply({ type: 'set_research_projects', projects: [] }), 1);
  const intermediate = view();

  let current = intermediate;
  while (current.self_ship.alive && current.tick < 6000) {
    ex.vv_step(300);
    current = view();
  }
  assert.equal(current.match_state.phase, 'defeated');
  const examined = readOut(ex.vv_inspect(1));
  assert.equal(examined.self_ship.id, 1);
  assert.equal(apply({ type: 'set_research_projects', projects: [] }), 0);
  assert.deepEqual(view(), examined);

  const active = (snapshot) => snapshot.civs.some((civ) => civ.alive && !civ.extracted);
  let terminal = readOut(ex.vv_inspect(-1));
  while (active(terminal) && terminal.tick < 18000) {
    ex.vv_step(600);
    terminal = view();
  }
  assert.equal(active(terminal), false, 'fast-wall fixture must finish within 300 simulated years');
  const recording = outputBytes(ex.vv_get_recording()).slice();
  assert.equal(withBytes(encoder.encode('{"version":-1}'), ex.vv_load_replay), 0);
  assert.deepEqual(view(), terminal);
  assert.equal(withBytes(recording, ex.vv_load_replay), 1);
  assert.equal(ex.vv_replay_end_tick(), BigInt(terminal.tick));
  assert.equal(view().tick, 0);
  assert.equal(view().contacts.length, 1);
  assert.deepEqual(readOut(ex.vv_inspect(0)), start);
  assert.equal(apply({ type: 'set_game_speed', speed: 6 }), 0);
  ex.vv_seek_toward(100n, 60);
  assert.equal(view().tick, 60);
  ex.vv_step(40);
  assert.deepEqual(view(), intermediate);

  const kernel = new WasmKernel(`data:application/wasm;base64,${(await wasmBytes).toString('base64')}`);
  const { shipId } = await kernel.connectReplay(recording);
  assert.equal(shipId, 0);
  assert.equal(kernel.inspectTarget, 'map');
  assert.equal(kernel.getLatestView().tick, 0);
  assert.equal(kernel.replayEndTick, terminal.tick);
  kernel.seek(terminal.tick);
  assert.deepEqual(kernel.getLatestView(), terminal);
  kernel.inspect(0);
  assert.equal(kernel.inspectTarget, 0);
  assert.equal(kernel.getLatestView().self_ship.id, 0);
  const histEnd0 = kernel.getHistory();
  assert.ok(histEnd0 && histEnd0.fog_stamps.length > 1 && histEnd0.traces.some((tr) => tr.id === 0 && tr.is_self));
  kernel.inspect('map', 1);
  assert.equal(kernel.inspectTarget, 'map');
  assert.equal(kernel.getLatestView().self_ship.id, 1);
  const histMap1 = kernel.getHistory();
  assert.ok(histMap1 && histMap1.fog_stamps.length === 0 && histMap1.traces.some((tr) => tr.id === 1 && tr.is_self));
  kernel.inspect(0);
  kernel.inspect(42);
  assert.equal(kernel.inspectTarget, 0);
  assert.equal(kernel.getLatestView().self_ship.id, 0);
  kernel.seekToward(100, 20);
  assert.equal(kernel.getLatestView().tick, 20);
  kernel.seek(100);
  assert.deepEqual(kernel.getLatestView(), intermediate);
  const histMid0 = kernel.getHistory();
  assert.ok(histMid0 && histMid0.tick === 100 && histMid0.fog_stamps.length >= 1);
  kernel.step(terminal.tick);
  assert.equal(kernel.getLatestView().tick, terminal.tick);
});

test('WASM exposes new catalog specs, 3 startup techs, large galaxy config, dust clouds, and special projects', async () => {
  const { ex, readOut, withIn, apply, view } = await openWasm();
  const catalog = readOut(ex.vv_static_catalog());
  assert.ok(catalog.blueprints.some((b) => b.id === 'phase_teleporter' && b.ability?.range > 0));
  assert.ok(catalog.blueprints.some((b) => b.id === 'singularity_generator' && b.ability?.duration === 4));
  assert.ok(catalog.techs.some((t) => t.id === 'phase_folding'));
  assert.ok(catalog.techs.some((t) => t.id === 'singularity_forge'));
  const gateTech = catalog.techs.find((t) => t.id === 'warp_gate_activation');
  assert.equal(gateTech?.researchable, false);
  assert.equal(catalog.special_projects.length, 6);
  assert.ok(catalog.special_projects.some((sp) => sp.id === 'gate_cipher'));

  const ok = withIn(
    {
      seed: 98765,
      player_name: 'Vanguard',
      player_color: '#74e2f2',
      ai_count: 40,
      map_half_size: 20000,
      star_density: 0.45,
      planet_rarity: 1.0,
      pulsar_count: 10,
      gate_count: 8,
      wall_close_speed: 20,
      years_per_second: 1.0,
    },
    (p, l) => ex.vv_init(p, l, 0),
  );
  assert.equal(ok, 1);
  const v = view();
  assert.equal(v.civs.length, 41);
  assert.equal(v.map_half_size, 20000);
  assert.equal(v.gates.length, 8);
  assert.ok(v.self_ship.sensor_range_lv2 > v.self_ship.sensor_range);
  assert.ok(v.dust_clouds.length > 0, 'galaxy spawns cosmic dust clouds');
  assert.equal(v.self_ship.target_entity, null);

  // Verify 3 startup technologies granted automatically
  let completedBits = 0;
  for (let m = v.self_ship.completed_tech_mask; m > 0; m >>>= 1) {
    completedBits += m & 1;
  }
  assert.equal(completedBits, 3, 'player starts with 3 completed techs');

  // New commands serialize and validate cleanly over WASM ABI
  assert.equal(apply({ type: 'teleport', x: v.self_ship.pos.x + 100, y: v.self_ship.pos.y }), 1);
  assert.equal(apply({ type: 'spawn_blackhole', x: v.self_ship.pos.x + 100, y: v.self_ship.pos.y }), 1);
  assert.equal(apply({ type: 'cancel_special_project' }), 1);
  assert.equal(apply({ type: 'set_target_entity', target_id: null }), 1);

  // Spectator full-map inspection exposes all 2*8 = 16 Gate Guardians and floor(41/2) = 20 Gate Ciphers.
  const specOk = withIn(
    {
      seed: 98765,
      player_name: 'Vanguard',
      player_color: '#74e2f2',
      ai_count: 40,
      map_half_size: 20000,
      star_density: 0.45,
      planet_rarity: 1.0,
      pulsar_count: 10,
      gate_count: 8,
      wall_close_speed: 20,
      years_per_second: 1.0,
    },
    (p, l) => ex.vv_init(p, l, 1),
  );
  assert.equal(specOk, 1);
  const fullMap = readOut(ex.vv_inspect_map(0));
  assert.equal(fullMap.entities.length, 16);
  assert.ok(fullMap.entities.every((e) => e.kind === 'gate_guardian'));
  assert.equal(fullMap.special_projects.filter((p) => p.kind === 'gate_cipher').length, 20);
});
