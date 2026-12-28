import assert from 'node:assert/strict';
import test from 'node:test';
import { RenderInterpolator } from '../src/render/interpolation.ts';

const at = (id, x, y = 0) => ({ id, pos: Object.freeze({ x, y }) });
const ship = (id, x, heading = 0) => ({ ...at(id, x), heading, hp: 100, alive: true });
const planet = (id, x, currently_visible = true) => ({ ...at(id, x), currently_visible });
const walls = (inset = 0) => ({ min_x: inset, min_y: inset, max_x: 200 - inset, max_y: 200 - inset, active: true });
const view = (tick, x, overrides = {}) => Object.freeze({
  tick, time: tick / 60, match_state: { phase: 'running' }, self_ship: Object.freeze(ship(0, x)),
  planets: [], contacts: [], torpedoes: [], debris: [], walls: walls(), ...overrides,
});

function pair(previous, latest, receivedAt = 50) {
  const motion = new RenderInterpolator();
  motion.push(previous, 0);
  motion.push(latest, receivedAt);
  return motion;
}

test('blends chart motion and keeps gameplay data authoritative without mutating publications', () => {
  const previous = view(6, 0, {
    contacts: [ship(1, 10)], planets: [planet(2, 20)], debris: [at(4, 40)],
    torpedoes: [{ ...at(3, 30, 5), vel: { x: 200, y: 80 } }],
    walls: walls(4),
  });
  const latest = view(9, 10, {
    self_ship: Object.freeze({ ...ship(0, 10), hp: 73, vel: { x: 210, y: 0 } }),
    contacts: [Object.freeze({ ...ship(1, 20), hp: 37 })], planets: [planet(2, 30)],
    torpedoes: [{ ...at(3, 40, 9), vel: { x: 201, y: 78 } }], debris: [{ ...at(4, 50), salvage_progress: 0.4 }],
    walls: Object.freeze(walls(6)), tracers: [{ id: 5 }], route_preview: { points: [10, 0, 100, 60] },
    events: [{ kind: 'under_attack' }],
  });
  const motion = pair(previous, latest);
  assert.equal(motion.sample(49).self_ship.pos.x, 0);
  const frame = motion.sample(75);
  assert.equal(frame.self_ship.pos.x, 5);
  assert.equal(frame.contacts[0].pos.x, 15);
  assert.equal(frame.planets[0].pos.x, 25);
  assert.deepEqual(frame.torpedoes[0].pos, { x: 35, y: 7 });
  assert.equal(frame.debris[0].pos.x, 45);
  assert.deepEqual(frame.walls, walls(5));
  assert.equal(frame.tick, latest.tick);
  assert.equal(frame.time, latest.time);
  assert.equal(frame.self_ship.hp, 73);
  assert.equal(frame.self_ship.vel.x, 210);
  assert.equal(frame.contacts[0].hp, 37);
  assert.deepEqual(frame.torpedoes[0].vel, { x: 201, y: 78 });
  assert.equal(frame.debris[0].salvage_progress, 0.4);
  assert.equal(frame.tracers, latest.tracers);
  assert.equal(frame.events, latest.events);
  assert.equal(frame.route_preview, latest.route_preview);
  assert.equal(previous.self_ship.pos.x, 0);
  assert.equal(latest.self_ship.pos.x, 10);
  assert.equal(motion.sample(100).self_ship.pos.x, 10);
  assert.equal(motion.sample(120).self_ship.pos.x, 10);
});

test('turns ships by the short arc across ±π even when they do not translate', () => {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const previous = view(3, 0, { self_ship: ship(0, 0, radians(170)), contacts: [ship(1, 5, radians(-170))] });
  const latest = view(6, 0, { self_ship: ship(0, 0, radians(-170)), contacts: [ship(1, 5, radians(170))] });
  const motion = pair(previous, latest);
  const frame = motion.sample(75);
  assert.ok(Math.abs(frame.self_ship.heading - Math.PI) < 1e-10);
  assert.ok(Math.abs(frame.contacts[0].heading + Math.PI) < 1e-10);
  assert.equal(motion.sample(100).self_ship.heading, latest.self_ship.heading);
});

