import assert from 'node:assert/strict';
import test from 'node:test';
import { SpecialProjectRewardQueue } from '../src/ui/specialProjectQueue.ts';

const evTech = {
  kind: 'special_project_completed',
  time: 42.5,
  project_kind: 'ancient_data_vault',
  reward: { kind: 'complete_tech', preferred: 'phase_folding' },
};

const evModule = {
  kind: 'special_project_completed',
  time: 88.25,
  project_kind: 'precursor_relic',
  reward: { kind: 'grant_module', blueprint: 'phase_teleporter' },
};

const evResources = {
  kind: 'special_project_completed',
  time: 120.0,
  project_kind: 'bio_sanctuary',
  reward: { kind: 'resources', fuel: 20, biomass: 95, mineral: 20, pop: 18 },
};

test('initial snapshot seeds historical completions without triggering stale popups', () => {
  const queue = new SpecialProjectRewardQueue();

  assert.equal(queue.sync({ shipId: 0, events: [evTech], allowAutoPopup: true }), false);
  assert.equal(queue.current, null);

  // Repeated snapshot with the same historical event still stays closed
  assert.equal(queue.sync({ shipId: 0, events: [evTech], allowAutoPopup: true }), false);
  assert.equal(queue.current, null);

  // A new completion after attach opens the popup
  assert.equal(queue.sync({ shipId: 0, events: [evTech, evModule], allowAutoPopup: true }), true);
  assert.deepEqual(queue.current, evModule);
  assert.equal(queue.remainingCount, 0);
});

test('queues multiple completions in order and advances on dismiss', () => {
  const queue = new SpecialProjectRewardQueue();
  queue.sync({ shipId: 0, events: [], allowAutoPopup: true });

  assert.equal(
    queue.sync({ shipId: 0, events: [evTech, evModule, evResources], allowAutoPopup: true }),
    true,
  );
  assert.deepEqual(queue.current, evTech);
  assert.equal(queue.remainingCount, 2);

  // Deduplicates when subsequent snapshots still carry the same rolling events
  assert.equal(
    queue.sync({ shipId: 0, events: [evTech, evModule, evResources], allowAutoPopup: true }),
    false,
  );
  assert.equal(queue.length, 3);

  assert.equal(queue.dismiss(), true);
  assert.deepEqual(queue.current, evModule);
  assert.equal(queue.remainingCount, 1);

  assert.equal(queue.dismiss(), true);
  assert.deepEqual(queue.current, evResources);
  assert.equal(queue.remainingCount, 0);

  assert.equal(queue.dismiss(), true);
  assert.equal(queue.current, null);
  assert.equal(queue.dismiss(), false);
});

test('suppresses auto-popup in spectator or replay mode while still recording seen events', () => {
  const queue = new SpecialProjectRewardQueue();
  queue.sync({ shipId: 0, events: [], allowAutoPopup: false });

  assert.equal(queue.sync({ shipId: 0, events: [evTech], allowAutoPopup: false }), false);
  assert.equal(queue.current, null);

  // Returning to allowAutoPopup does not retroactively pop events seen while suppressed
  assert.equal(queue.sync({ shipId: 0, events: [evTech], allowAutoPopup: true }), false);
  assert.equal(queue.current, null);

  // Manual show (e.g. clicking an alert bubble) still opens it and deduplicates
  assert.equal(queue.show(evTech), true);
  assert.deepEqual(queue.current, evTech);
  assert.equal(queue.show(evTech), false);
});

test('switching ship perspective clears active queue and re-seeds for the new ship', () => {
  const queue = new SpecialProjectRewardQueue();
  queue.sync({ shipId: 0, events: [], allowAutoPopup: true });
  queue.sync({ shipId: 0, events: [evTech], allowAutoPopup: true });
  assert.deepEqual(queue.current, evTech);

  // Switching to ship 1 clears ship 0's popup and seeds ship 1's existing events
  assert.equal(queue.sync({ shipId: 1, events: [evModule], allowAutoPopup: true }), true);
  assert.equal(queue.current, null);

  // Reset allows re-attaching cleanly to a fresh match on ship 0
  queue.reset();
  queue.sync({ shipId: 0, events: [], allowAutoPopup: true });
  assert.equal(queue.sync({ shipId: 0, events: [evTech], allowAutoPopup: true }), true);
  assert.deepEqual(queue.current, evTech);
});
