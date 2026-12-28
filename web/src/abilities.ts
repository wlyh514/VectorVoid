import type { Command, OwnShipView, StaticCatalog, Vec2 } from './protocol.ts';

const ABILITIES = {
  teleport: { facilityKind: 'teleporter', hotkey: 'Q' },
  blackhole: { facilityKind: 'blackhole_generator', hotkey: 'E' },
  torpedo: { facilityKind: 'torpedo_launcher', hotkey: 'M' },
} as const;

export type ActiveAbilityKind = keyof typeof ABILITIES;
export type AbilityTargetMode = 'none' | ActiveAbilityKind;

export interface ActiveAbilityState {
  readonly kind: ActiveAbilityKind;
  readonly hotkey: string;
  readonly status: 'missing' | 'disabled' | 'staffing' | 'cooldown' | 'no_fuel' | 'ready';
  readonly range: number;
  readonly fuelCost: number;
  readonly cooldownRemaining: number;
  readonly cooldownTotal: number;
  readonly duration: number;
}

export function activeAbility(
  ship: OwnShipView,
  catalog: StaticCatalog,
  kind: ActiveAbilityKind,
): ActiveAbilityState {
  const { facilityKind, hotkey } = ABILITIES[kind];
  let installed = false;
  let anyEnabled = false;
  let anyStaffed = false;
  let bestCooldown = Infinity;
  let totalCooldown = 1;
  let range = 0;
  let fuelCost = 0;
  let duration = 0;
  let hasReadyFuel = false;
  let hasReadySlot = false;

  for (let i = 0; i < ship.slots.length; i++) {
    const slot = ship.slots[i]!;
    if (slot.state !== 'active') continue;
    const spec = catalog.blueprints.find((b) => b.id === slot.module.blueprint);
    if (!spec || spec.kind !== facilityKind) continue;
    installed = true;
    const abRange = spec.ability?.range ?? spec.weapon?.range ?? 0;
    const abFuel = spec.ability?.fuel_cost ?? spec.weapon?.fuel_per_shot ?? 0;
    const abCd = spec.ability?.cooldown ?? spec.weapon?.cooldown ?? 1;
    const abDur = spec.ability?.duration ?? 0;
    range = Math.max(range, abRange);
    fuelCost = abFuel;
    totalCooldown = abCd;
    duration = Math.max(duration, abDur);

    if (slot.mode === 'off') continue;
    anyEnabled = true;
    if (slot.workers < 1.0) continue;
    anyStaffed = true;
    const cd = ship.weapon_cooldowns[i] ?? 0;
    if (cd < bestCooldown) bestCooldown = cd;
    if (cd <= 0) {
      hasReadySlot = true;
      if (ship.resources.fuel >= abFuel) {
        hasReadyFuel = true;
      }
    }
  }

  if (!installed) {
    return {
      kind,
      hotkey,
      status: 'missing',
      range,
      fuelCost,
      cooldownRemaining: 0,
      cooldownTotal: totalCooldown,
      duration,
    };
  }
  if (!anyEnabled) {
    return {
      kind,
      hotkey,
      status: 'disabled',
      range,
      fuelCost,
      cooldownRemaining: 0,
      cooldownTotal: totalCooldown,
      duration,
    };
  }
  if (!anyStaffed) {
    return {
      kind,
      hotkey,
      status: 'staffing',
      range,
      fuelCost,
      cooldownRemaining: 0,
      cooldownTotal: totalCooldown,
      duration,
    };
  }
  if (hasReadySlot) {
    return {
      kind,
      hotkey,
      status: hasReadyFuel ? 'ready' : 'no_fuel',
      range,
      fuelCost,
      cooldownRemaining: 0,
      cooldownTotal: totalCooldown,
      duration,
    };
  }
  return {
    kind,
    hotkey,
    status: 'cooldown',
    range,
    fuelCost,
    cooldownRemaining: Number.isFinite(bestCooldown) ? bestCooldown : totalCooldown,
    cooldownTotal: totalCooldown,
    duration,
  };
}

export function computeActiveAbilities(
  ship: OwnShipView,
  catalog: StaticCatalog,
): readonly ActiveAbilityState[] {
  return [
    activeAbility(ship, catalog, 'teleport'),
    activeAbility(ship, catalog, 'blackhole'),
    activeAbility(ship, catalog, 'torpedo'),
  ];
}

/** For a torpedo, one km of chart displacement sets one km/year of initial world velocity. */
export function aimVector(origin: Vec2, cursor: Vec2, limit: number): Vec2 {
  const dx = cursor.x - origin.x;
  const dy = cursor.y - origin.y;
  const distance = Math.hypot(dx, dy);
  const scale = distance > limit ? limit / distance : 1;
  return { x: dx * scale, y: dy * scale };
}

export function targetedAbilityCommand(ability: ActiveAbilityState, origin: Vec2, cursor: Vec2): Command | null {
  const { x, y } = aimVector(origin, cursor, ability.range);
  switch (ability.kind) {
    case 'torpedo':
      return x === 0 && y === 0 ? null : { type: 'launch_torpedo', vx: x, vy: y };
    case 'teleport':
      return { type: 'teleport', x: origin.x + x, y: origin.y + y };
    case 'blackhole':
      return { type: 'spawn_blackhole', x: origin.x + x, y: origin.y + y };
  }
}
