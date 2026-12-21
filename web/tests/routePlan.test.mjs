import assert from 'node:assert/strict';
import test from 'node:test';
import { routePlan } from '../src/ui/routePlan.ts';

test('a flyby splits continuous cruise at the handoff without inventing a braking maneuver', () => {
  const samples = [
    { elapsed: 0, stop: 0, vx: 0, vy: 0 },
    { elapsed: 1, stop: 0, vx: -40, vy: 0 },
    { elapsed: 1.5, stop: 0, vx: -40, vy: 0.5 },
    { elapsed: 2, stop: 1, vx: -40, vy: -0.5 },
    { elapsed: 2.25, stop: 1, vx: -40, vy: 0 },
    { elapsed: 3.5, stop: 1, vx: 0, vy: -40 },
    { elapsed: 4.5, stop: 1, vx: 0, vy: 0 },
  ];
  const { segments, arrivals } = routePlan(samples);
  assert.deepEqual(segments, [
    { kind: 'accelerate', first: 0, last: 1 },
    { kind: 'cruise', first: 1, last: 3 },
    { kind: 'cruise', first: 3, last: 4 },
    { kind: 'turn', first: 4, last: 5 },
    { kind: 'decelerate', first: 5, last: 6 },
  ]);
  assert.deepEqual(arrivals, [{ elapsed: 2, lane: 0 }]);
});

test('nearby handoffs stack at their actual times; later drift does not move the final marker', () => {
  const plan = routePlan([0, 1, 1.05, 8, 20].map((elapsed, i) => ({
    elapsed, stop: Math.min(i, 3), vx: 12, vy: 0,
  })));
  assert.deepEqual(plan.arrivals, [
    { elapsed: 1, lane: 0 },
    { elapsed: 1.05, lane: 1 },
    { elapsed: 8, lane: 0 },
  ]);
  assert.equal(plan.duration, 20);
  assert.deepEqual(plan.segments.at(-1), { kind: 'cruise', first: 3, last: 4 });
});

test('a stationary forecast ending before handoff has no predicted arrival', () => {
  const hold = { elapsed: 0, stop: 0, vx: 0, vy: 0 };
  assert.deepEqual(routePlan([hold, { ...hold, elapsed: 12 }]).arrivals, []);
  assert.deepEqual(routePlan([hold, hold]).segments, []);
});
