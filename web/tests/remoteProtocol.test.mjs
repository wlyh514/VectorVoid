import assert from 'node:assert/strict';
import test from 'node:test';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { applyViewPatch, fromPlayerView } from '../src/kernel/remoteProtocol.ts';
import { PlayerViewSchema, ViewPatchSchema } from '../src/kernel/wire_pb.ts';

const ship = {
  id: 12, name: 'Pilot', color: '#777', pos: { x: 8 }, vel: {}, thrust: {}, gravity: {}, drivePenalty: {}, netAccel: {},
  resources: { fuel: 2 }, caps: { fuel: 100 }, rates: { flows: {} }, hp: 5, alive: true, deathReason: 1,
  slots: [{ state: { case: 'empty', value: {} } }], weaponCooldowns: [2], inventory: [{ itemId: 7 }],
  autoEquip: true,
  factoryQueue: [{ kind: { case: 'build', value: { blueprint: 0 } } }], techProgress: [1], activeProjects: [0], navMode: 1,
  route: [{ kind: { case: 'waypoint', value: { x: 3 } } }], targetShip: 8,
};
const view = (init = {}) => fromPlayerView(create(PlayerViewSchema, {
  matchState: { phase: { case: 'running', value: {} } }, walls: {}, selfShip: ship, routePreview: {}, ...init,
}));
const patch = (view, init) => applyViewPatch(view, fromBinary(ViewPatchSchema, toBinary(ViewPatchSchema, create(ViewPatchSchema, init))));

test('ship deltas preserve omitted fields and apply zero, false, null, and empty lists', () => {
  const before = view();
  const after = patch(before, { selfShip: {
    pos: {}, resources: {}, hp: 0, alive: false, deathReason: {}, name: '',
    autoEquip: false,
    slots: {}, weaponCooldowns: {}, inventory: {}, factoryQueue: {}, techProgress: {},
    activeProjects: {}, navMode: 0, route: {}, targetShip: { value: 0 },
  } });
  const expected = view({ selfShip: {
    ...ship, pos: {}, resources: {}, hp: 0, alive: false, deathReason: undefined, name: '',
    autoEquip: false,
    slots: [], weaponCooldowns: [], inventory: [], factoryQueue: [], techProgress: [],
    activeProjects: [], navMode: 0, route: [], targetShip: 0,
  } });
  assert.equal(before.self_ship.auto_equip, true);
  assert.equal(after.self_ship.auto_equip, false);
  assert.deepEqual(after, expected);
  assert.deepEqual(before, view());
  const next = patch(after, { selfShip: { targetShip: {}, deathReason: { value: 0 } } });
  assert.equal(next.self_ship.target_ship, null);
  assert.equal(next.self_ship.death_reason, 'hull_destroyed');
});

test('torpedo snapshots and deltas distinguish zero velocity from missing velocity', () => {
  const torpedo = { id: 4, owner: 0, isFriendly: true, pos: { x: 15, y: -2 }, vel: { x: -12.5, y: 4 } };
  const before = view({ torpedoes: [torpedo] });
  const stopped = patch(before, { torpedoes: { upserts: [{ ...torpedo, vel: {} }] } });
  assert.deepEqual(before.torpedoes, [{
    id: 4, owner: 0, is_friendly: true, pos: { x: 15, y: -2 }, vel: { x: -12.5, y: 4 },
  }]);
  assert.deepEqual(stopped.torpedoes[0].vel, { x: 0, y: 0 });
  assert.throws(() => patch(before, { torpedoes: { upserts: [{ id: 4, pos: {} }] } }), /torpedo velocity/);
  const detonated = patch(stopped, { torpedoes: { removals: [4], order: {} } });
  assert.deepEqual(detonated.torpedoes, []);
});

test('planet and contact deltas preserve static data across movement and visibility changes', () => {
  const planet = { id: 5, starId: 6, name: 'Ringed world', kind: 2, pos: { x: 40 }, radius: 3, orbitRange: 40, seed: 90, currentlyVisible: true };
  const scout = { id: 0, name: 'Scout', color: '#fff', pos: { x: 1 }, vel: { y: 1 }, exposedByPulsar: true };
  const lost = { id: 2, name: 'Lost', pos: {}, vel: {} };
  const escort = { id: 9, name: 'Escort', pos: {}, vel: {} };
  const before = view({ planets: [planet], contacts: [scout, lost, escort] });
  const moving = patch(before, {
    planets: { updates: [{ id: 5, pos: {}, currentlyVisible: false }] },
    contacts: { updates: [{ id: 0, pos: {}, exposedByPulsar: false }] },
  });
  const movedScout = { ...scout, pos: {}, exposedByPulsar: false };
  const movedPlanet = { ...planet, pos: {}, currentlyVisible: false };
  assert.deepEqual(moving, view({ planets: [movedPlanet], contacts: [movedScout, lost, escort] }));

  const arriving = { ...lost, id: 1, name: 'Arriving' };
  const reordered = patch(moving, { contacts: {
    upserts: [arriving], updates: [{ id: 0, heading: 1 }], removals: [2], order: { ids: [9, 1, 0] },
  } });
  assert.deepEqual(reordered, view({ planets: [movedPlanet], contacts: [escort, arriving, { ...movedScout, heading: 1 }] }));
  assert.deepEqual(before, view({ planets: [planet], contacts: [scout, lost, escort] }));
});
