import type { GateStatus, StaticCatalog } from './protocol.ts';

export const GATE_MIN_ACTIVE_CREW = 1;

export function gateActivationPercent(
  status: Extract<GateStatus, { state: 'activating' }>,
  catalog: StaticCatalog,
): number {
  // Reserve 100% for the active state, even on the last tick of activation.
  return Math.min(99, Math.floor((status.progress / catalog.gate_activate_time) * 100));
}