test('renders latest visibility and order, interpolating only entities present at both endpoints', () => {
  const previous = view(3, 0, {
    contacts: [ship(1, 10), ship(2, 20), ship(3, 30)],
    planets: [planet(11, 10), planet(12, 20, false), planet(13, 30, false)],
    torpedoes: [at(4, 40)], debris: [at(5, 50)],
  });
  const latest = view(6, 5, {
    contacts: [ship(3, 35), ship(9, 90), ship(2, 24)],
    planets: [planet(11, 15, false), planet(12, 25), planet(13, 35, false), planet(15, 55)],
    torpedoes: [], debris: [at(6, 60)],
  });
  const frame = pair(previous, latest).sample(75);
  assert.deepEqual(frame.contacts.map((c) => [c.id, c.pos.x]), [[3, 32.5], [9, 90], [2, 22]]);
  assert.deepEqual(frame.planets.map((p) => [p.id, p.pos.x, p.currently_visible]), [
    [11, 15, false], [12, 25, true], [13, 32.5, false], [15, 55, true],
  ]);
  assert.deepEqual(frame.torpedoes, []);
  assert.deepEqual(frame.debris.map((d) => [d.id, d.pos.x]), [[6, 60]]);
});

test('an early publication continues from the current displayed pose, even across a reorder', () => {
  const motion = pair(view(3, 0, { contacts: [ship(1, 0), ship(2, 20)] }),
    view(6, 10, { contacts: [ship(1, 10), ship(2, 30)] }));
  motion.push(view(8, 20, { contacts: [ship(2, 40), ship(1, 20)] }), 75);
  const start = motion.sample(75);
  assert.equal(start.self_ship.pos.x, 5);
  assert.deepEqual(start.contacts.map((c) => [c.id, c.pos.x]), [[2, 25], [1, 5]]);
  const middle = motion.sample(100);
  assert.equal(middle.self_ship.pos.x, 12.5);
  assert.deepEqual(middle.contacts.map((c) => [c.id, c.pos.x]), [[2, 32.5], [1, 12.5]]);
  assert.equal(motion.sample(125).self_ship.pos.x, 20);
});

for (const [name, tick, receivedAt] of [
  ['a skipped simulation interval', 12, 50],
  ['a delayed publication', 9, 150],
  ['a repeated tick', 6, 50],
  ['a backwards tick', 2, 50],
]) {
  test(`snaps on ${name}`, () => {
    const previous = view(6, 8);
    const latest = view(tick, 20);
    const frame = pair(previous, latest, receivedAt).sample(receivedAt + 1);
    assert.equal(frame.self_ship.pos.x, 20);
  });
}

test('reset drops an active blend even if the new stream starts at the next tick', () => {
  const motion = pair(view(3, 0), view(6, 10));
  assert.equal(motion.sample(75).self_ship.pos.x, 5);
  motion.reset();
  assert.equal(motion.sample(75), null);
  motion.push(view(9, 20), 80);
  assert.equal(motion.sample(81).self_ship.pos.x, 20);
  motion.push(view(12, 30), 130);
  assert.equal(motion.sample(155).self_ship.pos.x, 25);
});

test('phase changes snap immediately on both pause and resume', () => {
  const motion = pair(view(3, 0), view(6, 10));
  const paused = view(6, 10, { match_state: { phase: 'paused' } });
  motion.push(paused, 75);
  assert.equal(motion.sample(75).self_ship.pos.x, 10);
  assert.equal(motion.sample(75).match_state.phase, 'paused');
  motion.push(view(9, 20), 125);
  assert.equal(motion.sample(125).self_ship.pos.x, 20);
  motion.push(view(12, 30), 175);
  assert.equal(motion.sample(200).self_ship.pos.x, 25);
});

test('snaps large jumps without interrupting ordinary motion of unrelated bodies', () => {
  const previous = view(3, 0, { contacts: [ship(3, 0)], torpedoes: [at(4, 10)] });
  const latest = view(6, 800, { contacts: [ship(3, 850, Math.PI)], torpedoes: [at(4, 20)] });
  const frame = pair(previous, latest).sample(75);
  assert.equal(frame.self_ship.pos.x, 800);
  assert.equal(frame.contacts[0].pos.x, 850);
  assert.equal(frame.contacts[0].heading, Math.PI);
  assert.equal(frame.torpedoes[0].pos.x, 15);
});

test('switching ships does not inherit the old ship’s motion', () => {
  const previous = view(3, 0);
  const latest = view(6, 5, { self_ship: ship(2, 5, 1) });
  const frame = pair(previous, latest).sample(75);
  assert.equal(frame.self_ship.id, 2);
  assert.equal(frame.self_ship.pos.x, 5);
  assert.equal(frame.self_ship.heading, 1);
});
