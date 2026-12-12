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
    { seed: 42071, player_name: 'Vanguard', player_color: '#74e2f2', ai_count: 5 },
    (p, l) => ex.vv_init(p, l),
  );
  assert.equal(ok, 1);

  const v0 = readOut(ex.vv_get_view(0));
  assert.equal(v0.self_ship.slots.length, 16);
  assert.equal(v0.gates.length, 4);
  assert.equal(v0.civs.length, 6);
  assert.ok(v0.stars.some((s) => s.is_pulsar));

  // Issue waypoint route command and step 120 ticks (2 seconds)
  const cmdOk = withIn(
    { type: 'push_route_stop', stop: { kind: 'waypoint', x: 1000, y: -500 } },
    (p, l) => ex.vv_apply_command(0, p, l),
  );
  assert.equal(cmdOk, 1);

  ex.vv_step(120);
  const v1 = readOut(ex.vv_get_view(0));
  assert.equal(v1.tick, 120);
  assert.ok(v1.time > 1.9);
  assert.ok(v1.route_preview.points.length >= 4);
  assert.equal(typeof v1.self_ship.rates.flows.fuel_out_facilities, 'number');
  assert.ok(v1.self_ship.rates.flows.fuel_out_facilities > 0);
  assert.ok(v1.self_ship.rates.flows.biomass_out_crew > 0);
});
