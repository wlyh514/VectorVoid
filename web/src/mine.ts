import { t } from './i18n/index.ts';
import type { Command, PlayerView, StaticCatalog } from './protocol.ts';

type Ship = PlayerView['self_ship'];

export function mineStatus(ship: Ship, catalog: StaticCatalog): 'missing' | 'blocked' | 'ready' {
  let installed = false;
  for (const [i, slot] of ship.slots.entries()) {
    if (slot.state !== 'active' || slot.module.blueprint !== 'mine_launcher') continue;
    installed = true;
    if (slot.mode === 'off' || slot.workers < 1.0 || (ship.weapon_cooldowns[i] ?? 0) > 0) continue;
    const weapon = catalog.blueprints.find(bp => bp.id === slot.module.blueprint)?.weapon;
    if (weapon && ship.resources.fuel >= weapon.fuel_per_shot) return 'ready';
  }
  return installed ? 'blocked' : 'missing';
}

export function updateMineButton(button: HTMLButtonElement, ship: Ship, catalog: StaticCatalog, readOnly: boolean): void {
  const status = readOnly ? 'missing' : mineStatus(ship, catalog);
  button.hidden = status === 'missing';
  button.disabled = status !== 'ready';
  button.title = status === 'ready' ? t('action.deploy_mine') : t('combat.mine_recharging');
  button.setAttribute('aria-label', t('action.deploy_mine'));
}

export function deployMine(ship: Ship): Command {
  const h = ship.heading + Math.PI;
  return { type: 'deploy_mine', dir_x: Math.cos(h), dir_y: Math.sin(h) };
}
