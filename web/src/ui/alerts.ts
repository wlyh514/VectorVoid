import { GATE_MIN_ACTIVE_CREW, gateActivationPercent } from '../gateActivation.ts';
import { formatSpecialReward, t, tBlueprint, tSpecialProject, tTech } from '../i18n/index.ts';
import type { GameEvent, PlayerView, StaticCatalog, TechId, TechSpec } from '../protocol.ts';
import { patchHtml } from './domPatch.ts';
import { ti, type TablerIconName } from './icons.ts';
import type { WindowId } from './panels.ts';
import type { ResourceFocus } from './resourceCharts.ts';
import { formatResourceTextPlain, renderResourceTextHtml } from './resourceIcons.ts';
import type { SpecialProjectCompletedEvent } from './specialProjectQueue.ts';

export type AlertTone = 'danger' | 'warn' | 'info' | 'pulsar' | 'good';

export type AlertAction =
  | { readonly kind: 'open-window'; readonly windowId: WindowId }
  | { readonly kind: 'open-resources'; readonly focus: ResourceFocus }
  | { readonly kind: 'inspect-gate'; readonly gateId: number }
  | { readonly kind: 'focus-contact'; readonly shipId: number }
  | { readonly kind: 'focus-entity'; readonly entityId: number }
  | { readonly kind: 'open-nav-center' }
  | { readonly kind: 'open-special-project-reward'; readonly event: SpecialProjectCompletedEvent };

export interface AlertBubble {
  readonly id: string;
  readonly tone: AlertTone;
  readonly icon: TablerIconName;
  readonly iconColor: string;
  readonly badge: string | null;
  readonly caption?: string;
  readonly title: string;
  readonly desc: string;
  readonly action: AlertAction;
  readonly urgent: boolean;
}

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function hasTech(mask: number, tech: TechId, catalog: StaticCatalog): boolean {
  const idx = catalog.techs.findIndex((item) => item.id === tech);
  return idx >= 0 && (mask & (1 << idx)) !== 0;
}

function canResearchTech(mask: number, spec: TechSpec, catalog: StaticCatalog): boolean {
  if (!spec.researchable) return false;
  if (hasTech(mask, spec.id, catalog)) return false;
  if (spec.prereq_a && !hasTech(mask, spec.prereq_a, catalog)) return false;
  if (spec.prereq_b && !hasTech(mask, spec.prereq_b, catalog)) return false;
  return true;
}

/**
 * Evaluates live `PlayerView` + `StaticCatalog` and returns prioritized
 * Stellaris-style notification bubbles for events requiring player attention.
 */
