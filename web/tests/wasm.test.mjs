import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

test('vv_wasm.wasm initializes, steps, applies commands, and returns valid PlayerView', async () => {
  const bytes = await readFile(new URL('../public/vv_wasm.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports;

  const readOut = (len) => {
    const ptr = ex.vv_out_ptr();
    return JSON.parse(decoder.decode(new Uint8Array(ex.memory.buffer, ptr, len)));
  };

  const withIn = (obj, fn) => {
    const data = encoder.encode(JSON.stringify(obj));
    const ptr = ex.vv_alloc(data.length);
    try {
      new Uint8Array(ex.memory.buffer, ptr, data.length).set(data);
      return fn(ptr, data.length);
    } finally {
      ex.vv_dealloc(ptr, data.length);
    }
  };

  const catLen = ex.vv_static_catalog();
  const catalog = readOut(catLen);
  assert.equal(catalog.facility_slots, 16);
  assert.ok(catalog.blueprints.length >= 10);
  assert.ok(catalog.techs.length >= 12);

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
    (p, l) => ex.vv_init(p, l),
  );
  assert.equal(ok, 1);

  const v0 = readOut(ex.vv_get_view(0));
  assert.equal(v0.self_ship.slots.length, 16);
  assert.equal(v0.gates.length, 5);
  assert.equal(v0.civs.length, 6);
  assert.equal(v0.map_half_size, 7200);
  assert.equal(v0.years_per_second, 2.0);
  assert.equal(v0.stars.filter((s) => s.is_pulsar).length, 4);

  // Step 10 ticks in starter star orbit -> transitions to locked Orbiting state
  ex.vv_step(10);
  const vOrbit = readOut(ex.vv_get_view(0));
  assert.equal(vOrbit.self_ship.nav_mode, 'orbiting');
  assert.ok(Math.abs(vOrbit.time_years - vOrbit.time) < 1e-6);

  // Issue waypoint route command and step 120 ticks (2 simulation seconds = 2 in-game years)
  const cmdOk = withIn(
    { type: 'set_route', stops: [{ kind: 'waypoint', x: 1000, y: -500 }] },
    (p, l) => ex.vv_apply_command(0, p, l),
  );
  assert.equal(cmdOk, 1);

  ex.vv_step(120);
  const v1 = readOut(ex.vv_get_view(0));
  assert.equal(v1.tick, 130);
  assert.ok(v1.time > 2.1);
  assert.ok(Math.abs(v1.time_years - v1.time) < 1e-6);
  assert.ok(v1.route_preview.points.length >= 4);
  assert.equal(typeof v1.self_ship.rates.flows.fuel_out_facilities, 'number');
  assert.ok(v1.self_ship.rates.flows.fuel_out_facilities > 0);
  assert.ok(v1.self_ship.rates.flows.biomass_out_crew > 0);

  // Changing game speed updates tick clock speed metadata without altering time_years or resource rates
  const speedOk = withIn(
    { type: 'set_game_speed', speed: 0.5 },
    (p, l) => ex.vv_apply_command(0, p, l),
  );
  assert.equal(speedOk, 1);
  const vSlow = readOut(ex.vv_get_view(0));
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
    (p, l) => ex.vv_init(p, l),
  );
  assert.equal(ok30, 1);
  const v30 = readOut(ex.vv_get_view(0));
  assert.equal(v30.civs.length, 31);
  assert.equal(new Set(v30.civs.map((c) => c.name)).size, 31);
});
