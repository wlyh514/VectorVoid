import assert from 'node:assert/strict';
import test from 'node:test';
import { MovementTraceMemory } from '../src/render/movementTrace.ts';

function makeView({ tick, time, selfPos, contacts = [], shipId = 0, starSeed = 101 }) {
  return {
    tick,
    time,
    time_years: time,
    years_per_second: 1,
    map_half_size: 5600,
    match_state: { phase: 'running' },
    self_ship: {
      id: shipId,
      name: 'Vanguard',
      color: '#74e2f2',
      pos: selfPos,
      alive: true,
      extracted: false,
    },
    stars: [{ id: 0, seed: starSeed }],
    contacts,
  };
}

test('records own ship and observed rival traces, splits across fog gaps, and resets on new match', () => {
  const mem = new MovementTraceMemory();

  // Tick 1: self at (0,0), rival 1 observed at (100, 0)
  mem.sync(
    makeView({
      tick: 1,
      time: 0.1,
      selfPos: { x: 0, y: 0 },
      contacts: [{ id: 1, name: 'Rival A', color: '#f47272', pos: { x: 100, y: 0 } }],
    }),
  );
  // Tick 20: self moved 30km, rival moved 30km -> appends to existing segments
  mem.sync(
    makeView({
      tick: 20,
      time: 0.5,
      selfPos: { x: 30, y: 0 },
      contacts: [{ id: 1, name: 'Rival A', color: '#f47272', pos: { x: 130, y: 10 } }],
    }),
  );

  const selfTrace = mem.getTrace(0);
  const rivalTrace = mem.getTrace(1);
  assert.equal(selfTrace?.segments.length, 1);
  assert.equal(selfTrace?.segments[0].points.length, 2);
  assert.equal(rivalTrace?.segments.length, 1);
  assert.equal(rivalTrace?.segments[0].points.length, 2);

  // Tick 40: rival leaves sensor vision -> observed historical trace is preserved!
  mem.sync(makeView({ tick: 40, time: 1.0, selfPos: { x: 60, y: 0 }, contacts: [] }));
  assert.equal(mem.getTrace(1)?.segments.length, 1);
  assert.equal(mem.getTrace(1)?.segments[0].points.length, 2);

  // Tick 120: rival re-enters sensor vision elsewhere -> starts a NEW segment (no fake line across fog!)
  mem.sync(
    makeView({
      tick: 120,
      time: 3.0,
      selfPos: { x: 90, y: 0 },
      contacts: [{ id: 1, name: 'Rival A', color: '#f47272', pos: { x: 500, y: 300 } }],
    }),
  );
  mem.sync(
    makeView({
      tick: 140,
      time: 3.4,
      selfPos: { x: 120, y: 0 },
      contacts: [{ id: 1, name: 'Rival A', color: '#f47272', pos: { x: 530, y: 310 } }],
    }),
  );
  assert.equal(mem.getTrace(1)?.segments.length, 2);
  assert.equal(mem.getTrace(1)?.segments[1].points.length, 2);

  // Match reset (tick rewind / new seed) clears old traces automatically.
  const didReset = mem.sync(
    makeView({ tick: 1, time: 0.02, selfPos: { x: -200, y: 50 }, contacts: [], starSeed: 999 }),
  );
  assert.equal(didReset, true);
  assert.equal(mem.getTrace(1), undefined);
  assert.equal(mem.getTrace(0)?.segments.length, 1);
  assert.equal(mem.getTrace(0)?.segments[0].points.length, 1);
});

test('hydrates multi-segment traces and preserves all paths when switching map channel focus', () => {
  const mem = new MovementTraceMemory();
  const baseView = {
    ...makeView({
      tick: 300,
      time: 5.0,
      selfPos: { x: 100, y: 0 },
      contacts: [{ id: 1, name: 'Khorne', color: '#f47272', pos: { x: -200, y: 50 } }],
    }),
    civs: [
      { id: 0, name: 'Vanguard', color: '#74e2f2', alive: true, extracted: false, is_self: true },
      { id: 1, name: 'Khorne', color: '#f47272', alive: true, extracted: false, is_self: false },
    ],
  };

  mem.hydrate(
    baseView,
    [
      {
        id: 0,
        is_self: true,
        segments: [{ points: [{ x: 0, y: 0, time: 0 }, { x: 100, y: 0, time: 5 }] }],
        last_observed_tick: 300,
        last_observed_time: 5,
      },
      {
        id: 1,
        is_self: false,
        segments: [{ points: [{ x: -300, y: 50, time: 0 }, { x: -200, y: 50, time: 5 }] }],
        last_observed_tick: 300,
        last_observed_time: 5,
      },
    ],
    true,
  );
  assert.equal(mem.getTrace(0)?.isSelf, true);
  assert.equal(mem.getTrace(1)?.isSelf, false);
  assert.equal(mem.getTrace(1)?.name, 'Khorne');

  // Focusing civ 1 in Full Galaxy mode keeps both traces unbroken and flips isSelf to civ 1.
  const focusedView = {
    ...makeView({
      tick: 300,
      time: 5.0,
      shipId: 1,
      selfPos: { x: -200, y: 50 },
      contacts: [{ id: 0, name: 'Vanguard', color: '#74e2f2', pos: { x: 100, y: 0 } }],
    }),
    civs: baseView.civs,
  };
  const didReset = mem.sync(focusedView, true);
  assert.equal(didReset, false);
  assert.equal(mem.getTrace(0)?.isSelf, false);
  assert.equal(mem.getTrace(1)?.isSelf, true);
  assert.equal(mem.getTrace(0)?.segments[0].points.length, 2);
  assert.equal(mem.getTrace(1)?.segments[0].points.length, 2);
});
