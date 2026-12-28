import assert from 'node:assert/strict';
import test from 'node:test';
import { activeAbility, targetedAbilityCommand } from '../src/abilities.ts';

const origin = { x: 1360, y: -480 };
const launcher = { state: 'active', module: { blueprint: 'torpedo_launcher' }, mode: 'normal', workers: 1 };
const catalog = { blueprints: [{
  id: 'torpedo_launcher', kind: 'torpedo_launcher', weapon: { range: 240, cooldown: 9, fuel_per_shot: 2 },
}] };
const ship = { slots: [launcher], resources: { fuel: 2 }, weapon_cooldowns: [0] };

test('torpedo aim sets world velocity, preserving short vectors and capping diagonal speed', () => {
  const ability = activeAbility(ship, catalog, 'torpedo');
  assert.deepEqual(targetedAbilityCommand(ability, origin, { x: 1350, y: -452 }), {
    type: 'launch_torpedo', vx: -10, vy: 28,
  });
  assert.deepEqual(targetedAbilityCommand(ability, origin, { x: 1660, y: -880 }), {
    type: 'launch_torpedo', vx: 144, vy: -192,
  });
  assert.equal(targetedAbilityCommand(ability, origin, origin), null);
});

test('only a staffed launcher with enough fuel and no cooldown can be aimed', () => {
  const status = (overrides) => activeAbility({ ...ship, ...overrides }, catalog, 'torpedo').status;
  assert.equal(status({ slots: [{ ...launcher, mode: 'off' }] }), 'disabled');
  assert.equal(status({ slots: [{ ...launcher, workers: 0.9 }] }), 'staffing');
  assert.equal(status({ resources: { fuel: 1.9 } }), 'no_fuel');
  assert.equal(status({ weapon_cooldowns: [0.005] }), 'cooldown');
  assert.equal(status({ slots: [launcher, launcher], weapon_cooldowns: [3, 0] }), 'ready');
});

test('point abilities still use chart positions rather than launch vectors', () => {
  const cursor = { x: 1360, y: -200 };
  for (const [kind, type] of [['teleport', 'teleport'], ['blackhole', 'spawn_blackhole']]) {
    assert.deepEqual(targetedAbilityCommand({ kind, range: 100 }, origin, cursor), {
      type, x: 1360, y: -380,
    });
  }
});