export function computeAlerts(view: PlayerView, catalog: StaticCatalog): AlertBubble[] {
  const s = view.self_ship;
  if (!s.alive || s.extracted) return [];

  const alerts: AlertBubble[] = [];

  // Each new hit report can surface again even if its predecessor was dismissed.
  let recentAttack: Extract<GameEvent, { kind: 'under_attack' }> | undefined;
  for (let i = view.events.length - 1; i >= 0; i--) {
    const ev = view.events[i]!;
    if (view.time - ev.time > 10) break;
    if (ev.kind === 'under_attack') {
      recentAttack = ev;
      break;
    }
  }
  if (recentAttack) {
    const attacker = view.contacts.find((c) => c.name === recentAttack.attacker_name);
    const attackerEntity = !attacker
      ? (view.entities ?? []).find((e) => e.name === recentAttack.attacker_name)
      : undefined;
    alerts.push({
      id: `under-attack-${recentAttack.time}`,
      tone: 'danger',
      icon: 'bolt',
      iconColor: '#ff7b82',
      badge: null,
      caption: t('alert.under_attack_short'),
      title: t('alert.under_attack_title'),
      desc: t('alert.under_attack_desc', { attacker: recentAttack.attacker_name }),
      action: attacker
        ? { kind: 'focus-contact', shipId: attacker.id }
        : attackerEntity
          ? { kind: 'focus-entity', entityId: attackerEntity.id }
          : { kind: 'open-window', windowId: 'combat' },
      urgent: true,
    });
  }

  // Show the gate we are working on; otherwise track the furthest visible charge.
  let raceGate: PlayerView['gates'][number] | undefined;
  let raceStatus: Extract<NonNullable<PlayerView['gates'][number]['status']>, { state: 'activating' }> | undefined;
  for (const gate of view.gates) {
    const status = gate.status;
    if (status?.state !== 'activating') continue;
    if (!raceStatus || (status.by_ship === s.id && raceStatus.by_ship !== s.id)
        || ((status.by_ship === s.id) === (raceStatus.by_ship === s.id) && status.progress > raceStatus.progress)) {
      raceGate = gate;
      raceStatus = status;
    }
  }
  if (raceGate && raceStatus) {
    const own = raceStatus.by_ship === s.id;
    const pct = gateActivationPercent(raceStatus, catalog);
    const title = t(own ? 'alert.gate_own_title' : 'alert.gate_rival_title');
    alerts.push({
      id: `gate-race-${raceGate.id}-${raceStatus.by_ship}`,
      tone: own ? 'info' : 'warn',
      icon: 'aperture',
      iconColor: own ? '#74e2f2' : '#f7be7c',
      badge: null,
      caption: t(own ? 'alert.gate_own_short' : 'alert.gate_rival_short', { pct }),
      title,
      desc: t('alert.gate_race_desc', { gate: raceGate.name, pct }),
      action: { kind: 'inspect-gate', gateId: raceGate.id },
      urgent: false,
    });
  }

  // 2. Critical hull
  const hullPct = Math.round((s.hp / Math.max(1, s.max_hp)) * 100);
  if (hullPct < 35) {
    alerts.push({
      id: 'critical-hull',
      tone: 'danger',
      icon: 'shield-half',
      iconColor: '#ff7b82',
      badge: `${hullPct}%`,
      title: t('alert.hull_title'),
      desc: t('alert.hull_desc', { pct: hullPct }),
      action: { kind: 'open-window', windowId: 'combat' },
      urgent: true,
    });
  }

  // 3. Void Wall proximity / damage
  const wallDist = Math.min(
    s.pos.x - view.walls.min_x,
    view.walls.max_x - s.pos.x,
    s.pos.y - view.walls.min_y,
    view.walls.max_y - s.pos.y,
  );
  if (s.taking_wall_damage || (view.walls.active && wallDist < 420)) {
    alerts.push({
      id: 'wall-hazard',
      tone: 'danger',
      icon: 'barrier-block',
      iconColor: '#ff7b82',
      badge: '!',
      title: t('alert.wall_title'),
      desc: t('alert.wall_desc', { dist: Math.max(0, Math.round(wallDist)) }),
      action: { kind: 'open-nav-center' },
      urgent: true,
    });
  }

  // 4. Biomass depleted or critically draining
  if (s.biomass_depleted || (s.resources.biomass < 14 && s.rates.biomass_net < -0.05)) {
    alerts.push({
      id: 'biomass-critical',
      tone: 'danger',
      icon: 'leaf',
      iconColor: '#ff7b82',
      badge: '!',
      title: t('alert.biomass_title'),
      desc: t('alert.biomass_desc'),
      action: { kind: 'open-resources', focus: 'biomass' },
      urgent: true,
    });
  }

  // 5. Low fuel reserves
  if (s.resources.fuel < s.caps.fuel * 0.18 && s.rates.fuel_net < 0.05) {
    alerts.push({
      id: 'low-fuel',
      tone: 'danger',
      icon: 'flame',
      iconColor: '#ff926b',
      badge: '!',
      title: t('alert.fuel_title'),
      desc: t('alert.fuel_desc', {
        cur: Math.round(s.resources.fuel),
        cap: Math.round(s.caps.fuel),
      }),
      action: { kind: 'open-resources', focus: 'fuel' },
      urgent: true,
    });
  }

  const activeSp =
    s.active_special_project !== null
      ? view.special_projects.find((p) => p.id === s.active_special_project)
      : undefined;
  const activeSpQueue = activeSp
    ? catalog.special_projects.find((spec) => spec.id === activeSp.kind)?.queue
    : undefined;

  // 6. Idle research
  if (s.max_research_projects > 0 && !s.active_projects.length &&
      catalog.techs.some((spec) => canResearchTech(s.completed_tech_mask, spec, catalog))) {
    alerts.push({
      id: 'idle-research',
      tone: 'warn',
      icon: 'microscope',
      iconColor: '#e6b85c',
      badge: '1',
      title: t('alert.idle_research_title'),
      desc: t('alert.idle_research_desc'),
      action: { kind: 'open-window', windowId: 'tech' },
      urgent: false,
    });
  }

  // 7. Idle factory build queue
  const hasWorkingFactory = s.slots.some((slot) => {
    if (slot.state !== 'active' || !slot.enabled) return false;
    const spec = catalog.blueprints.find((b) => b.id === slot.module.blueprint);
    return spec?.kind === 'factory';
  });
  if (activeSpQueue !== 'manufacture' && hasWorkingFactory && s.factory_queue.length === 0) {
    alerts.push({
      id: 'idle-factory',
      tone: 'warn',
      icon: 'tool',
      iconColor: '#f2b66d',
      badge: null,
      title: t('alert.idle_factory_title'),
      desc: t('alert.idle_factory_desc'),
      action: { kind: 'open-window', windowId: 'factory' },
      urgent: false,
    });
  }

  // 8. Unequipped cargo modules ready to install into open facility slots
  const emptySlots = s.slots.filter((slot) => slot.state === 'empty').length;
  if (s.inventory.length > 0 && emptySlots > 0) {
    alerts.push({
      id: 'cargo-ready',
      tone: 'info',
      icon: 'package',
      iconColor: '#4fd1c5',
      badge: String(s.inventory.length),
      title: t('alert.cargo_ready_title'),
      desc: t('alert.cargo_ready_desc', { count: s.inventory.length }),
      action: { kind: 'open-window', windowId: 'ship' },
      urgent: false,
    });
  }

  // 9. Hostile contacts & non-civ entities on sensors — separate imminent nearby threats (<1800km) from distant pulsar detections
  const entities = view.entities ?? [];
  if ((view.contacts.length > 0 || entities.length > 0) && !recentAttack) {
    let closestName = '';
    let closestAction: AlertAction = { kind: 'open-window', windowId: 'combat' };
    let closestDist = Infinity;
    let nearbyCount = 0;
    for (const c of view.contacts) {
      const d = Math.hypot(c.pos.x - s.pos.x, c.pos.y - s.pos.y);
      if (d < 1800) nearbyCount += 1;
      if (d < closestDist) {
        closestDist = d;
        closestName = c.name;
        closestAction = { kind: 'focus-contact', shipId: c.id };
      }
    }
    for (const e of entities) {
      const d = Math.hypot(e.pos.x - s.pos.x, e.pos.y - s.pos.y);
      if (d < 1800) nearbyCount += 1;
      if (d < closestDist) {
        closestDist = d;
        closestName = e.name;
        closestAction = { kind: 'focus-entity', entityId: e.id };
      }
    }
    if (nearbyCount > 0) {
      alerts.push({
        id: 'hostile-contacts-near',
        tone: 'danger',
        icon: 'target',
        iconColor: '#ff7b82',
        badge: String(nearbyCount),
        title: t('alert.contact_nearby_title'),
        desc: t('alert.contact_nearby_desc', {
          name: closestName,
          dist: Math.round(closestDist),
        }),
        action: closestAction,
        urgent: closestDist < 1100,
      });
    } else if (view.contacts.length > 0) {
      alerts.push({
        id: 'hostile-contacts-far',
        tone: 'info',
        icon: 'radar',
        iconColor: '#b38cf7',
        badge: String(view.contacts.length),
        title: t('alert.contact_distant_title'),
        desc: t('alert.contact_distant_desc', { count: view.contacts.length }),
        action: closestAction,
        urgent: false,
      });
    }
  }

  // 10. Pulsar research boost active
  if (s.rates.pulsar_bonus > 0.05) {
    alerts.push({
      id: 'pulsar-boost',
      tone: 'pulsar',
      icon: 'sparkles',
      iconColor: '#b38cf7',
      badge: `+${Math.round(s.rates.pulsar_bonus * 100)}%`,
      title: t('alert.pulsar_title'),
      desc: t('alert.pulsar_desc', { pct: Math.round(s.rates.pulsar_bonus * 100) }),
      action: { kind: 'open-window', windowId: 'tech' },
      urgent: false,
    });
  }

  // Prefer the nearest known open gate. Tech alone does not make extraction available.
  let activeGate: PlayerView['gates'][number] | undefined;
  let activeGateDistance = Infinity;
  for (const gate of view.gates) {
    if (gate.status?.state !== 'active') continue;
    const distance = (gate.pos.x - s.pos.x) ** 2 + (gate.pos.y - s.pos.y) ** 2;
    if (distance < activeGateDistance) {
      activeGate = gate;
      activeGateDistance = distance;
    }
  }
  const hasGateTech = hasTech(s.completed_tech_mask, 'warp_gate_activation', catalog);
  if (activeGate || (hasGateTech && !raceGate)) {
    const hasCrew = s.rates.active_population >= GATE_MIN_ACTIVE_CREW;
    alerts.push({
      id: 'gate-ready',
      tone: activeGate || hasCrew ? 'good' : 'warn',
      icon: 'aperture',
      iconColor: activeGate || hasCrew ? '#5ce0a0' : '#f7be7c',
      badge: null,
      title: t(activeGate ? 'alert.gate_ready_title' : 'alert.gate_tech_title'),
      desc: activeGate
        ? t('alert.gate_ready_desc', { gate: activeGate.name })
        : t(hasCrew ? 'alert.gate_tech_desc' : 'alert.gate_crew_desc', { crew: GATE_MIN_ACTIVE_CREW }),
      action: activeGate ? { kind: 'inspect-gate', gateId: activeGate.id } : { kind: 'open-window', windowId: 'nav' },
      urgent: false,
    });
  }

  // 12. Transient recent completions (within last 14s)
  const recentTech = [...view.events]
    .reverse()
    .find((ev) => ev.kind === 'tech_completed' && view.time - ev.time <= 14);
  if (recentTech && recentTech.kind === 'tech_completed') {
    alerts.push({
      id: `tech-done-${recentTech.tech}`,
      tone: 'good',
      icon: 'circle-check',
      iconColor: '#5ce0a0',
      badge: null,
      title: t('alert.tech_done_title'),
      desc: tTech(recentTech.tech),
      action: { kind: 'open-window', windowId: 'tech' },
      urgent: false,
    });
  }

  const recentModule = [...view.events]
    .reverse()
    .find((ev) => ev.kind === 'module_built' && view.time - ev.time <= 14);
  if (recentModule && recentModule.kind === 'module_built') {
    alerts.push({
      id: `mod-done-${recentModule.blueprint}-${Math.floor(recentModule.time)}`,
      tone: 'good',
      icon: 'tool',
      iconColor: '#4fd1c5',
      badge: null,
      title: t('alert.module_done_title'),
      desc: tBlueprint(recentModule.blueprint),
      action: { kind: 'open-window', windowId: 'ship' },
      urgent: false,
    });
  }

  const recentSp = [...view.events]
    .reverse()
    .find((ev) => ev.kind === 'special_project_completed' && view.time - ev.time <= 16);
  if (recentSp && recentSp.kind === 'special_project_completed') {
    const rewardSummary = (() => {
      const r = recentSp.reward;
      const parts: string[] = [];
      if (r.kind === 'resources' || r.kind === 'combo_resources_and_research') {
        if (r.fuel > 0) parts.push(`{fuel}+${Math.round(r.fuel)}`);
        if (r.biomass > 0) parts.push(`{biomass}+${Math.round(r.biomass)}`);
        if (r.mineral > 0) parts.push(`{mineral}+${Math.round(r.mineral)}`);
        if (r.kind === 'resources' && r.pop > 0) parts.push(`{pop}+${Math.round(r.pop)}`);
        if (r.kind === 'combo_resources_and_research' && r.research > 0) {
          parts.push(`{research}+${Math.round(r.research)}`);
        }
        return parts.join(' ');
      }
      if (r.kind === 'research_progress') return `{research}+${Math.round(r.amount)}`;
      return formatSpecialReward(r);
    })();
    const isGateCipher = recentSp.project_kind === 'gate_cipher';
    alerts.push({
      id: `sp-done-${recentSp.project_kind}-${Math.floor(recentSp.time)}`,
      tone: isGateCipher ? 'info' : 'pulsar',
      icon: isGateCipher ? 'aperture' : 'flask-2',
      iconColor: isGateCipher ? '#38e8ff' : '#c084fc',
      badge: null,
      title: t('alert.sp_done_title'),
      desc: `${tSpecialProject(recentSp.project_kind)} · ${rewardSummary}`,
      action: { kind: 'open-special-project-reward', event: recentSp },
      urgent: false,
    });
  }

  return alerts;
}

