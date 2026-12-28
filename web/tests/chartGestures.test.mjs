import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canStepZoomLevel,
  ChartGestureController,
  computeZoomSteps,
  stepZoomLevel,
} from '../src/render/chartGestures.ts';

function touch(pointerId, clientX, clientY) {
  return { pointerId, clientX, clientY, button: 0, pointerType: 'touch', shiftKey: false };
}

test('map +/- scale buttons step through exactly 3 discrete zoom levels', () => {
  const steps = computeZoomSteps(1280, 800, 5600);
  assert.equal(steps.length, 3);
  assert.ok(steps[0] < steps[1] && steps[1] < steps[2]);

  // Starting at the lowest step: 2 clicks of + reach max, further + is a no-op.
  let z = steps[0];
  assert.equal(canStepZoomLevel(z, -1, steps), false);
  assert.equal(canStepZoomLevel(z, 1, steps), true);

  z = stepZoomLevel(z, 1, steps);
  assert.equal(z, steps[1]);
  assert.equal(canStepZoomLevel(z, -1, steps), true);
  assert.equal(canStepZoomLevel(z, 1, steps), true);

  z = stepZoomLevel(z, 1, steps);
  assert.equal(z, steps[2]);
  assert.equal(canStepZoomLevel(z, 1, steps), false);
  assert.equal(stepZoomLevel(z, 1, steps), steps[2]);

  // Stepping back down returns through the exact 3 levels.
  z = stepZoomLevel(z, -1, steps);
  assert.equal(z, steps[1]);
  z = stepZoomLevel(z, -1, steps);
  assert.equal(z, steps[0]);
  assert.equal(stepZoomLevel(z, -1, steps), steps[0]);

  // When pinched past max, clicking + never zooms out; clicking - steps down to top step.
  assert.equal(stepZoomLevel(1.9, 1, steps), 1.9);
  assert.equal(stepZoomLevel(1.9, -1, steps), steps[2]);
});

test('Shift + right click and a stationary touch hold append once without selecting', () => {
  const events = [];
  const ctrl = new ChartGestureController({
    hasView: () => true,
    isNearOwnShip: () => false,
    onWaypointClick: (x, y) => events.push(['append', x, y]),
    onSelectTap: (x, y) => events.push(['tap', x, y]),
    onPanBy: () => {},
  });
  const right = { ...touch(1, 10, 20), pointerType: 'mouse', button: 2, shiftKey: true };
  ctrl.pointerDown(right);
  ctrl.pointerEnd(right, false);
  const down = { ...touch(2, 30, 40), timeStamp: 100 };
  const held = { ...down, timeStamp: 700 };
  ctrl.pointerDown(down);
  ctrl.pointerEnd(held, false);
  ctrl.pointerDown(down);
  ctrl.pointerEnd(held, true);
  ctrl.pointerDown(down);
  ctrl.pointerMove({ ...down, clientX: 60 });
  ctrl.pointerEnd(held, false);
  ctrl.pointerDown(down);
  ctrl.pointerEnd({ ...down, timeStamp: 190 }, false);
  assert.deepEqual(events, [['append', 10, 20], ['append', 30, 40], ['tap', 30, 40]]);
});

test('touch aiming previews during drag and confirms only a single, uncancelled release', () => {
  const events = [];
  const ctrl = new ChartGestureController({
    hasView: () => true,
    isTargeting: () => true,
    isFollowingShip: () => true,
    onHover: (x, y) => events.push(['preview', x, y]),
    onHoverLeave: () => events.push(['clear']),
    onSelectTap: (x, y) => events.push(['fire', x, y]),
  });
  const start = touch(1, 100, 120);
  const end = touch(1, 170, 180);
  ctrl.pointerDown(start);
  ctrl.pointerMove(end);
  assert.deepEqual(events, [['preview', 100, 120], ['preview', 170, 180]]);
  ctrl.pointerEnd(end, false);
  assert.deepEqual(events.slice(2), [['fire', 170, 180], ['clear']]);

  events.length = 0;
  ctrl.pointerDown(start);
  ctrl.pointerEnd(end, true);
  ctrl.pointerDown(start);
  ctrl.pointerDown(touch(2, 130, 140));
  ctrl.pointerEnd(start, false);
  ctrl.pointerEnd(touch(2, 130, 140), false);
  assert.deepEqual(events, [['preview', 100, 120], ['clear'], ['preview', 100, 120], ['clear']]);
});

test('two-finger pinch zooms smoothly around midpoint and never triggers accidental taps', () => {
  const events = [];
  let following = false;
  const ctrl = new ChartGestureController({
    hasView: () => true,
    isNearOwnShip: () => false,
    isFollowingShip: () => following,
    onHover: () => {},
    onHoverLeave: () => {},
    onWaypointClick: () => events.push(['waypoint']),
    onSelectTap: (x, y) => events.push(['tap', x, y]),
    onThrustDrag: () => events.push(['thrust']),
    onPanBy: (dx, dy) => events.push(['pan', dx, dy]),
    onPinchZoom: (factor, ax, ay) => events.push(['zoom', factor, ax, ay]),
  });

  // Two fingers down 100px apart centered at (200, 200)
  assert.equal(ctrl.pointerDown(touch(1, 150, 200)), true);
  assert.equal(ctrl.pointerDown(touch(2, 250, 200)), true);
  assert.equal(ctrl.getMode(), 'pinch');

  // Spread fingers to 200px apart (2x zoom in) centered at (210, 205)
  ctrl.pointerMove(touch(1, 110, 205));
  ctrl.pointerMove(touch(2, 310, 205));

  const zooms = events.filter((e) => e[0] === 'zoom');
  assert.ok(zooms.length >= 2);
  const netFactor = zooms.reduce((acc, e) => acc * e[1], 1);
  assert.ok(Math.abs(netFactor - 2.0) < 1e-6);

  // Lift first finger -> transitions cleanly to pan without firing a tap
  ctrl.pointerEnd(touch(1, 110, 205), false);
  assert.equal(ctrl.getMode(), 'pan');
  ctrl.pointerMove(touch(2, 325, 220));
  ctrl.pointerEnd(touch(2, 325, 220), false);
  assert.equal(ctrl.getMode(), 'none');
  assert.equal(events.filter((e) => e[0] === 'tap').length, 0);

  // Pinching while following ship keeps follow intact until midpoint drags noticeably
  following = true;
  events.length = 0;
  ctrl.pointerDown(touch(10, 150, 200));
  ctrl.pointerDown(touch(11, 250, 200));
  ctrl.pointerMove(touch(10, 125, 200));
  ctrl.pointerMove(touch(11, 275, 200));
  assert.equal(events.filter((e) => e[0] === 'pan').length, 0);
  const netZoom2 = events.filter((e) => e[0] === 'zoom').reduce((acc, e) => acc * e[1], 1);
  assert.ok(Math.abs(netZoom2 - 1.5) < 1e-6);
  ctrl.pointerEnd(touch(10, 125, 200), true);
  ctrl.pointerEnd(touch(11, 275, 200), true);
  assert.equal(ctrl.getMode(), 'none');
});
