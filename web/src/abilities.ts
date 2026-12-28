import { deployMine } from './mine.ts';
import type { Command, FacilityKind, OwnShipView, StaticCatalog } from './protocol.ts';

export type ActiveAbilityKind = 'teleport' | 'blackhole' | 'mine';

export type AbilityTargetMode = 'none' | 'teleport' | 'blackhole';

export interface ActiveAbilityState {
  readonly kind: ActiveAbilityKind;
  readonly hotkey: string;
  readonly status: 'missing' | 'disabled' | 'staffing' | 'cooldown' | 'no_fuel' | 'ready';
  readonly range: number;
  readonly fuelCost: number;
  readonly cooldownRemaining: number;
  readonly cooldownTotal: number;
}

function inspectFacilityAbility(
  ship: OwnShipView,
  catalog: StaticCatalog,
  facilityKind: FacilityKind,
  kind: ActiveAbilityKind,
  hotkey: string,
): ActiveAbilityState {
  let installed = false;
  let anyEnabled = false;
  let anyStaffed = false;
  let bestCooldown = Infinity;
  let totalCooldown = 1;
  let range = 0;
  let fuelCost = 0;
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
    range = Math.max(range, abRange);
    fuelCost = abFuel;
    totalCooldown = abCd;

    if (slot.mode === 'off') continue;
    anyEnabled = true;
    if (slot.workers < 1.0) continue;
    anyStaffed = true;
    const cd = ship.weapon_cooldowns[i] ?? 0;
    if (cd < bestCooldown) bestCooldown = cd;
    if (cd <= 0.01) {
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
  };
}

export function computeActiveAbilities(
  ship: OwnShipView,
  catalog: StaticCatalog,
): readonly ActiveAbilityState[] {
  return [
    inspectFacilityAbility(ship, catalog, 'teleporter', 'teleport', 'Q'),
    inspectFacilityAbility(ship, catalog, 'blackhole_generator', 'blackhole', 'E'),
    inspectFacilityAbility(ship, catalog, 'mine_launcher', 'mine', 'M'),
  ];
}

export function buildMineCommand(ship: OwnShipView): Command {
  return deployMine(ship);
}