export interface AlertTrayController {
  update(view: PlayerView, catalog: StaticCatalog): void;
  resetDismissed(): void;
}

export function createAlertTray(
  container: HTMLElement,
  onAction: (action: AlertAction) => void,
): AlertTrayController {
  const dismissed = new Set<string>();
  let currentAlerts: AlertBubble[] = [];
  let lastView: PlayerView | null = null;
  let lastCatalog: StaticCatalog | null = null;

  const render = () => {
    if (currentAlerts.length === 0) {
      container.hidden = true;
      patchHtml(container, '');
      return;
    }
    container.hidden = false;
    const html = currentAlerts
      .map(
        (al) => `<div class="alert-bubble-wrap" data-key="al-${al.id}">
          <button
            type="button"
            class="alert-bubble tone-${al.tone} ${al.urgent ? 'is-urgent' : ''}${al.caption ? ' has-caption' : ''}"
            data-alert-id="${al.id}"
            aria-label="${esc(formatResourceTextPlain(al.title))}: ${esc(formatResourceTextPlain(al.desc))}"
          >
            ${ti(al.icon, { size: 17, color: al.iconColor })}
            ${al.caption ? `<span class="alert-caption">${esc(al.caption)}</span>` : ''}
            ${al.badge ? `<span class="alert-badge">${esc(al.badge)}</span>` : ''}
          </button>
          <div class="alert-popover" role="tooltip">
            <div class="alert-pop-head">
              ${ti(al.icon, { size: 14, color: al.iconColor })}
              <strong>${renderResourceTextHtml(al.title, 13)}</strong>
            </div>
            <p class="alert-pop-desc">${renderResourceTextHtml(al.desc, 12)}</p>
            <span class="alert-pop-hint">${esc(t('alert.dismiss_hint'))}</span>
          </div>
        </div>`,
      )
      .join('');
    patchHtml(container, html);
  };

  container.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-alert-id]');
    if (!btn) return;
    const id = btn.dataset['alertId'];
    const found = currentAlerts.find((a) => a.id === id);
    if (found) onAction(found.action);
  });

  container.addEventListener('contextmenu', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-alert-id]');
    if (!btn) return;
    e.preventDefault();
    const id = btn.dataset['alertId'];
    if (!id) return;
    dismissed.add(id);
    if (lastView && lastCatalog) {
      controller.update(lastView, lastCatalog);
    }
  });

  const controller: AlertTrayController = {
    update(view, catalog) {
      lastView = view;
      lastCatalog = catalog;
      const raw = computeAlerts(view, catalog);
      const activeIds = new Set(raw.map((a) => a.id));
      // Clear dismissed keys once the condition resolves so future alerts reappear
      for (const id of dismissed) {
        if (!activeIds.has(id)) dismissed.delete(id);
      }
      currentAlerts = raw.filter((a) => !dismissed.has(a.id));
      render();
    },
    resetDismissed() {
      dismissed.clear();
    },
  };

  return controller;
}
