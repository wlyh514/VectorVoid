import { GATE_MIN_ACTIVE_CREW, gateActivationPercent } from '../gateActivation.ts';
import { deployMine, mineStatus } from '../mine.ts';
import {
  formatSpecialReward,
  t,
  tBlueprint,
  tFacilityKind,
  tPlanetKind,
  tSpecialProject,
  tTech,
  tTechCategory,
  type MessageKey,
} from '../i18n/index.ts';
import type {
  BlueprintSpec,
  ChartSelection,
  Command,
  FacilityKind,
  FacilitySlot,
  PlayerView,
  RouteStop,
  SpecialProjectView,
  SpecialRewardKind,
  StaticCatalog,
  TechCategory,
  TechId,
  TechSpec,
} from '../protocol.ts';
import { patchHtml } from './domPatch.ts';
import {
  facilityIconName,
  ICON_COLORS,
  routeStopIconName,
  techCategoryIconName,
  ti,
  type TablerIconName,
} from './icons.ts';
import {
  renderResourcesPanelHtml,
  type ProjectionHorizon,
  type ResourceFocus,
} from './resourceCharts.ts';
import {
  formatResourceTextPlain,
  renderResourceAmount,
  renderResourceTextHtml,
} from './resourceIcons.ts';
import { formatDurationYears, formatSignedPerYear, ratePerYear } from './timeFormat.ts';
import { routePlan, type RoutePlan } from './routePlan.ts';

export type WindowId = 'resources' | 'ship' | 'factory' | 'tech' | 'nav' | 'combat';
export type DrawerTab = WindowId;
export type BlueprintFilter = 'all' | 'econ' | 'combat' | 'util';
export type TechSubTab = 'research' | 'tree';
export type FacilityCategory =
  | 'residential'
  | 'research'
  | 'factory'
  | 'weapons'
  | 'abilities'
  | 'storage'
  | 'repair';

export interface PanelUiState {
  readonly resourceFocus: ResourceFocus;
  readonly resourceHorizon: ProjectionHorizon;
  readonly blueprintFilter?: BlueprintFilter;
  readonly techSubTab?: TechSubTab;
  /**
   * Spectator/replay viewing: panels stay fully readable and navigable
   * (tabs, filters, scrolling) but every gameplay command control is disabled.
   */
  readonly readOnly?: boolean;
}

export interface PanelCallbacks {
  send(cmd: Command): void;
  clearSelection(): void;
  focusWorldPoint?: (x: number, y: number) => void;
  setResourceFocus?: (focus: ResourceFocus) => void;
  setResourceHorizon?: (horizon: ProjectionHorizon) => void;
  setBlueprintFilter?: (filter: BlueprintFilter) => void;
  setTechSubTab?: (tab: TechSubTab) => void;
}

/** CSS class marking a container whose gameplay controls are disabled (viewing only). */
export const READONLY_CLASS = 'is-readonly';

/**
 * `data-action` values that issue ship/match commands. Everything else
 * (`set-res-focus`, `set-bp-filter`, `set-tech-subtab`, `set-res-horizon`,
 * `close-inspect`, `locate-point`) is pure UI navigation and stays enabled
 * inside read-only scopes.
 */
export const GAMEPLAY_ACTIONS: Record<string, true> = {
  'toggle-slot': true,
  'toggle-category': true,
  'unequip-slot': true,
  'equip-item': true,
  'queue-bp': true,
  'cancel-queue': true,
  'toggle-tech': true,
  'clear-route': true,
  'remove-stop': true,
  'set-speed-preset': true,
  'lock-target': true,
  'clear-target': true,
  'follow-ship': true,
  'deploy-mine': true,
  'order-orbit-star': true,
  'queue-orbit-star': true,
  'order-orbit-planet': true,
  'queue-orbit-planet': true,
  'order-dock-gate': true,
  'queue-dock-gate': true,
  'order-loot': true,
  'start-special-project': true,
  'cancel-special-project': true,
};

/**
 * Mark (or unmark) any rendered panel scope — window body, context inspector —
 * as read-only. Call AFTER rendering the scope's HTML: patchHtml strips the
 * imperative `disabled` flags on the next render, so re-apply every render
 * (windowManager.renderOpenWindows does this automatically for open windows).
 *
 * Only gameplay controls are disabled; tabs, filters, and camera actions keep
 * working, and bindPanelActions ignores gameplay events inside `.is-readonly`
 * scopes as a mid-frame backstop.
 */
export function setPanelReadOnly(root: HTMLElement, on: boolean): void {
  root.classList.toggle(READONLY_CLASS, on);
  if (!on) return;
  root.querySelectorAll<HTMLButtonElement>('button[data-action]').forEach((btn) => {
    const action = btn.dataset['action'];
    if (action !== undefined && GAMEPLAY_ACTIONS[action] === true) btn.disabled = true;
  });
  root.querySelectorAll<HTMLInputElement>('[data-range], [data-toggle]').forEach((input) => {
    input.disabled = true;
  });
}

const FACILITY_CATEGORY_ORDER: readonly FacilityCategory[] = [
  'residential',
  'research',
  'factory',
  'weapons',
  'abilities',
  'storage',
  'repair',
];

const FACILITY_CATEGORY_META: Record<
  FacilityCategory,
  { readonly labelKey: MessageKey; readonly icon: TablerIconName; readonly accent: string }
> = {
  residential: { labelKey: 'ship.cat_residential', icon: 'home-2', accent: '#5ce0a0' },
  research: { labelKey: 'ship.cat_research', icon: 'microscope', accent: '#b38cf7' },
  factory: { labelKey: 'ship.cat_factory', icon: 'tool', accent: '#df9b74' },
  weapons: { labelKey: 'ship.cat_weapons', icon: 'target', accent: '#ef6c72' },
  abilities: { labelKey: 'ship.cat_abilities', icon: 'sparkles', accent: '#c084fc' },
  storage: { labelKey: 'ship.cat_storage', icon: 'box', accent: '#c8a25a' },
  repair: { labelKey: 'kind.repair', icon: 'shield-half', accent: '#71aac9' },
};

function facilityCategoryOf(kind: FacilityKind): FacilityCategory {
  switch (kind) {
    case 'residential':
      return 'residential';
    case 'research':
      return 'research';
    case 'factory':
      return 'factory';
    case 'storage':
      return 'storage';
    case 'repair':
      return 'repair';
    case 'teleporter':
    case 'blackhole_generator':
      return 'abilities';
    case 'artillery':
    case 'drones':
    case 'mine_launcher':
      return 'weapons';
  }
}

export const FACILITY_ACCENTS: Record<FacilityKind, string> = {
  residential: '#5ce0a0',
  research: '#b38cf7',
  artillery: '#ef6c72',
  drones: '#4fd1c5',
  mine_launcher: '#f28c6d',
  storage: '#c8a25a',
  factory: '#df9b74',
  repair: FACILITY_CATEGORY_META.repair.accent,
  teleporter: '#c084fc',
  blackhole_generator: '#f472b6',
};

export const TECH_CAT_ACCENTS: Record<TechCategory, string> = {
  theoretical_physics: '#80baff',
  extraction: '#e6b85c',
  surveillance: '#4fd1c5',
  efficiency: '#5ce0a0',
  blueprints: '#b38cf7',
};

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatSigned(n: number): string {
  const rounded = Math.abs(n) < 0.05 ? 0 : n;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(1)}`;
}

function hasTech(mask: number, tech: TechId, catalog: StaticCatalog): boolean {
  const idx = catalog.techs.findIndex((item) => item.id === tech);
  return idx >= 0 && (mask & (1 << idx)) !== 0;
}

function canResearch(mask: number, spec: TechSpec, catalog: StaticCatalog): boolean {
  if (hasTech(mask, spec.id, catalog)) return false;
  if (spec.prereq_a && !hasTech(mask, spec.prereq_a, catalog)) return false;
  if (spec.prereq_b && !hasTech(mask, spec.prereq_b, catalog)) return false;
  return true;
}

function blueprintSpec(catalog: StaticCatalog, id: string): BlueprintSpec | undefined {
  return catalog.blueprints.find((b) => b.id === id);
}

function blueprintMatchesFilter(bp: BlueprintSpec, filter: BlueprintFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'combat') {
    return (
      bp.kind === 'artillery' ||
      bp.kind === 'drones' ||
      bp.kind === 'mine_launcher' ||
      bp.kind === 'teleporter' ||
      bp.kind === 'blackhole_generator'
    );
  }
  if (filter === 'econ') {
    return bp.kind === 'residential' || bp.kind === 'research' || bp.kind === 'factory';
  }
  return bp.kind === 'storage' || bp.kind === 'repair';
}

export function blueprintStatChips(bp: BlueprintSpec): string[] {
  const stats: string[] = [];
  if (bp.pop_cap_bonus > 0) stats.push(`+${bp.pop_cap_bonus} ${t('telemetry.pop')}`);
  if (bp.research_per_worker > 0) stats.push(`${bp.research_per_worker.toFixed(2)} ${t('tab.tech')}/w`);
  if (bp.factory_work_per_worker > 0) stats.push(`${bp.factory_work_per_worker.toFixed(2)} Fab/w`);
  if (bp.hull_repair) {
    const { hp_per_worker, workstations } = bp.hull_repair;
    stats.push(t('ship.repair_rate', {
      rate: ratePerYear(hp_per_worker * workstations).toFixed(2),
      crew: workstations,
    }));
  }
  if (bp.storage_bonus.fuel > 0 || bp.storage_bonus.biomass > 0 || bp.storage_bonus.mineral > 0) {
    stats.push(`+${bp.storage_bonus.fuel}/${bp.storage_bonus.biomass}/${bp.storage_bonus.mineral}`);
  }
  if (bp.weapon) {
    stats.push(`${Math.round(bp.weapon.range)}km · ${Math.round(bp.weapon.damage)} dmg`);
  }
  if (bp.ability) {
    const base = `${Math.round(bp.ability.range)}km · ${Math.round(bp.ability.fuel_cost)} ${t('telemetry.fuel')} · ${formatDurationYears(bp.ability.cooldown)}`;
    stats.push(
      bp.ability.duration > 0
        ? `${base} · ${t('ability.duration', { dur: formatDurationYears(bp.ability.duration) })}`
        : base,
    );
  }
  if (bp.fuel_upkeep > 0) {
    stats.push(`-${ratePerYear(bp.fuel_upkeep).toFixed(2)} ${t('telemetry.fuel')}${t('time.per_year')}`);
  }
  return stats;
}

export function blueprintStatChipsHtml(bp: BlueprintSpec): string[] {
  const stats: string[] = [];
  if (bp.pop_cap_bonus > 0) {
    stats.push(renderResourceAmount('pop', `+${bp.pop_cap_bonus}`, 11));
  }
  if (bp.research_per_worker > 0) {
    stats.push(renderResourceAmount('research', `${bp.research_per_worker.toFixed(2)}/w`, 11));
  }
  if (bp.factory_work_per_worker > 0) {
    stats.push(`<span class="res-inline-val">${ti('tool', { size: 11, color: '#df9b74' })}${bp.factory_work_per_worker.toFixed(2)}/w</span>`);
  }
  if (bp.hull_repair) {
    const { hp_per_worker, workstations } = bp.hull_repair;
    stats.push(esc(t('ship.repair_rate', {
      rate: ratePerYear(hp_per_worker * workstations).toFixed(2),
      crew: workstations,
    })));
  }
  if (bp.storage_bonus.fuel > 0 || bp.storage_bonus.biomass > 0 || bp.storage_bonus.mineral > 0) {
    const capParts: string[] = [];
    if (bp.storage_bonus.fuel > 0) capParts.push(renderResourceAmount('fuel', `+${bp.storage_bonus.fuel}`, 11));
    if (bp.storage_bonus.biomass > 0) capParts.push(renderResourceAmount('biomass', `+${bp.storage_bonus.biomass}`, 11));
    if (bp.storage_bonus.mineral > 0) capParts.push(renderResourceAmount('mineral', `+${bp.storage_bonus.mineral}`, 11));
    stats.push(`<span class="res-cap-group">${capParts.join('')}</span>`);
  }
  if (bp.weapon) {
    stats.push(esc(`${Math.round(bp.weapon.range)}km · ${Math.round(bp.weapon.damage)} dmg`));
  }
  if (bp.ability) {
    const fuelPart = renderResourceAmount('fuel', String(Math.round(bp.ability.fuel_cost)), 11);
    const base = `${Math.round(bp.ability.range)}km · ${fuelPart} · ${esc(formatDurationYears(bp.ability.cooldown))}`;
    stats.push(
      bp.ability.duration > 0
        ? `${base} · ${esc(t('ability.duration', { dur: formatDurationYears(bp.ability.duration) }))}`
        : base,
    );
  }
  if (bp.fuel_upkeep > 0) {
    stats.push(renderResourceAmount('fuel', `-${ratePerYear(bp.fuel_upkeep).toFixed(2)}${t('time.per_year')}`, 11));
  }
  return stats;
}

function slotCrewCap(spec: BlueprintSpec | undefined): number | null {
  if (!spec) return null;
  switch (spec.kind) {
    case 'research':
      return 7;
    case 'repair':
      return spec.hull_repair?.workstations ?? 5;
    case 'drones':
      return 5;
    case 'artillery':
      return 4;
    default:
      return null;
  }
}

function renderSlotCrewGauge(
  spec: BlueprintSpec | undefined,
  workersPerSlot: number,
  enabled: boolean,
  accent: string,
): string {
  const cap = slotCrewCap(spec);
  const eff = enabled ? Math.max(0, workersPerSlot) : 0;
  const pct = cap !== null
    ? Math.min(100, Math.round((eff / Math.max(1, cap)) * 100))
    : Math.min(100, Math.round((eff / 8) * 100));
  const label = cap !== null
    ? t('ship.crew_gauge', { workers: eff.toFixed(1), cap })
    : t('ship.crew_gauge_open', { workers: eff.toFixed(1) });
  const stateCls = !enabled
    ? 'is-off'
    : cap !== null && eff >= cap - 0.05
      ? 'is-full'
      : eff < 1.0
        ? 'is-low'
        : '';
  return `<div class="slot-crew-gauge ${stateCls}">
    <div class="slot-crew-track"><span style="width:${pct}%;background:${enabled ? accent : '#4a607a'}"></span></div>
    <span class="slot-crew-val">${esc(label)}</span>
  </div>`;
}

const resourceIcons = {
  fuel: { icon: 'flame', labelKey: 'telemetry.fuel' },
  biomass: { icon: 'leaf', labelKey: 'telemetry.biomass' },
  mineral: { icon: 'diamond', labelKey: 'telemetry.mineral' },
  pop: { icon: 'user', labelKey: 'telemetry.pop' },
  research: { icon: 'microscope', labelKey: 'tab.tech' },
} as const;

function renderReward(reward: SpecialRewardKind): string {
  const label = esc(formatSpecialReward(reward));
  if (reward.kind === 'complete_tech' || reward.kind === 'grant_module') return label;
  const amount = (key: keyof typeof resourceIcons, value: number) => {
    if (value <= 0) return '';
    const { icon, labelKey } = resourceIcons[key];
    return `<span class="row-title-with-icon" title="${esc(t(labelKey))}">${ti(icon, { size: 13 })}+${Math.round(value)}</span>`;
  };
  const values = reward.kind === 'research_progress'
    ? amount('research', reward.amount)
    : amount('fuel', reward.fuel) + amount('biomass', reward.biomass) + amount('mineral', reward.mineral)
      + (reward.kind === 'resources' ? amount('pop', reward.pop) : amount('research', reward.research));
  return `<span class="sp-reward" role="img" aria-label="${label}">${values}</span>`;
}

function renderSpecialProjectCard(
  sp: SpecialProjectView,
  catalog: StaticCatalog,
): string {
  const spec = catalog.special_projects.find((item) => item.id === sp.kind);
  const queue = spec?.queue ?? 'research';
  const pct = Math.min(100, Math.round((sp.progress / Math.max(1, sp.work_required)) * 100));
  const queueLabel =
    queue === 'research' ? t('sp.queue_research') : t('sp.queue_manufacture');
  const queueIcon: TablerIconName = queue === 'research' ? 'microscope' : 'tool';
  const accent = queue === 'research' ? '#c084fc' : '#f2b66d';
  const lootRows = (spec?.loot ?? [])
    .map(
      (entry) =>
        `<li><span class="sp-loot-prob">${Math.round(entry.probability * 100)}%</span><span>${renderReward(entry.reward)}</span></li>`,
    )
    .join('');

  const btnHtml = sp.active
    ? `<button type="button" class="btn-sm danger icon-inline-btn" data-action="cancel-special-project">
        ${ti('player-pause', { size: 12 })}
        <span>${esc(t('sp.stop'))}</span>
        <kbd>J</kbd>
      </button>`
    : `<button type="button" class="btn-sm primary icon-inline-btn" data-action="start-special-project" data-id="${sp.id}" ${sp.can_work ? '' : 'disabled'}>
        ${ti('flask-2', { size: 12 })}
        <span>${esc(sp.can_work ? t('sp.start') : t('sp.need_orbit'))}</span>
        ${sp.can_work ? '<kbd>J</kbd>' : ''}
      </button>`;

  return `<div class="inspect-sp-card ${sp.active ? 'is-active' : ''}" style="--slot-accent:${accent}" data-key="sp-card-${sp.id}">
    <div class="inspect-sp-head">
      <span class="row-title-with-icon">${ti('flask-2', { size: 14, color: accent })}<strong>${esc(tSpecialProject(sp.kind))}</strong></span>
      <span class="meta-pill ${queue === 'research' ? 'pulsar-pill' : 'cyan'} row-title-with-icon">${ti(queueIcon, { size: 11 })}${esc(queueLabel)}</span>
    </div>
    <div class="inspect-sp-progress">
      <div class="queue-progress-track"><span style="width:${pct}%;background:${accent}"></span></div>
      <span class="mono-val">${pct}%</span>
    </div>
    ${lootRows ? `<div class="inspect-sp-loot-title">${esc(t('sp.loot_title'))}</div><ul class="inspect-sp-loot">${lootRows}</ul>` : ''}
    <div class="inspect-sp-actions">${btnHtml}</div>
  </div>`;
}

function routeTime(elapsed: number): string {
  return t('time.year_short', { val: Number(elapsed.toFixed(2)) });
}

function routeFuelCurve(view: PlayerView, plan: RoutePlan): string {
  const { samples, fuel_after, runs_out_of_fuel } = view.route_preview;
  const { segments, arrivals, duration } = plan;
  if (!segments.length) return '';
  const start = samples[0]!.fuel;
  const label = t('nav.forecast', { eta: routeTime(duration) });
  let ceiling = 1;
  for (const sample of samples) ceiling = Math.max(ceiling, sample.fuel);
  const step = Math.ceil(ceiling / 4);
  const totals = { accelerate: 0, cruise: 0, turn: 0, decelerate: 0 };
  const x = (elapsed: number) => 100 * elapsed / duration;
  const paths = segments.map(({ kind, first, last }) => {
    totals[kind] += samples[last]!.elapsed - samples[first]!.elapsed;
    let path = '';
    for (let i = first; i <= last; i++) {
      const s = samples[i]!;
      path += `${i === first ? 'M' : 'L'}${x(s.elapsed).toFixed(3)} ${(100 - 25 * s.fuel / step).toFixed(3)}`;
    }
    return `<g data-phase="${kind}">
      <path d="${path}V100H${x(samples[first]!.elapsed).toFixed(3)}Z" fill="currentColor" fill-opacity=".26"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </g>`;
  }).join('');
  let maxLane = 0;
  const pins = arrivals.map(({ elapsed, lane }, i) => {
    maxLane = Math.max(maxLane, lane);
    return `<span class="route-arrival" style="left:${x(elapsed)}%;--lane:${lane}" title="${esc(routeTime(elapsed))}"><span class="route-pin">${i + 1}</span></span>`;
  }).join('');
  const legend = (['accelerate', 'cruise', 'turn', 'decelerate'] as const).map(kind => totals[kind] > 0
    ? `<span data-phase="${kind}">${esc(t(`nav.${kind}`))} <b>${esc(routeTime(totals[kind]))}</b></span>` : '').join('');
  return `<div class="route-fuel${runs_out_of_fuel ? ' is-warn' : ''}" data-key="route-fuel">
    <div class="route-fuel-head"><span>${renderResourceTextHtml(label, 12)}</span><strong>${start.toFixed(1)} → ${fuel_after.toFixed(1)}</strong></div>
    <div class="route-plot" style="--lanes:${arrivals.length ? maxLane + 1 : 0}">
      ${[0, 1, 2, 3, 4].map(i => `<span class="route-level" style="bottom:${25 * i}%"><span>${step * i}</span></span>`).join('')}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>
      ${pins}
      ${[0, 1, 2, 3, 4].map(i => `<span class="route-time" style="left:${25 * i}%">${esc(routeTime(duration * i / 4))}</span>`).join('')}
    </div>
    <div class="route-legend">${legend}</div>
  </div>`;
}

function formatRouteStop(stop: RouteStop, view: PlayerView, intermediate: boolean): string {
  switch (stop.kind) {
    case 'waypoint':
      return t('nav.stop_waypoint', { x: Math.round(stop.x), y: Math.round(stop.y) });
    case 'orbit_star': {
      const s = view.stars.find((st) => st.id === stop.star_id);
      return t(intermediate ? 'nav.flyby' : 'nav.stop_orbit_star', { name: s?.name ?? `#${stop.star_id}`, r: Math.round(stop.radius) });
    }
    case 'orbit_planet': {
      const p = view.planets.find((pl) => pl.id === stop.planet_id);
      return t(intermediate ? 'nav.flyby' : 'nav.stop_orbit_planet', { name: p?.name ?? `#${stop.planet_id}`, r: Math.round(stop.radius) });
    }
    case 'dock_gate': {
      const g = view.gates.find((gt) => gt.id === stop.gate_id);
      return t('nav.stop_dock_gate', { name: g?.name ?? `#${stop.gate_id}` });
    }
    case 'follow_ship': {
      const c = view.civs.find((cv) => cv.id === stop.target_id);
      return t('nav.stop_follow', { name: c?.name ?? `#${stop.target_id}` });
    }
    case 'loot_debris':
      return t('nav.stop_loot');
  }
}

export function renderGuideResourcesHtml(): string {
  return renderResourceTextHtml(t('guide.resources_body'), 14);
}

function computeFactoryWorkRate(ship: PlayerView['self_ship'], catalog: StaticCatalog): number {
  let factoryWorkRate = 0;
  for (const slot of ship.slots) {
    if (slot.state !== 'active' || !slot.enabled) continue;
    const spec = blueprintSpec(catalog, slot.module.blueprint);
    if (spec && spec.factory_work_per_worker > 0) {
      factoryWorkRate += ship.rates.workers_per_slot * spec.factory_work_per_worker;
    }
  }
  return factoryWorkRate;
}

function buildFactoryMarkup(
  view: PlayerView,
  catalog: StaticCatalog,
  bpFilter: BlueprintFilter,
): {
  readonly queueHtml: string;
  readonly bpFilterHtml: string;
  readonly unlockedCount: number;
  readonly renderBlueprintCardsHtml: (keyPrefix: string) => string;
} {
  const ship = view.self_ship;
  const factoryWorkRate = computeFactoryWorkRate(ship, catalog);
  const activeBuildBp = ship.factory_queue[0];
  const activeBuildSpec = activeBuildBp ? blueprintSpec(catalog, activeBuildBp) : undefined;
  const activeBuildPct = activeBuildSpec
    ? Math.min(100, Math.round((ship.factory_progress / activeBuildSpec.build_work) * 100))
    : 0;
  const activeSp =
    ship.active_special_project !== null
      ? view.special_projects.find(
          (p) =>
            p.id === ship.active_special_project &&
            catalog.special_projects.find((spec) => spec.id === p.kind)?.queue === 'manufacture',
        )
      : undefined;

  let activeSpHtml = '';
  if (activeSp) {
    const spPct = Math.min(100, Math.round((activeSp.progress / Math.max(1, activeSp.work_required)) * 100));
    const remSp = Math.max(0, activeSp.work_required - activeSp.progress);
    const spEta =
      factoryWorkRate > 0.02 && ship.resources.fuel > 0.1
        ? t('ship.queue_eta', { dur: formatDurationYears(remSp / factoryWorkRate) })
        : t('ship.queue_stalled');
    activeSpHtml = `<button type="button" class="queue-active-card is-compact is-clickable is-sp-queue" style="--slot-accent:#f2b66d" data-key="queue-sp-${activeSp.id}" data-action="cancel-special-project" title="${esc(t('sp.stop'))}">
      <div class="queue-active-main">
        <div class="queue-active-head">
          <span class="row-title-with-icon queue-active-title">
            ${ti('flask-2', { size: 14, color: '#f2b66d' })}
            <strong>${esc(tSpecialProject(activeSp.kind))}</strong>
          </span>
        </div>
        <div class="queue-active-meta">
          <span class="mono-val">${spPct}%</span>
          <span class="muted-tiny">${esc(spEta)}</span>
        </div>
        <div class="queue-progress-track">
          <span style="width:${spPct}%;background:#f2b66d"></span>
        </div>
      </div>
    </button>`;
  }

  let queueHtml = '';
  if (!activeSp && ship.factory_queue.length === 0) {
    queueHtml = `<div class="queue-empty-box" data-key="queue-empty">
      ${ti('tool', { size: 16, color: '#68809b' })}
      <span>${esc(t('ship.factory_idle'))}</span>
    </div>`;
  } else {
    const itemsHtml = ship.factory_queue
      .map((bp, idx) => {
        const spec = blueprintSpec(catalog, bp);
        const kind = spec?.kind ?? 'storage';
        const accent = FACILITY_ACCENTS[kind];
        if (!activeSp && idx === 0 && spec) {
          const remWork = Math.max(0, spec.build_work - ship.factory_progress);
          const etaText =
            factoryWorkRate > 0.02 && ship.resources.fuel > 0.1
              ? t('ship.queue_eta', { dur: formatDurationYears(remWork / factoryWorkRate) })
              : t('ship.queue_stalled');
          return `<button type="button" class="queue-active-card is-compact is-clickable" style="--slot-accent:${accent}" data-key="queue-0-${bp}" data-action="cancel-queue" data-index="0" title="${esc(t('ship.click_to_cancel'))}" aria-label="${esc(`${t('ship.factory_cancel')}: ${tBlueprint(bp)}`)}">
            <div class="queue-active-main">
              <div class="queue-active-head">
                <span class="row-title-with-icon queue-active-title">
                  ${ti(facilityIconName(kind), { size: 14, color: accent })}
                  <strong>${esc(tBlueprint(bp))}</strong>
                  <span class="tier-tag">T${spec.tier}</span>
                </span>
              </div>
              <div class="queue-active-meta">
                <span class="mono-val">${activeBuildPct}%</span>
                <span class="muted-tiny">${renderResourceTextHtml(etaText, 11)}</span>
              </div>
              <div class="queue-progress-track">
                <span style="width:${activeBuildPct}%;background:${accent}"></span>
              </div>
            </div>
          </button>`;
        }
        return `<button type="button" class="queue-row is-compact is-clickable" style="--slot-accent:${accent}" data-key="queue-${idx}-${bp}" data-action="cancel-queue" data-index="${idx}" title="${esc(t('ship.click_to_cancel'))}" aria-label="${esc(`${t('ship.factory_cancel')}: ${tBlueprint(bp)}`)}">
          <span class="slot-idx">${idx + 1}</span>
          <span class="row-title-with-icon route-label">${ti(facilityIconName(kind), { size: 13, color: accent })}<span>${esc(tBlueprint(bp))}</span></span>
        </button>`;
      })
      .join('');
    queueHtml = `<div class="queue-list" data-key="queue-list">${activeSpHtml}${itemsHtml}</div>`;
  }

  const unlockedBlueprints = catalog.blueprints.filter(
    (bp) => !bp.unlock_tech || hasTech(ship.completed_tech_mask, bp.unlock_tech, catalog),
  );
  const filteredBlueprints = unlockedBlueprints.filter((bp) => blueprintMatchesFilter(bp, bpFilter));
  const queueFull = ship.factory_queue.length >= 8;

  const bpFilters: Array<{ id: BlueprintFilter; label: string }> = [
    { id: 'all', label: t('ship.bp_filter_all') },
    { id: 'econ', label: t('ship.bp_filter_econ') },
    { id: 'combat', label: t('ship.bp_filter_combat') },
    { id: 'util', label: t('ship.bp_filter_util') },
  ];
  const bpFilterHtml = bpFilters
    .map(
      (f) =>
        `<button type="button" class="res-filter-btn ${bpFilter === f.id ? 'is-active' : ''}" data-action="set-bp-filter" data-bp-filter="${f.id}">${esc(f.label)}</button>`,
    )
    .join('');

  const renderBlueprintCardsHtml = (keyPrefix: string) =>
    filteredBlueprints
      .map((bp) => {
        const hasMin = ship.resources.mineral >= bp.build_cost.mineral;
        const hasFuel = ship.resources.fuel >= bp.build_cost.fuel;
        const hasBio = ship.resources.biomass >= bp.build_cost.biomass;
        const affordable = hasMin && hasFuel && hasBio;
        const accent = FACILITY_ACCENTS[bp.kind];

        const costParts: string[] = [];
        if (bp.build_cost.mineral > 0) {
          costParts.push(
            `<span class="cost-chip ${hasMin ? '' : 'is-short'}">${ti('diamond', { size: 11 })}${bp.build_cost.mineral}</span>`,
          );
        }
        if (bp.build_cost.fuel > 0) {
          costParts.push(
            `<span class="cost-chip ${hasFuel ? '' : 'is-short'}">${ti('flame', { size: 11 })}${bp.build_cost.fuel}</span>`,
          );
        }
        if (bp.build_cost.biomass > 0) {
          costParts.push(
            `<span class="cost-chip ${hasBio ? '' : 'is-short'}">${ti('leaf', { size: 11 })}${bp.build_cost.biomass}</span>`,
          );
        }
        const buildSec = factoryWorkRate > 0.02 ? bp.build_work / factoryWorkRate : bp.equip_time;
        costParts.push(
          `<span class="cost-chip">${ti('clock', { size: 11 })}${esc(formatDurationYears(buildSec))}</span>`,
        );

        const statsHtml = blueprintStatChipsHtml(bp)
          .slice(0, 2)
          .map((st) => `<span class="stat-pill">${st}</span>`)
          .join('');

        return `<button type="button" class="bp-card is-selectable" style="--slot-accent:${accent}" data-key="${keyPrefix}-${bp.id}" data-action="queue-bp" data-bp="${bp.id}" ${!affordable || queueFull ? 'disabled' : ''} title="${esc(t('ship.click_to_build'))}">
          <div class="bp-card-head">
            <div class="bp-card-title">
              ${ti(facilityIconName(bp.kind), { size: 14, color: accent })}
              <span class="bp-card-name">${esc(tBlueprint(bp.id))}</span>
              <span class="tier-tag">T${bp.tier}</span>
            </div>
          </div>
          ${statsHtml ? `<div class="bp-stats">${statsHtml}</div>` : ''}
          <div class="bp-meta cost-row">${costParts.join('')}</div>
        </button>`;
      })
      .join('');

  return {
    queueHtml: `<label class="toggle-row" data-key="factory-auto-equip">
      <input type="checkbox" data-toggle="auto-equip" ${ship.auto_equip ? 'checked' : ''} />
      <span>${esc(t('ship.auto_equip'))}</span>
    </label>${queueHtml}`,
    bpFilterHtml,
    unlockedCount: unlockedBlueprints.length,
    renderBlueprintCardsHtml,
  };
}

// Compact 3-column tech graph (320px wide — fits horizontally even on small mobile screens).
// Coordinates are icon-box centers. Leave wiring lanes beside the 90px labels.
const TECH_NODE_BOX = 44;
const TECH_NODE_W = 90;
const TECH_ROW_PITCH = 86;
const TECH_TOP_PAD = 36;
const TECH_CANVAS_W = 320;

const TECH_MAP: Record<TechId, [number, number, TablerIconName]> = {
  ancient_cipher: [164, 0, 'message-language'],
  warp_gate_activation: [266, 0, 'diamond'],

  classical_mechanics: [62, 1.25, 'compass'],
  ion_injectors: [164, 1.25, 'engine'],
  rail_ballistics: [266, 1.25, 'target'],
  phase_folding: [164, 2.25, 'sparkles'],
  singularity_forge: [266, 2.25, 'atom-2'],
  field_theory: [62, 3.25, 'bolt'],
  wideband_sensors: [164, 3.25, 'radar'],
  swarm_guidance: [266, 3.25, 'direction-arrows'],
  deep_scan_array: [164, 4.25, 'eye'],
  quantum_theory: [62, 5.25, 'atom-2'],
  quantum_optics: [266, 5.25, 'aperture'],

  statistical_mechanics: [62, 6.75, 'chart-pie'],
  solar_collectors: [164, 6.25, 'sun'],
  closed_loop_bio: [164, 7.25, 'leaf'],
  core_drills: [62, 9.25, 'tool'],
  rapid_fab: [164, 8.25, 'server'],
  composite_hull: [164, 9.25, 'shield-half'],
  proximity_mines: [164, 10.25, 'bomb'],
};

function positionTechPopover(tree: HTMLElement): void {
  const popover = tree.querySelector<HTMLElement>('.tech-popover');
  const openTech = tree.dataset['openTech'];
  if (!popover || !openTech) {
    if (popover) popover.hidden = true;
    return;
  }
  const box = tree.querySelector<HTMLElement>(`.tech-node[data-tech="${openTech}"] .tech-node-box`);
  if (!box) {
    popover.hidden = true;
    return;
  }
  const treeRect = tree.getBoundingClientRect();
  const boxRect = box.getBoundingClientRect();
  if (treeRect.width <= 0 || treeRect.height <= 0) return;

  // Hide floating popover if its anchor node scrolled completely outside the viewport.
  if (
    boxRect.bottom < treeRect.top - 4 ||
    boxRect.top > treeRect.bottom + 4 ||
    boxRect.right < treeRect.left - 4 ||
    boxRect.left > treeRect.right + 4
  ) {
    popover.hidden = true;
    return;
  }

  popover.hidden = false;
  const pad = 8;
  const gap = 10;
  const popW = Math.min(232, Math.max(196, treeRect.width - pad * 2));
  popover.style.width = `${popW}px`;
  const popH = popover.offsetHeight || 132;

  const relLeft = boxRect.left - treeRect.left;
  const relRight = boxRect.right - treeRect.left;
  const relTop = boxRect.top - treeRect.top;
  const relBottom = boxRect.bottom - treeRect.top;
  const relCenterX = (relLeft + relRight) * 0.5;
  const relCenterY = (relTop + relBottom) * 0.5;

  let left = pad;
  let top = pad;

  const placeAboveOrBelow = () => {
    left = Math.max(pad, Math.min(treeRect.width - popW - pad, relCenterX - popW * 0.5));
    const belowTop = relBottom + 28;
    const aboveTop = relTop - popH - gap;
    const spaceBelow = treeRect.height - belowTop - pad;
    const spaceAbove = relTop - gap - pad;
    if (spaceBelow >= popH || spaceBelow >= spaceAbove) {
      top = Math.max(relBottom + 8, Math.min(treeRect.height - popH - pad, belowTop));
    } else {
      top = Math.max(pad, aboveTop);
    }
  };

  if (treeRect.width >= 440) {
    if (relRight + gap + popW <= treeRect.width - pad) {
      left = relRight + gap;
      top = Math.max(pad, Math.min(treeRect.height - popH - pad, relCenterY - popH * 0.5));
    } else if (relLeft - gap - popW >= pad) {
      left = relLeft - gap - popW;
      top = Math.max(pad, Math.min(treeRect.height - popH - pad, relCenterY - popH * 0.5));
    } else {
      placeAboveOrBelow();
    }
  } else {
    placeAboveOrBelow();
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function bindTechMap(tree: HTMLElement): void {
  const viewport = tree.querySelector<HTMLElement>('.tech-viewport')!;
  let hoverCloseTimer: number | null = null;
  let dragMoved = false;

  const cancelHoverClose = () => {
    if (hoverCloseTimer !== null) {
      window.clearTimeout(hoverCloseTimer);
      hoverCloseTimer = null;
    }
  };

  const setOpenTech = (techId: string | null, mode: 'hover' | 'pin' | '') => {
    cancelHoverClose();
    const prev = tree.dataset['openTech'] ?? '';
    if (techId) {
      tree.dataset['openTech'] = techId;
      tree.dataset['openMode'] = mode;
    } else {
      delete tree.dataset['openTech'];
      delete tree.dataset['openMode'];
    }
    if (prev !== (techId ?? '')) {
      tree.querySelector('.tech-node[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      if (techId) {
        tree.querySelector(`.tech-node[data-tech="${techId}"]`)?.setAttribute('aria-pressed', 'true');
      }
      tree.querySelectorAll<HTMLElement>('.tech-detail').forEach((el) => {
        el.hidden = el.dataset['detail'] !== techId;
      });
    }
    positionTechPopover(tree);
  };

  const scheduleHoverClose = () => {
    cancelHoverClose();
    if (tree.dataset['openMode'] !== 'hover') return;
    hoverCloseTimer = window.setTimeout(() => {
      hoverCloseTimer = null;
      if (tree.dataset['openMode'] === 'hover') {
        setOpenTech(null, '');
      }
    }, 150);
  };

  viewport.addEventListener('pointerover', (event) => {
    if (event.buttons || event.pointerType === 'touch') return;
    const node = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.tech-node') : null;
    if (!node) return;
    cancelHoverClose();
    const techId = node.dataset['tech'] ?? null;
    if (!techId) return;
    if (tree.dataset['openMode'] === 'pin' && tree.dataset['openTech'] !== techId) {
      setOpenTech(techId, 'hover');
    } else if (tree.dataset['openTech'] !== techId) {
      setOpenTech(techId, 'hover');
    }
  });

  viewport.addEventListener('pointerout', (event) => {
    if (event.pointerType === 'touch') return;
    const node = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.tech-node') : null;
    if (!node) return;
    const next = event.relatedTarget instanceof Element ? event.relatedTarget : null;
    if (next && (node.contains(next) || next.closest('.tech-popover'))) return;
    scheduleHoverClose();
  });

  tree.addEventListener('pointerenter', (event) => {
    if (event.target instanceof Element && event.target.closest('.tech-popover')) {
      cancelHoverClose();
    }
  }, true);

  tree.addEventListener('pointerleave', (event) => {
    if (event.target instanceof Element && event.target.closest('.tech-popover')) {
      scheduleHoverClose();
    }
  }, true);

  viewport.addEventListener('focusin', (event) => {
    const node = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.tech-node') : null;
    if (!node || !node.matches(':focus-visible')) return;
    const techId = node.dataset['tech'];
    if (techId) setOpenTech(techId, 'pin');
  });

  let lastPointerType = 'mouse';
  viewport.addEventListener('pointerdown', (down) => {
    lastPointerType = down.pointerType;
    dragMoved = false;
    if (down.pointerType !== 'mouse' || down.button !== 0) return;
    const left = viewport.scrollLeft;
    const top = viewport.scrollTop;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== down.pointerId) return;
      const dx = event.clientX - down.clientX;
      const dy = event.clientY - down.clientY;
      if (!viewport.hasPointerCapture(event.pointerId)) {
        if (Math.abs(dx) + Math.abs(dy) < 5) return;
        dragMoved = true;
        viewport.setPointerCapture(event.pointerId);
      }
      viewport.scrollTo(left - dx, top - dy);
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== down.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });

  tree.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-tree-close]')) {
      event.stopPropagation();
      setOpenTech(null, '');
      return;
    }
    if (target.closest('.tech-popover')) return;
    const node = target.closest<HTMLButtonElement>('.tech-node');
    if (!node) {
      setOpenTech(null, '');
      return;
    }
    if (dragMoved) {
      dragMoved = false;
      return;
    }
    const techId = node.dataset['tech'] ?? null;
    if (!techId) return;

    // On desktop mouse, clicking an actionable node directly toggles research
    // (hover already showed its floating description). On touch, tapping opens/pins
    // the floating description card so the user can inspect and tap Research.
    const canToggleDirect =
      lastPointerType === 'mouse' &&
      !tree.closest(`.${READONLY_CLASS}`) &&
      (node.classList.contains('is-ready') || node.classList.contains('is-active'));

    if (canToggleDirect) {
      setOpenTech(techId, 'hover');
      const actionBtn = tree.querySelector<HTMLButtonElement>(
        `.tech-detail[data-detail="${techId}"] button[data-action="toggle-tech"]`,
      );
      if (actionBtn && !actionBtn.disabled) {
        actionBtn.click();
      }
      return;
    }

    if (tree.dataset['openTech'] === techId && tree.dataset['openMode'] === 'pin') {
      setOpenTech(null, '');
    } else {
      setOpenTech(techId, 'pin');
    }
  });

  viewport.addEventListener('scroll', () => {
    if (tree.dataset['openTech']) positionTechPopover(tree);
  }, { passive: true });

  // Scroll active tech into view only if it falls below the initial fold.
  const activeNode = viewport.querySelector<HTMLElement>('.tech-node.is-active');
  if (activeNode && viewport.clientHeight > 0 && activeNode.offsetTop + 80 > viewport.clientHeight) {
    viewport.scrollTop = Math.max(0, activeNode.offsetTop - viewport.clientHeight * 0.4);
  }
}

export function renderDrawerPanel(
  container: HTMLElement,
  tab: WindowId,
  view: PlayerView,
  catalog: StaticCatalog,
  uiState: PanelUiState,
): void {
  const bpFilter: BlueprintFilter = uiState.blueprintFilter ?? 'all';
  const techSubTab: TechSubTab = uiState.techSubTab ?? 'research';
  const ship = view.self_ship;

  if (tab === 'resources') {
    patchHtml(
      container,
      renderResourcesPanelHtml(view, catalog, uiState.resourceFocus, uiState.resourceHorizon),
    );
    return;
  }

  /* =========================================================
     MOBILE FACTORY & BUILD QUEUE PANEL (Mirrors Tech Panel: Queue on top + Available Options below)
     ========================================================= */
  if (tab === 'factory') {
    const factory = buildFactoryMarkup(view, catalog, bpFilter);

    patchHtml(
      container,
      `
      <div class="factory-panel-layout" data-key="factory-layout">
        <section class="panel-block ship-queue-block" data-key="ship-factory-queue">
          <div class="block-head">
            <h3 class="row-title-with-icon">${ti('tool', { size: 14 })}${esc(t('ship.factory_title'))}</h3>
            <span class="mono-val">${ship.factory_queue.length}/8</span>
          </div>
          ${factory.queueHtml}
        </section>

        <section class="tech-options-panel factory-options-panel" data-key="factory-options-panel">
          <div class="block-head">
            <h3>${esc(t('ship.available_blueprints'))}</h3>
          </div>
          <div class="res-filter-bar ship-bp-filters">${factory.bpFilterHtml}</div>
          <div class="bp-list" data-key="bp-mobile-list">
            ${factory.renderBlueprintCardsHtml('bp-mob')}
          </div>
        </section>
      </div>
    `,
    );
    return;
  }

  /* =========================================================
     SHIP & FACILITIES (Desktop: 1-Tab 2-Column Layout; Mobile: Crew, Cargo & Facilities)
     ========================================================= */
  if (tab === 'ship') {
    const usedSlots = ship.slots.filter((s) => s.state !== 'empty').length;
    const freeSlots = Math.max(0, ship.slots.length - usedSlots);
    const popPct = Math.round(ship.active_ratio * 100);
    const factory = buildFactoryMarkup(view, catalog, bpFilter);

    // Group non-empty facility slots by category
    const groupedSlots = new Map<
      FacilityCategory,
      Array<{ readonly index: number; readonly slot: Exclude<FacilitySlot, { readonly state: 'empty' }> }>
    >();
    for (const cat of FACILITY_CATEGORY_ORDER) {
      groupedSlots.set(cat, []);
    }
    ship.slots.forEach((slot, index) => {
      if (slot.state === 'empty') return;
      const spec = blueprintSpec(catalog, slot.module.blueprint);
      const cat = spec ? facilityCategoryOf(spec.kind) : 'storage';
      groupedSlots.get(cat)?.push({ index, slot });
    });

    const categoryGroupsHtml: string[] = [];
    for (const cat of FACILITY_CATEGORY_ORDER) {
      const entries = groupedSlots.get(cat) ?? [];
      if (entries.length === 0) continue;

      const meta = FACILITY_CATEGORY_META[cat];
      const catLabel = t(meta.labelKey);
      const activeIndices: number[] = [];
      let enabledCount = 0;
      for (const entry of entries) {
        if (entry.slot.state === 'active') {
          activeIndices.push(entry.index);
          if (entry.slot.enabled) enabledCount += 1;
        }
      }
      const anyEnabled = enabledCount > 0;
      const allActiveEnabled = activeIndices.length > 0 && enabledCount === activeIndices.length;
      const catToggleTitle = anyEnabled
        ? t('ship.cat_disable_all', { cat: catLabel })
        : t('ship.cat_enable_all', { cat: catLabel });

      const cardsHtml = entries
        .map(({ index: i, slot }) => {
          const spec = blueprintSpec(catalog, slot.module.blueprint);
          const accent = spec ? FACILITY_ACCENTS[spec.kind] : meta.accent;
          const facIcon = spec ? facilityIconName(spec.kind) : meta.icon;
          const modName = tBlueprint(slot.module.blueprint);

          const unequipColHtml = `<button type="button" class="slot-unequip-col" data-key="unequip-${i}" data-action="unequip-slot" data-slot="${i}" title="${esc(t('ship.unequip'))}" aria-label="${esc(`${t('ship.unequip')}: ${modName}`)}">${ti('player-eject', { size: 13 })}</button>`;

          if (slot.state === 'equipping') {
            const pct = Math.round(((slot.total - slot.remaining) / Math.max(0.1, slot.total)) * 100);
            return `<div class="slot-card is-equipping" style="--slot-accent:${accent}" data-key="slot-${i}">
              <div class="slot-card-main is-static">
                <div class="slot-top">
                  ${ti(facIcon, { size: 14, color: accent })}
                  <span class="slot-name">${esc(modName)}</span>
                  ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                </div>
                <div class="slot-sub">${esc(t('ship.slot_equipping', { dur: formatDurationYears(slot.remaining) }))}</div>
                <div class="mini-bar striped"><span style="width:${pct}%"></span></div>
              </div>
              ${unequipColHtml}
            </div>`;
          }

          const statLine = spec ? blueprintStatChips(spec).slice(0, 2).join(' · ') : '';
          const statLineHtml = spec ? blueprintStatChipsHtml(spec).slice(0, 2).join('<span class="stat-sep">·</span>') : '';
          const clickHint = slot.enabled ? t('ship.click_to_disable') : t('ship.click_to_enable');
          const tooltip = statLine ? `${clickHint} · ${statLine}` : clickHint;
          const crewGaugeHtml = renderSlotCrewGauge(
            spec,
            ship.rates.workers_per_slot,
            slot.enabled,
            accent,
          );

          return `<div class="slot-card is-active ${slot.enabled ? 'is-on' : 'is-off'}" style="--slot-accent:${accent}" data-key="slot-${i}">
            <button type="button" class="slot-card-main" data-action="toggle-slot" data-slot="${i}" data-enabled="${slot.enabled ? '0' : '1'}" aria-pressed="${slot.enabled ? 'true' : 'false'}" title="${esc(tooltip)}">
              <div class="slot-top">
                ${ti(facIcon, { size: 14, color: slot.enabled ? accent : '#68809b' })}
                <span class="slot-name">${esc(modName)}</span>
                ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                <span class="slot-power-dot ${slot.enabled ? 'is-on' : 'is-off'}" aria-hidden="true"></span>
              </div>
              ${statLineHtml ? `<div class="slot-stat-line">${statLineHtml}</div>` : ''}
              ${crewGaugeHtml}
            </button>
            ${unequipColHtml}
          </div>`;
        })
        .join('');

      const countLabel =
        activeIndices.length === entries.length
          ? `${enabledCount}/${activeIndices.length}`
          : `${enabledCount}/${entries.length}`;

      categoryGroupsHtml.push(`<div class="fac-group" style="--cat-accent:${meta.accent}" data-key="fac-cat-${cat}">
        <div class="fac-group-head">
          <div class="fac-group-title">
            ${ti(meta.icon, { size: 13, color: meta.accent })}
            <span>${esc(catLabel)}</span>
            <span class="fac-group-count">${countLabel}</span>
          </div>
          <button
            type="button"
            class="cat-toggle-btn ${allActiveEnabled ? 'is-on' : anyEnabled ? 'is-partial' : 'is-off'}"
            data-action="toggle-category"
            data-category="${cat}"
            data-slots="${activeIndices.join(',')}"
            data-enabled="${anyEnabled ? '0' : '1'}"
            ${activeIndices.length === 0 ? 'disabled' : ''}
            aria-pressed="${anyEnabled ? 'true' : 'false'}"
            title="${esc(catToggleTitle)}"
            aria-label="${esc(catToggleTitle)}"
          >
            ${ti(anyEnabled ? 'toggle-right' : 'toggle-left', {
              size: 14,
              color: allActiveEnabled ? '#5ce0a0' : anyEnabled ? '#f2b66d' : '#68809b',
            })}
            <span>${esc(anyEnabled ? t('ship.slot_on') : t('ship.slot_off'))}</span>
          </button>
        </div>
        <div class="fac-group-grid">${cardsHtml}</div>
      </div>`);
    }

    const invHtml =
      ship.inventory.length === 0
        ? `<p class="muted-note" data-key="inv-empty">${esc(t('ship.inventory_empty'))}</p>`
        : `<div class="item-list" data-key="inv-list">${ship.inventory
            .map((item) => {
              const spec = blueprintSpec(catalog, item.blueprint);
              const kind = spec?.kind ?? 'storage';
              const statSummaryHtml = spec ? blueprintStatChipsHtml(spec)[0] ?? '' : '';
              const equipTitle = freeSlots > 0 ? t('ship.equip_prompt') : t('ship.slots_full');
              return `<div class="item-row" style="--slot-accent:${FACILITY_ACCENTS[kind]}" data-key="item-${item.item_id}">
                <div class="item-row-info">
                  <div class="row-title-with-icon">
                    ${ti(facilityIconName(kind), { size: 15, title: tFacilityKind(kind) })}
                    <strong>${esc(tBlueprint(item.blueprint))}</strong>
                    ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                  </div>
                  ${statSummaryHtml ? `<span class="muted-tiny">${statSummaryHtml}</span>` : ''}
                </div>
                <button type="button" class="btn-sm primary icon-inline-btn" data-action="equip-item" data-item="${item.item_id}" ${freeSlots === 0 ? 'disabled' : ''} title="${esc(equipTitle)}">
                  ${ti('circle-plus', { size: 13, color: '#4fd1c5' })}
                  <span>${esc(t('ship.equip_prompt'))}</span>
                </button>
              </div>`;
            })
            .join('')}</div>`;

    const inventoryBlockHtml =
      ship.inventory.length > 0
        ? `
      <section class="panel-block is-cargo-highlight" data-key="ship-inventory">
        <div class="block-head">
          <h3 class="row-title-with-icon">${ti('package', { size: 14 })}${esc(t('ship.inventory_title', { count: ship.inventory.length }))}</h3>
        </div>
        ${invHtml}
      </section>
    `
        : '';

    const slotsBlockHtml = `
      <section class="panel-block ship-facilities-block" data-key="ship-slots">
        <div class="block-head">
          <h3>${esc(t('ship.slots_title', { used: usedSlots, total: ship.slots.length }))}</h3>
          ${freeSlots === 0 ? `<span class="meta-pill warn-pill">${esc(t('ship.slots_full'))}</span>` : ''}
        </div>
        ${
          categoryGroupsHtml.length > 0
            ? `<div class="fac-groups" data-key="fac-groups">${categoryGroupsHtml.join('')}</div>`
            : `<p class="muted-note" data-key="fac-empty">${esc(t('ship.slots_empty'))}</p>`
        }
      </section>
    `;

    patchHtml(
      container,
      `
      <div class="ship-panel-layout" data-key="ship-layout">
        <section class="panel-block ship-crew-bar" data-key="ship-pop">
          <div class="ship-crew-head">
            <h3 class="row-title-with-icon">${ti('user', { size: 14 })}${esc(t('ship.pop_title'))}</h3>
            <span class="ship-crew-detail">${esc(
              t('ship.pop_active', {
                active: ship.rates.active_population.toFixed(1),
                total: ship.population.toFixed(1),
                perSlot: ship.rates.workers_per_slot.toFixed(1),
              }),
            )}</span>
            <span class="mono-val">${popPct}%</span>
          </div>
          <input class="range-input" type="range" min="0" max="100" step="5" value="${popPct}" data-range="pop-ratio" />
          ${ship.biomass_depleted ? `<div class="alert-banner danger row-title-with-icon" data-key="biomass-alert">${ti('alert-triangle', { size: 15 })}${renderResourceTextHtml(t('ship.biomass_depleted'), 13)}</div>` : ''}
        </section>

        <div class="ship-columns" data-key="ship-columns">
          <div class="ship-main-col" data-key="ship-main-col">
            ${inventoryBlockHtml}
            ${slotsBlockHtml}
          </div>

          <aside class="ship-queue-col" data-key="ship-queue-col">
            <section class="panel-block ship-queue-block" data-key="ship-factory-queue">
              <div class="block-head">
                <h3 class="row-title-with-icon">${ti('tool', { size: 14 })}${esc(t('ship.factory_title'))}</h3>
                <span class="mono-val">${ship.factory_queue.length}/8</span>
              </div>
              ${factory.queueHtml}
            </section>

            <section class="panel-block ship-bp-catalog" data-key="ship-factory-catalog">
              <div class="block-head ship-bp-head">
                <h3>${esc(t('ship.available_blueprints'))}</h3>
              </div>
              <div class="res-filter-bar ship-bp-filters">${factory.bpFilterHtml}</div>
              <div class="bp-list" data-key="bp-list">${factory.renderBlueprintCardsHtml('bp')}</div>
            </section>
          </aside>
        </div>
      </div>
    `,
    );
    return;
  }

  /* =========================================================
     RESEARCH (Shared lab output + technology tree)
     ========================================================= */
  if (tab === 'tech') {
    const pulsarPct = Math.round(ship.rates.pulsar_bonus * 100);
    const reserved = ship.max_research_projects === 0;
    const activeCount = reserved ? 1 : ship.active_projects.length;
    const ratePerProject = ship.rates.research_rate;

    const gatePath = gateResearchPath(catalog);
    const techBadges = (spec: TechSpec): string[] => techEffectBadges(spec, catalog);

    const completedTechs = catalog.techs.filter((spec) =>
      hasTech(ship.completed_tech_mask, spec.id, catalog),
    );
    const subTabBarHtml = `
      <div class="subtab-bar tech-subtabs" data-key="tech-subtabs">
        <button type="button" class="subtab-btn ${techSubTab === 'research' ? 'is-active' : ''}" data-action="set-tech-subtab" data-subtab="research">
          ${ti('microscope', { size: 13 })}
          <span>${esc(t('tech.subtab_research'))}</span>
          <span class="subtab-count ${activeCount ? 'is-live' : ''}">${activeCount}/1</span>
        </button>
        <button type="button" class="subtab-btn ${techSubTab === 'tree' ? 'is-active' : ''}" data-action="set-tech-subtab" data-subtab="tree">
          ${ti('aperture', { size: 13 })}
          <span>${esc(t('tech.subtab_tree'))}</span>
          <span class="subtab-count">${completedTechs.length}/${catalog.techs.length}</span>
        </button>
      </div>
    `;

    if (techSubTab === 'tree') {
      const previous = container.querySelector<HTMLElement>('.tech-tree');
      const openTech = previous?.dataset['openTech'] ?? '';
      const openMode = previous?.dataset['openMode'] ?? '';
      const halfBox = TECH_NODE_BOX / 2;
      const halfW = TECH_NODE_W / 2;
      const centerY = (row: number) => TECH_TOP_PAD + TECH_ROW_PITCH * row;
      let edges = '';
      let nodes = '';
      let details = '';
      for (const [index, spec] of catalog.techs.entries()) {
        const id = spec.id;
        const [cx, row, icon] = TECH_MAP[id];
        const cy = centerY(row);
        const done = completedTechs.includes(spec);
        const active = ship.active_projects.includes(id);
        const available = canResearch(ship.completed_tech_mask, spec, catalog);
        const status = done ? t('tech.completed') : active ? t('tech.researching')
          : available ? t('tech.ready') : t('tech.blocked');
        const progress = done ? spec.cost : ship.tech_progress[index] ?? 0;
        const pct = done ? 100 : Math.min(99, Math.floor(progress * 100 / spec.cost));
        const rem = Math.max(0, spec.cost - progress);
        const eta = !done && ratePerProject > 0
          ? t('tech.eta', { dur: formatDurationYears(rem / ratePerProject) })
          : null;
        const parents: string[] = [];
        for (const parent of [spec.prereq_a, spec.prereq_b]) {
          if (!parent) continue;
          const met = hasTech(ship.completed_tech_mask, parent, catalog);
          parents.push(`${met ? '✓' : '○'} ${tTech(parent)}`);
          const [px, pr] = TECH_MAP[parent];
          const py = centerY(pr);
          // The outer rail distributes gravity to its branches. Shorter links
          // stay on the inside so they never run through a node's label.
          const lane = px !== cx ? (px + cx) / 2
            : parent === 'classical_mechanics' ? 8 : px - 49;
          const startX = px + Math.sign(lane - px) * halfBox;
          const endX = cx + Math.sign(lane - cx) * halfBox;
          const offset = Math.sign(cy - py) * 9;
          edges += `<path data-from="${parent}" data-to="${id}" class="${met ? 'is-met' : 'is-pending'}" d="M${startX} ${py + offset} H${lane} V${cy - offset} H${endX}"/>`;
        }
        const accent = TECH_CAT_ACCENTS[spec.category];
        const name = esc(tTech(id));
        const reqsPlain = parents.length ? t('tech.locked', { reqs: parents.join(' · ') }) : '';
        const benefitPlain = techBadges(spec).map(formatResourceTextPlain);
        const benefitHtml = techEffectBadgesHtml(spec, catalog);
        const iconColor = done || active || available ? accent : '#6f87a3';
        const stateBadge = done
          ? `<span class="tech-node-badge is-done">${ti('circle-check', { size: 13, color: '#5ce0a0' })}</span>`
          : active
            ? `<span class="tech-node-badge is-active">${ti('microscope', { size: 10, color: '#4fd1c5' })}</span>`
            : '';

        nodes += `<button type="button" data-key="node-${id}" data-tech="${id}" aria-pressed="${id === openTech}"
          aria-label="${name}, ${esc(status)}, ${pct}%. ${esc(reqsPlain)} ${esc(benefitPlain.join(', '))}"
          class="tech-node ${done ? 'is-done' : active ? 'is-active' : available ? 'is-ready' : 'is-locked'}"
          style="left:${cx - halfW}px;top:${cy - halfBox}px;width:${TECH_NODE_W}px;--slot-accent:${accent}">
          <span class="tech-node-box">
            ${ti(icon, { size: 20, color: iconColor })}
            ${stateBadge}
            ${!done && progress > 0 ? `<span class="tech-node-bar"><span style="width:${pct}%"></span></span>` : ''}
          </span>
          <span class="tech-node-name">${name}</span>
        </button>`;

        const actionBtnHtml = active
          ? `<button type="button" class="btn-sm danger icon-inline-btn" data-action="toggle-tech" data-tech="${id}">
              ${ti('player-stop', { size: 12 })}
              <span>${esc(t('tech.stop'))}</span>
            </button>`
          : available
            ? `<button type="button" class="btn-sm primary icon-inline-btn" data-action="toggle-tech" data-tech="${id}" ${reserved ? 'disabled' : ''}>
                ${ti('microscope', { size: 12 })}
                <span>${esc(t('tech.select'))}</span>
              </button>`
            : '';

        details += `<div class="tech-detail" data-key="detail-${id}" data-detail="${id}" ${id === openTech ? '' : 'hidden'}>
          <div class="tech-detail-head">
            <div class="tech-card-head">
              ${ti(icon, { size: 15, color: accent })}
              <strong>${name}</strong>
              <span class="tier-tag">T${spec.tier}</span>
            </div>
            <button type="button" class="close-x tech-detail-close" data-tree-close="1" aria-label="${esc(t('window.close'))}">
              ${ti('circle-x', { size: 14, color: '#9ab0c9' })}
            </button>
          </div>
          ${done
            ? `<div class="tech-detail-status is-done">${ti('circle-check', { size: 12, color: '#5ce0a0' })}<span>${esc(t('tech.completed'))}</span></div>`
            : `<div class="tech-node-progress">
                <span>${Math.floor(progress)}/${spec.cost}${eta ? ` · ${esc(eta)}` : ''}</span>
                <span>${pct}%</span>
              </div>
              <div class="queue-progress-track"><span style="width:${pct}%;background:${active ? '#4fd1c5' : accent}"></span></div>`
          }
          ${!done && !available && reqsPlain ? `<div class="tech-parents">${esc(reqsPlain)}</div>` : ''}
          <div class="tech-badges">${benefitHtml.map((b) => `<span>${b}</span>`).join('')}</div>
          ${theoryOutlookHtml(spec, catalog)}
          ${actionBtnHtml ? `<div class="tech-detail-actions">${actionBtnHtml}</div>` : ''}
        </div>`;
      }
      const canvasHeight = centerY(TECH_MAP.proximity_mines[1]) + halfBox + 38;
      patchHtml(container, `<div class="tech-panel-layout has-tree" data-key="tech-layout">
        ${subTabBarHtml}
        <section class="tech-tree" data-key="tech-tree" data-open-tech="${esc(openTech)}" data-open-mode="${esc(openMode)}" aria-label="${esc(t('tech.subtab_tree'))}">
          <div class="tech-viewport" tabindex="0" role="region" aria-label="${esc(t('tech.subtab_tree'))}">
            <div class="tech-canvas" style="width:${TECH_CANVAS_W}px;height:${canvasHeight}px">
              <svg aria-hidden="true" width="100%" height="100%">${edges}</svg>
              <div class="tech-gate-band">${esc(t('tech.extraction_path'))}</div>
              ${nodes}
            </div>
          </div>
          <div class="tech-popover" data-key="tech-popover" role="dialog" ${openTech ? '' : 'hidden'}>${details}</div>
        </section>
      </div>`);
      const treeEl = container.querySelector<HTMLElement>('.tech-tree')!;
      if (!previous) bindTechMap(treeEl);
      if (openTech) positionTechPopover(treeEl);
      return;
    }

    const availableTechs = catalog.techs
      .filter(
        (spec) =>
          canResearch(ship.completed_tech_mask, spec, catalog) &&
          !ship.active_projects.includes(spec.id),
      )
      .sort((a, b) => {
        const gateA = gatePath.includes(a.id);
        const gateB = gatePath.includes(b.id);
        if (gateA !== gateB) return gateA ? -1 : 1;
        const progA = ship.tech_progress[catalog.techs.indexOf(a)] ?? 0;
        const progB = ship.tech_progress[catalog.techs.indexOf(b)] ?? 0;
        if ((progA > 0) !== (progB > 0)) return progA > 0 ? -1 : 1;
        if (a.tier !== b.tier) return a.tier - b.tier;
        return catalog.techs.indexOf(a) - catalog.techs.indexOf(b);
      });

    const activeResearchSp =
      ship.active_special_project !== null
        ? view.special_projects.find(
            (p) =>
              p.id === ship.active_special_project &&
              catalog.special_projects.find((spec) => spec.id === p.kind)?.queue === 'research',
          )
        : undefined;
    const activeSpQueueHtml = activeResearchSp
      ? (() => {
          const spPct = Math.min(
            100,
            Math.round((activeResearchSp.progress / Math.max(1, activeResearchSp.work_required)) * 100),
          );
          const rem = Math.max(0, activeResearchSp.work_required - activeResearchSp.progress);
          const spEta =
            ship.rates.research_rate > 0
              ? t('tech.eta', { dur: formatDurationYears(rem / ship.rates.research_rate) })
              : '—';
          return `<button type="button" class="tech-queue-slot is-busy is-special" style="--slot-accent:#c084fc" data-key="rslot-sp-${activeResearchSp.id}" data-action="cancel-special-project" title="${esc(t('sp.stop'))}">
            <div class="tech-cat-tile is-sm">
              ${ti('flask-2', { size: 14, color: '#c084fc' })}
            </div>
            <div class="tech-queue-main">
              <div class="tech-queue-head">
                <strong class="tech-card-name">${esc(tSpecialProject(activeResearchSp.kind))}</strong>
                <span class="mono-val">${spPct}% <span class="muted-tiny">· ${esc(spEta)}</span></span>
              </div>
              <div class="queue-progress-track"><span style="width:${spPct}%;background:#c084fc"></span></div>
            </div>
          </button>`;
        })()
      : '';

    const queueSlotHtml = activeSpQueueHtml || (() => {
      const tid = ship.active_projects[0];
      if (!tid) {
        return `<div class="tech-queue-slot is-idle" data-key="rslot-0">
          ${ti('microscope', { size: 14, color: '#e6b85c' })}
          <span class="tech-queue-idle-text">${esc(t('tech.slot_empty'))}</span>
        </div>`;
      }
      const spec = catalog.techs.find((item) => item.id === tid);
      const tIdx = spec ? catalog.techs.indexOf(spec) : -1;
      const prog = tIdx >= 0 ? (ship.tech_progress[tIdx] ?? 0) : 0;
      const cost = spec?.cost ?? 1;
      const pct = Math.min(100, Math.round((prog / Math.max(1, cost)) * 100));
      const rem = Math.max(0, cost - prog);
      const eta =
        ratePerProject > 0
          ? t('tech.eta', { dur: formatDurationYears(rem / ratePerProject) })
          : '—';
      const accent = spec ? TECH_CAT_ACCENTS[spec.category] : '#4fd1c5';
      const catLabel = spec ? tTechCategory(spec.category) : '';
      const catIcon = spec ? techCategoryIconName(spec.category) : 'microscope';

      return `<button type="button" class="tech-queue-slot is-busy ${spec?.unlocks_gate_activation ? 'is-special' : ''}" style="--slot-accent:${accent}" data-key="rslot-0" data-action="toggle-tech" data-tech="${tid}" title="${esc(t('tech.click_to_stop'))}" aria-label="${esc(`${t('tech.stop')}: ${tTech(tid)}`)}">
        <div class="tech-cat-tile is-sm" title="${esc(catLabel)}">
          ${ti(catIcon, { size: 14, color: accent, title: catLabel })}
        </div>
        <div class="tech-queue-main">
          <div class="tech-queue-head">
            <strong class="tech-card-name">${esc(tTech(tid))}</strong>
            <span class="mono-val">${pct}% <span class="muted-tiny">· ${esc(eta)}</span></span>
          </div>
          <div class="queue-progress-track"><span style="width:${pct}%;background:${accent}"></span></div>
          ${spec ? theoryOutlookHtml(spec, catalog) : ''}
        </div>
      </button>`;
    })();

    const availableCardsHtml =
      availableTechs.length === 0
        ? `<p class="muted-note tech-empty-note" data-key="tech-avail-empty">${esc(
            completedTechs.length >= catalog.techs.length
              ? t('tech.all_completed')
              : t('tech.available_empty'),
          )}</p>`
        : availableTechs
            .map((spec) => {
              const idx = catalog.techs.indexOf(spec);
              const prog = ship.tech_progress[idx] ?? 0;
              const pct = Math.min(100, Math.round((prog / Math.max(1, spec.cost)) * 100));
              const rem = Math.max(0, spec.cost - prog);
              const eta =
                ratePerProject > 0
                  ? t('tech.eta', { dur: formatDurationYears(rem / ratePerProject) })
                  : null;
              const accent = TECH_CAT_ACCENTS[spec.category];
              const catLabel = tTechCategory(spec.category);
              const badgesHtml = techEffectBadgesHtml(spec, catalog)
                .map((b) => `<span>${b}</span>`)
                .join('');

              return `<button type="button" class="tech-option-card is-selectable ${spec.unlocks_gate_activation ? 'is-special' : ''}" style="--slot-accent:${accent}" data-key="tech-${spec.id}" data-action="toggle-tech" data-tech="${spec.id}" ${reserved ? 'disabled' : ''} title="${esc(t(reserved ? 'tech.reserved' : 'tech.click_to_select'))}">
                <div class="tech-cat-tile" title="${esc(catLabel)}">
                  ${ti(techCategoryIconName(spec.category), { size: 16, color: accent, title: catLabel })}
                </div>
                <div class="tech-card-main">
                  <div class="tech-card-head">
                    <span class="tech-card-name">${esc(tTech(spec.id))}</span>
                    <span class="tier-tag">T${spec.tier}</span>
                    <span class="muted-tiny tech-card-cost">${Math.round(prog)}/${spec.cost}${eta ? ` · ${esc(eta)}` : ''}</span>
                  </div>
                  <div class="tech-badges">${badgesHtml}</div>
                  ${theoryOutlookHtml(spec, catalog)}
                  ${prog > 0 ? `<div class="mini-bar" data-key="tech-bar-${spec.id}"><span style="width:${pct}%;background:${accent}"></span></div>` : ''}
                </div>
              </button>`;
            })
            .join('');

    // Extraction Tech Roadmap (guides players directly toward Warp Gate Activation win condition)
    const gateUnlocked = hasTech(ship.completed_tech_mask, 'warp_gate_activation', catalog);
    const roadmapStepsHtml = gatePath
      .map((tid) => {
        const done = hasTech(ship.completed_tech_mask, tid, catalog);
        const active = ship.active_projects.includes(tid);
        const spec = catalog.techs.find((item) => item.id === tid);
        const avail = spec ? canResearch(ship.completed_tech_mask, spec, catalog) : false;
        const cls = done ? 'is-done' : active ? 'is-active' : avail ? 'is-avail' : 'is-locked';
        return `<button type="button" class="roadmap-chip ${cls}" data-action="${avail || active ? 'toggle-tech' : ''}" data-tech="${tid}" ${reserved || done || (!avail && !active) ? 'disabled' : ''} title="${esc(tTech(tid))}">
          ${done ? ti('circle-check', { size: 11, color: '#5ce0a0' }) : active ? ti('microscope', { size: 11, color: '#4fd1c5' }) : avail ? ti('player-play', { size: 10, color: '#f6d591' }) : tid === 'warp_gate_activation' ? ti('aperture', { size: 11, color: '#e6b85c' }) : ti('lock', { size: 10, color: '#849bb5' })}
          <span>${esc(tTech(tid))}</span>
        </button>`;
      })
      .join('');

    const roadmapHtml = `
      <section class="panel-block tech-roadmap-block ${gateUnlocked ? 'is-complete' : ''}" data-key="tech-roadmap">
        <div class="block-head">
          <h3 class="row-title-with-icon">${ti('aperture', { size: 13, color: '#e6b85c' })}${esc(t('tech.extraction_path'))}</h3>
          ${gateUnlocked ? `<span class="meta-pill good">${esc(t('tech.completed'))}</span>` : ''}
        </div>
        ${gateUnlocked ? '' : `<div class="roadmap-chain">${roadmapStepsHtml}</div>`}
      </section>
    `;

    patchHtml(
      container,
      `
      <div class="tech-panel-layout" data-key="tech-layout">
        ${subTabBarHtml}
        ${roadmapHtml}
        <section class="panel-block tech-queue-block" data-key="tech-summary">
          <div class="block-head">
            <h3 class="row-title-with-icon">${ti('microscope', { size: 14 })}${esc(t('tech.title'))}</h3>
            <div class="tech-rate-group">
              ${pulsarPct > 0 ? `<span class="meta-pill pulsar-pill row-title-with-icon" data-key="pulsar-pill">${ti('sparkles', { size: 11 })}${esc(t('tech.pulsar_boost', { pct: pulsarPct }))}</span>` : ''}
              <span class="mono-val">${esc(t('tech.rate', { rate: ratePerYear(ship.rates.research_rate).toFixed(2) }))}</span>
            </div>
          </div>
          <div class="tech-queue-list" data-key="rslots">${queueSlotHtml}</div>
          ${reserved ? `<p class="muted-note">${esc(t('tech.reserved'))}</p>` : ''}
        </section>
        <section class="tech-options-panel" data-key="tech-options-panel">
          <div class="block-head">
            <h3>${esc(t('tech.available_title'))}</h3>
          </div>
          <div class="tech-options-scroll" data-key="tech-options-scroll">
            ${availableCardsHtml}
          </div>
        </section>
      </div>
    `,
    );
    return;
  }

  /* =========================================================
     NAVIGATION (Fuel projection & orders)
     ========================================================= */
  if (tab === 'nav') {
    const preview = view.route_preview;
    const firstStop = ship.route[0];
    const hasBlockedQueue = ship.route.length > 1 && firstStop?.kind === 'follow_ship';
    const plan = routePlan(preview.samples);

    const stopsHtml =
      ship.route.length === 0
        ? `<p class="muted-note" data-key="route-empty">${esc(t('nav.route_empty'))}</p>`
        : `${
            hasBlockedQueue
              ? `<div class="alert-banner warn nav-hold-banner" data-key="nav-hold-warn">
                  <span>${esc(t('nav.hold_warning'))}</span>
                  <button type="button" class="btn-sm primary" data-action="remove-stop" data-index="0">${esc(t('nav.depart_now'))}</button>
                </div>`
              : ''
          }${routeFuelCurve(view, plan)}<ol class="route-orders" data-key="route-list">${ship.route
            .map((stop, idx) => {
              const name = formatRouteStop(stop, view, idx < ship.route.length - 1);
              const remove = esc(t('nav.remove', { name }));
              const arrival = plan.arrivals[idx];
              const timing = arrival ? routeTime(arrival.elapsed)
                : idx === 0 && (ship.nav_mode === 'following' || ship.nav_mode === 'orbiting')
                  ? t(ship.nav_mode === 'following' ? 'nav.mode_following' : 'nav.mode_orbiting')
                  : t('nav.no_eta');
              return `<li data-key="route-${idx}">
                <div class="route-row">
                  <span class="route-pin">${idx + 1}</span>
                  ${ti(routeStopIconName(stop.kind), { size: 14 })}
                  <strong>${esc(name)}</strong>
                  <span class="route-eta">${esc(timing)}</span>
                  <button type="button" class="icon-chip-btn" data-action="remove-stop" data-index="${idx}" title="${remove}" aria-label="${remove}">
                    ${ti('circle-x', { size: 16 })}
                  </button>
                </div>
              </li>`;
            }).join('')}</ol>`;

    const speedPresets = [
      { label: t('nav.preset_eco'), speed: 56 },
      { label: t('nav.preset_std'), speed: 104 },
      { label: t('nav.preset_burn'), speed: 152 },
    ];
    const presetsHtml = speedPresets
      .map(
        (p) => `<button type="button" class="horizon-btn ${Math.abs(ship.cruise_speed - p.speed) <= 8 ? 'is-active' : ''}" data-action="set-speed-preset" data-speed="${p.speed}">${esc(p.label)}</button>`,
      )
      .join('');

    const navBadgeClass =
      ship.nav_mode === 'orbiting' || ship.nav_mode === 'following'
        ? 'good'
        : ship.nav_mode === 'autopilot'
          ? 'cyan'
          : '';
    const navModeLabel =
      ship.nav_mode === 'orbiting'
        ? t('nav.mode_orbiting')
        : ship.nav_mode === 'following'
          ? t('nav.mode_following')
          : ship.nav_mode === 'autopilot'
            ? t('nav.mode_autopilot')
            : t('nav.mode_manual');
    const previewEta = formatDurationYears(preview.estimated_time);

    patchHtml(
      container,
      `
      <section class="panel-block" data-key="nav-ctrl">
        <div class="block-head">
          <h3 class="row-title-with-icon">${ti('compass', { size: 14 })}${esc(t('nav.title'))}</h3>
          <span class="meta-pill ${navBadgeClass}">
            ${esc(navModeLabel)}
          </span>
        </div>

        <div class="range-label">
          <span>${esc(t('nav.cruise_speed'))}</span>
          <div class="row-title-with-icon">
            <span class="mono-val">${Math.round(ship.cruise_speed)} km/s</span>
            <div class="horizon-group">${presetsHtml}</div>
          </div>
        </div>
        <input class="range-input" aria-label="${esc(t('nav.cruise_speed'))}" type="range" min="42" max="158" step="4" value="${Math.round(ship.cruise_speed)}" data-range="cruise-speed" />

        <div class="nav-metrics-grid">
          <div class="metric-card ${preview.runs_out_of_fuel ? 'is-warn' : ''}">
            <span class="metric-card-lbl">${ti('flame', { size: 12 })}${esc(t('nav.fuel_est'))}</span>
            <strong>${renderResourceTextHtml(
              preview.runs_out_of_fuel
                ? t('nav.fuel_warn', {
                    cost: preview.estimated_fuel_cost.toFixed(1),
                    eta: previewEta,
                  })
                : t('nav.fuel_ok', {
                    cost: preview.estimated_fuel_cost.toFixed(1),
                    eta: previewEta,
                  }),
              12,
            )}</strong>
          </div>
          <div class="metric-card ${preview.fuel_after < ship.caps.fuel * 0.18 ? 'is-warn' : ''}">
            <span class="metric-card-lbl">${renderResourceTextHtml(t('nav.fuel_after'), 12)}</span>
            <strong>${preview.fuel_after.toFixed(1)} <span class="tel-sub">/${Math.round(ship.caps.fuel)}</span></strong>
          </div>
        </div>
        ${preview.impact_hazard ? `<div class="alert-banner danger row-title-with-icon" data-key="hazard-alert">${ti('alert-triangle', { size: 15 })}${esc(t('nav.hazard_warn'))}</div>` : ''}
      </section>

      <section class="panel-block" data-key="nav-route">
        <div class="block-head">
          <h3>${esc(t('nav.route_stops', { count: ship.route.length }))}</h3>
          ${
            ship.route.length > 0
              ? `<button aria-keyshortcuts="K" type="button" class="icon-chip-btn" data-key="clear-route-btn" data-action="clear-route" title="${esc(t('nav.clear_route'))}" aria-label="${esc(t('nav.clear_route'))}">${ti('trash', { size: 14 })}</button>`
              : ''
          }
        </div>
        ${stopsHtml}
      </section>
    `,
    );
    return;
  }

  /* =========================================================
     COMBAT (Stellaris Fire Control, Battery Grid & Contacts)
     ========================================================= */
  if (tab === 'combat') {
    const lockedContact = view.contacts.find((c) => c.id === ship.target_ship);
    const weaponRows: string[] = [];
    const launcher = mineStatus(ship, catalog);
    const hasReadyMine = launcher === 'ready';
    let maxWeaponRange = 0;

    ship.slots.forEach((slot, i) => {
      if (slot.state !== 'active') return;
      const spec = blueprintSpec(catalog, slot.module.blueprint);
      if (!spec?.weapon) return;
      const cd = ship.weapon_cooldowns[i] ?? 0;
      const pct = cd <= 0 ? 100 : Math.max(0, Math.round((1 - cd / spec.weapon.cooldown) * 100));
      if (slot.enabled && spec.kind !== 'mine_launcher' && spec.weapon.range > maxWeaponRange) {
        maxWeaponRange = spec.weapon.range;
      }
      const accent = FACILITY_ACCENTS[spec.kind];

      weaponRows.push(`<div class="weapon-card ${slot.enabled ? '' : 'is-off'}" style="--slot-accent:${accent}" data-key="weapon-${i}">
        <div class="weapon-title">
          <strong class="row-title-with-icon">${ti(facilityIconName(spec.kind), { size: 14 })}${esc(tBlueprint(slot.module.blueprint))}</strong>
          <button type="button" class="icon-chip-btn ${slot.enabled ? 'is-on' : ''}" data-action="toggle-slot" data-slot="${i}" data-enabled="${slot.enabled ? '0' : '1'}" title="${esc(slot.enabled ? t('ship.slot_on') : t('ship.slot_off'))}" aria-label="${esc(slot.enabled ? t('ship.slot_on') : t('ship.slot_off'))}">
            ${ti(slot.enabled ? 'toggle-right' : 'toggle-left', { size: 15 })}
          </button>
        </div>
        <div class="weapon-sub">
          <span>${Math.round(spec.weapon.range)}km · ${Math.round(spec.weapon.damage)} dmg</span>
          <span class="mono-val">${cd <= 0 ? ti('circle-check', { size: 13, title: t('combat.ready') }) : esc(formatDurationYears(cd))}</span>
        </div>
        <div class="mini-bar"><span style="width:${pct}%;background:${accent}"></span></div>
      </div>`);
    });

    const sortedContacts = [...view.contacts].sort(
      (a, b) =>
        Math.hypot(a.pos.x - ship.pos.x, a.pos.y - ship.pos.y) -
        Math.hypot(b.pos.x - ship.pos.x, b.pos.y - ship.pos.y),
    );

    const contactsHtml =
      sortedContacts.length === 0
        ? `<p class="muted-note" data-key="contacts-empty">${esc(t('combat.no_contacts', { range: Math.round(ship.sensor_range) }))}</p>`
        : `<div class="contact-list" data-key="contacts-list">${sortedContacts
            .map((c) => {
              const dist = Math.hypot(c.pos.x - ship.pos.x, c.pos.y - ship.pos.y);
              const locked = ship.target_ship === c.id;
              const inRange = maxWeaponRange > 0 && dist <= maxWeaponRange;
              const hpPct = Math.max(0, Math.min(100, Math.round((c.hp / Math.max(1, c.max_hp)) * 100)));
              return `<div class="contact-card ${locked ? 'is-locked-target' : ''}" style="--slot-accent:${esc(c.color)}" data-key="contact-${c.id}">
                <div class="contact-top">
                  <span class="civ-dot" style="background:${esc(c.color)}"></span>
                  <strong>${esc(c.name)}</strong>
                  ${inRange ? `<span class="meta-pill danger-pill">${esc(t('combat.in_range'))}</span>` : ''}
                  <span class="mono-val">${Math.round(dist)} km</span>
                </div>
                <div class="contact-meta">
                  <span class="cost-chip">${ti('shield-half', { size: 12, color: hpPct < 35 ? '#ef6c72' : '#5ce0a0' })}${Math.round(c.hp)}/${Math.round(c.max_hp)}</span>
                  ${c.exposed_by_pulsar ? `<span class="pulsar-tag row-title-with-icon" data-key="pulsar">${ti('sparkles', { size: 12 })}${esc(t('combat.pulsar_tag'))}</span>` : ''}
                </div>
                <div class="mini-bar"><span style="width:${hpPct}%;background:${hpPct < 35 ? '#ef6c72' : '#5ce0a0'}"></span></div>
                <div class="contact-actions">
                  <button type="button" class="btn-sm icon-inline-btn ${locked ? 'danger' : 'primary'}" data-action="lock-target" data-ship="${c.id}">
                    ${ti('target', { size: 12, color: locked ? '#ef6c72' : '#4fd1c5' })}
                    <span>${esc(t('combat.lock'))}</span>
                  </button>
                  <button type="button" class="btn-sm icon-inline-btn" data-action="follow-ship" data-ship="${c.id}">
                    ${ti('navigation', { size: 12 })}
                    <span>${esc(t('combat.follow'))}</span>
                  </button>
                  <button type="button" class="btn-sm icon-inline-btn" data-action="locate-point" data-x="${Math.round(c.pos.x)}" data-y="${Math.round(c.pos.y)}" title="${esc(t('combat.locate'))}">
                    ${ti('eye', { size: 12 })}
                    <span>${esc(t('combat.locate'))}</span>
                  </button>
                </div>
              </div>`;
            })
            .join('')}</div>`;

    const jamPct = Math.round(ship.drone_jamming * 100);
    const mineTitle = hasReadyMine
      ? t('action.deploy_mine')
      : launcher === 'blocked'
        ? t('combat.mine_recharging')
        : t('combat.mine_need_module');
    patchHtml(
      container,
      `
      <section class="panel-block" data-key="combat-ctrl">
        <div class="block-head">
          <h3 class="row-title-with-icon">${ti('target', { size: 14 })}${esc(t('combat.title'))}</h3>
          <span class="meta-pill cyan" title="${esc(t('combat.jamming_tip', { pct: jamPct }))}">${ti('radar', { size: 11 })} ${esc(t('combat.jamming_short', { pct: jamPct }))}</span>
        </div>

        <label class="toggle-row">
          <input type="checkbox" data-toggle="auto-engage" ${ship.auto_engage ? 'checked' : ''} />
          <span>${esc(t('combat.auto_engage'))} <kbd class="inline-hotkey">N</kbd></span>
        </label>

        <div class="metric-box ${lockedContact ? 'is-target-box' : ''}">
          <span class="row-title-with-icon">
            ${lockedContact ? `<span class="civ-dot" style="background:${esc(lockedContact.color)}"></span>` : ''}
            ${esc(lockedContact ? t('combat.target_locked', { name: lockedContact.name }) : t('combat.target_none'))}
          </span>
          ${
            ship.target_ship !== null
              ? `<button type="button" class="chip-btn" data-key="clear-target-btn" data-action="clear-target">${esc(t('combat.clear_target'))}</button>`
              : ''
          }
        </div>
      </section>

      <section class="panel-block" data-key="combat-weapons">
        <div class="block-head">
          <h3>${esc(t('combat.weapons_title'))}</h3>
          <button type="button" class="btn-sm primary icon-inline-btn" data-action="deploy-mine" ${hasReadyMine ? '' : 'disabled'} title="${esc(mineTitle)}">
            ${ti('bomb', { size: 13 })}
            <span>${esc(t('combat.deploy_mine'))}</span>
          </button>
        </div>
        ${weaponRows.length > 0 ? `<div class="weapon-grid" data-key="weapon-list">${weaponRows.join('')}</div>` : `<p class="muted-note" data-key="weapons-empty">${esc(t('combat.no_weapons'))}</p>`}
      </section>

      <section class="panel-block" data-key="combat-contacts">
        <div class="block-head">
          <h3>${esc(t('combat.contacts_title', { count: view.contacts.length }))}</h3>
        </div>
        ${contactsHtml}
      </section>
    `,
    );
    return;
  }
}

export function theoryOutlookHtml(spec: TechSpec, catalog: StaticCatalog): string {
  if (spec.category !== 'theoretical_physics') return '';
  const next = catalog.techs
    .filter((tech) => tech.prereq_a === spec.id || tech.prereq_b === spec.id)
    .sort((a, b) => a.tier - b.tier || a.cost - b.cost)
    .map((tech) => tTech(tech.id));
  return `<div class="muted-tiny">${esc(t('tech.leads_to', { techs: next.join(' · ') }))}</div>`;
}

export function techEffectBadges(spec: TechSpec, catalog: StaticCatalog): string[] {
  const gatePath = gateResearchPath(catalog);
  const badges: string[] = [];
  if (spec.unlocks_gate_activation) badges.push(t('tech.gate_badge'));
  else if (gatePath.includes(spec.id)) badges.push(t('tech.gate_path'));
  if (spec.unlocks_blueprint) badges.push(t('tech.bp_badge', { bp: tBlueprint(spec.unlocks_blueprint) }));
  if (spec.sensor_bonus > 0) badges.push(t('tech.sensor_gain', { value: spec.sensor_bonus }));
  if (spec.fuel_efficiency_bonus > 0) badges.push(t('tech.fuel_gain', { pct: Math.round(spec.fuel_efficiency_bonus * 100) }));
  if (spec.solar_refuel_bonus > 0) badges.push(t('tech.solar_gain', { pct: Math.round(spec.solar_refuel_bonus * 100) }));
  if (spec.bio_efficiency_bonus > 0) badges.push(t('tech.bio_gain', { pct: Math.round(spec.bio_efficiency_bonus * 100) }));
  if (spec.mining_bonus > 0) badges.push(t('tech.mining_gain', { pct: Math.round(spec.mining_bonus * 100) }));
  if (spec.max_hp_bonus > 0) badges.push(t('tech.hull_gain', { value: spec.max_hp_bonus }));
  if (spec.research_bonus > 0) badges.push(t('tech.research_gain', { pct: Math.round(spec.research_bonus * 100) }));
  return badges;
}

export function techEffectBadgesHtml(spec: TechSpec, catalog: StaticCatalog): string[] {
  return techEffectBadges(spec, catalog).map((b) => renderResourceTextHtml(b, 12));
}

const gatePaths = new WeakMap<StaticCatalog, readonly TechId[]>();

export function gateResearchPath(catalog: StaticCatalog): readonly TechId[] {
  const cached = gatePaths.get(catalog);
  if (cached) return cached;
  const required = new Set<TechSpec>();
  function visit(spec: TechSpec): void {
    if (required.has(spec)) return;
    required.add(spec);
    for (const id of [spec.prereq_a, spec.prereq_b]) {
      if (!id) continue;
      const parent = catalog.techs.find((tech) => tech.id === id);
      if (parent) visit(parent);
    }
  }
  for (const spec of catalog.techs) if (spec.unlocks_gate_activation) visit(spec);
  const path = [...required].sort((a, b) => a.tier - b.tier).map((spec) => spec.id);
  gatePaths.set(catalog, path);
  return path;
}

function missionObjective(): string {
  return `<div class="inspect-head">${ti('aperture', { size: 17, color: ICON_COLORS.aperture })}
    <strong>${esc(t('mission.title'))}</strong></div>
    <p class="inspect-desc">${esc(t('mission.goal', { crew: GATE_MIN_ACTIVE_CREW }))}</p>`;
}

export function renderMissionBriefing(el: HTMLElement, view: PlayerView): void {
  const ship = view.self_ship;
  let target: PlayerView['planets'][number] | undefined;
  let best = Infinity;
  for (const planet of view.planets) {
    if (!planet.currently_visible || planet.kind !== 'habitable') continue;
    const distance = (planet.pos.x - ship.pos.x) ** 2 + (planet.pos.y - ship.pos.y) ** 2;
    if (distance < best) {
      best = distance;
      target = planet;
    }
  }
  el.hidden = false;
  patchHtml(el, `
    <button type="button" class="close-x briefing-close" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 16 })}</button>
    ${missionObjective()}
    <p class="inspect-desc">${renderResourceTextHtml(t('mission.supply'), 13)}</p>
    ${target ? `<button type="button" class="btn-sm primary supply-target" data-inspect-planet="${target.id}">
      ${ti('leaf', { size: 15 })}${esc(t('mission.inspect', { name: target.name }))}</button>` : ''}
  `);
}

function flightFeedback(view: PlayerView): string {
  const ship = view.self_ship;
  const preview = view.route_preview;
  const hazard = preview.impact_hazard || preview.runs_out_of_fuel;
  const status = ship.nav_mode === 'orbiting' ? t('nav.mode_orbiting')
    : ship.nav_mode === 'autopilot' ? t('nav.mode_autopilot') : t('nav.mode_manual');
  return `<div class="flight-feedback${hazard ? ' is-risk' : ''}" data-key="flight-feedback">
    <strong>${esc(status)}</strong>
    <span>${renderResourceTextHtml(t('nav.fuel_after'), 12)}: ${preview.fuel_after.toFixed(1)} · ${esc(formatDurationYears(preview.estimated_time))}</span>
    ${preview.impact_hazard ? `<strong>${esc(t('nav.hazard_warn'))}</strong>` : ''}
    ${preview.runs_out_of_fuel ? `<strong>${renderResourceTextHtml(t('mission.dry'), 12)}</strong>` : ''}
  </div>`;
}

export function renderContextInspector(
  el: HTMLElement,
  selection: ChartSelection,
  view: PlayerView,
  catalog: StaticCatalog,
): void {
  if (selection.kind === 'none') {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const ship = view.self_ship;
  const next = ship.route[0];

  if (selection.kind === 'star') {
    const s = view.stars.find((st) => st.id === selection.starId);
    if (!s) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(s.pos.x - ship.pos.x, s.pos.y - ship.pos.y);
    const defaultR = Math.round(s.radius + 115);
    const sp = view.special_projects.find(
      (proj) => proj.host.kind === 'star' && proj.host.star_id === s.id,
    );
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti(s.is_pulsar ? 'sparkles' : 'sun', { size: 16 })}
        <strong>${esc(s.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${renderResourceTextHtml(s.is_pulsar ? t('inspect.star_pulsar') : t('inspect.star_normal'), 13)}</p>
      ${sp ? renderSpecialProjectCard(sp, catalog) : ''}
      ${next?.kind === 'orbit_star' && next.star_id === s.id ? flightFeedback(view) : ''}
      <div class="inspect-actions" data-key="inspect-actions-star">
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="order-orbit-star" data-id="${s.id}" data-radius="${defaultR}"><span>${esc(t('inspect.orbit_star'))}</span><kbd>O</kbd></button>
        <button type="button" class="btn-sm" data-action="queue-orbit-star" data-id="${s.id}" data-radius="${defaultR}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'planet') {
    const p = view.planets.find((pl) => pl.id === selection.planetId);
    if (!p) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(p.pos.x - ship.pos.x, p.pos.y - ship.pos.y);
    const defaultR = Math.round(Math.max(46, p.radius * 2.1 + 26));
    const sp = view.special_projects.find(
      (proj) => proj.host.kind === 'planet' && proj.host.planet_id === p.id,
    );
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti(p.kind === 'habitable' ? 'leaf' : p.kind === 'rocky' ? 'diamond' : 'world', { size: 16 })}
        <strong>${esc(p.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${renderResourceTextHtml(tPlanetKind(p.kind), 13)}</p>
      ${p.kind === 'habitable' ? `<p class="inspect-desc">${renderResourceTextHtml(t('mission.net', { rate: formatSignedPerYear(ship.rates.biomass_net) }), 13)}${esc(t('time.per_year'))}</p>` : ''}
      ${sp ? renderSpecialProjectCard(sp, catalog) : ''}
      ${next?.kind === 'orbit_planet' && next.planet_id === p.id ? flightFeedback(view) : ''}
      <div class="inspect-actions" data-key="inspect-actions-planet">
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="order-orbit-planet" data-id="${p.id}" data-radius="${defaultR}"><span>${esc(t('inspect.orbit_planet'))}</span><kbd>O</kbd></button>
        <button type="button" class="btn-sm" data-action="queue-orbit-planet" data-id="${p.id}" data-radius="${defaultR}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'gate') {
    const g = view.gates.find((gt) => gt.id === selection.gateId);
    if (!g) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(g.pos.x - ship.pos.x, g.pos.y - ship.pos.y);
    const status = g.status;
    const docked = ship.rates.docking_gate === g.id;
    const hasGateTech = hasTech(ship.completed_tech_mask, 'warp_gate_activation', catalog);
    const hasCrew = ship.rates.active_population >= GATE_MIN_ACTIVE_CREW;
    let desc = t('inspect.gate_unknown');
    let guidance = '';
    let progress = '';
    if (status?.state === 'active') {
      desc = t('inspect.gate_active', { duration: formatDurationYears((status.closes_at_tick - view.tick) / 60) });
    } else {
      if (status?.state === 'dormant') desc = t('inspect.gate_dormant');
      if (status?.state === 'activating') {
        const pct = gateActivationPercent(status, catalog);
        const own = status.by_ship === ship.id;
        desc = t(own ? 'inspect.gate_own_progress' : 'inspect.gate_rival_progress', { pct });
        progress = `<progress class="gate-progress" max="100" value="${pct}" aria-label="${esc(desc)}"></progress>`;
      }

      if (!hasGateTech) guidance = t('inspect.gate_tech', { crew: GATE_MIN_ACTIVE_CREW });
      else if (!hasCrew) {
        guidance = t(ship.biomass_depleted ? 'inspect.gate_biomass' : 'inspect.gate_crew', { crew: GATE_MIN_ACTIVE_CREW });
      } else if (status?.state === 'activating' && status.by_ship !== ship.id) {
        guidance = t('inspect.gate_rival');
      } else {
        guidance = t(docked ? 'inspect.gate_hold' : 'inspect.gate_approach', {
          duration: formatDurationYears(catalog.gate_activate_time),
        });
      }
    }

    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti('aperture', { size: 16, color: g.status?.state === 'active' ? '#5ce0a0' : ICON_COLORS.aperture })}
        <strong>${esc(g.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(desc)}</p>
      ${progress}
      ${guidance ? `<p class="inspect-desc" data-key="gate-guidance">${renderResourceTextHtml(guidance, 13)}</p>` : ''}
      ${next?.kind === 'dock_gate' && next.gate_id === g.id ? flightFeedback(view) : ''}
      <div class="inspect-actions" data-key="inspect-actions-gate">
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="order-dock-gate" data-id="${g.id}"><span>${esc(t(status?.state === 'active' ? 'inspect.gate_extract' : 'inspect.dock_gate'))}</span><kbd>O</kbd></button>
        <button type="button" class="btn-sm" data-action="queue-dock-gate" data-id="${g.id}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'contact') {
    const c = view.contacts.find((co) => co.id === selection.shipId);
    if (!c) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(c.pos.x - ship.pos.x, c.pos.y - ship.pos.y);
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti('target', { size: 16 })}
        <strong>${esc(c.name)}</strong>
        <span class="mono-val cost-row">${Math.round(dist)} km <span class="cost-chip">${ti('shield-half', { size: 12 })}${Math.round(c.hp)}/${Math.round(c.max_hp)}</span></span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      ${c.exposed_by_pulsar ? `<p class="inspect-desc" data-key="inspect-desc">${esc(t('combat.pulsar_tag'))}</p>` : ''}
      <div class="inspect-actions" data-key="inspect-actions-contact">
        <button type="button" class="btn-sm danger icon-inline-btn" data-action="lock-target" data-ship="${c.id}"><span>${esc(t('inspect.lock_target'))}</span><kbd>L</kbd></button>
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="follow-ship" data-ship="${c.id}"><span>${esc(t('inspect.follow_ship'))}</span><kbd>O</kbd></button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'debris') {
    const d = view.debris.find((db) => db.id === selection.debrisId);
    if (!d) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(d.pos.x - ship.pos.x, d.pos.y - ship.pos.y);
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti('package', { size: 16 })}
        <strong>${esc(d.original_ship_name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <div class="inspect-desc cost-row" data-key="inspect-desc">
        <span class="cost-chip">${ti('flame', { size: 12 })}${Math.round(d.resources.fuel)}</span>
        <span class="cost-chip">${ti('leaf', { size: 12 })}${Math.round(d.resources.biomass)}</span>
        <span class="cost-chip">${ti('diamond', { size: 12 })}${Math.round(d.resources.mineral)}</span>
        <span class="cost-chip">${ti('package', { size: 12 })}${d.module_count}</span>
      </div>
      <div class="inspect-actions" data-key="inspect-actions-debris">
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="order-loot" data-id="${d.id}"><span>${esc(t('inspect.loot_debris'))}</span><kbd>O</kbd></button>
      </div>
    `,
    );
  }
}

export function bindPanelActions(
  root: HTMLElement,
  getView: () => PlayerView | null,
  cb: PanelCallbacks,
): void {
  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const btn = target?.closest<HTMLElement>('[data-action]') ?? null;
    if (!btn) return;
    if (btn instanceof HTMLButtonElement && btn.disabled) return;
    const view = getView();
    if (!view) return;
    const action = btn.dataset['action'];
    // Spectator/replay backstop: gameplay commands never fire from a read-only scope,
    // even in the gap before setPanelReadOnly re-runs on the next render.
    if (action !== undefined && GAMEPLAY_ACTIONS[action] === true && btn.closest(`.${READONLY_CLASS}`)) return;

    switch (action) {
      case 'toggle-slot': {
        event.stopPropagation();
        const idx = Number(btn.dataset['slot']);
        const enabled = btn.dataset['enabled'] === '1';
        cb.send({ type: 'toggle_slot', slot_index: idx, enabled });
        break;
      }
      case 'toggle-category': {
        event.stopPropagation();
        const enabled = btn.dataset['enabled'] === '1';
        const slotList = (btn.dataset['slots'] ?? '')
          .split(',')
          .map((s) => Number(s))
          .filter((n) => Number.isInteger(n) && n >= 0);
        for (const idx of slotList) {
          const slot = view.self_ship.slots[idx];
          if (slot && slot.state === 'active' && slot.enabled !== enabled) {
            cb.send({ type: 'toggle_slot', slot_index: idx, enabled });
          }
        }
        break;
      }
      case 'unequip-slot': {
        event.stopPropagation();
        const idx = Number(btn.dataset['slot']);
        cb.send({ type: 'unequip_slot', slot_index: idx });
        break;
      }
      case 'equip-item': {
        const itemId = Number(btn.dataset['item']);
        const emptyIdx = view.self_ship.slots.findIndex((s) => s.state === 'empty');
        if (emptyIdx < 0) return;
        cb.send({ type: 'equip_module', slot_index: emptyIdx, item_id: itemId });
        break;
      }
      case 'queue-bp': {
        const bp = btn.dataset['bp'];
        if (bp) cb.send({ type: 'queue_factory', blueprint: bp as BlueprintSpec['id'] });
        break;
      }
      case 'cancel-queue': {
        const idx = Number(btn.dataset['index']);
        cb.send({ type: 'cancel_factory_queue', queue_index: idx });
        break;
      }
      case 'toggle-tech': {
        const tid = btn.dataset['tech'] as TechId | undefined;
        if (!tid) return;
        if (!view.self_ship.max_research_projects) return;
        cb.send({ type: 'set_research_projects', projects: view.self_ship.active_projects.includes(tid) ? [] : [tid] });
        break;
      }
      case 'clear-route':
        cb.send({ type: 'clear_route' });
        break;
      case 'remove-stop': {
        const idx = Number(btn.dataset['index']);
        const next = view.self_ship.route.filter((_, i) => i !== idx);
        cb.send({ type: 'set_route', stops: next });
        break;
      }
      case 'set-speed-preset': {
        const spd = Number(btn.dataset['speed']);
        if (Number.isFinite(spd)) cb.send({ type: 'set_cruise_speed', speed: spd });
        break;
      }
      case 'lock-target': {
        const sid = Number(btn.dataset['ship']);
        const next = view.self_ship.target_ship === sid ? null : sid;
        cb.send({ type: 'set_target_ship', target_id: next });
        break;
      }
      case 'clear-target':
        cb.send({ type: 'set_target_ship', target_id: null });
        break;
      case 'follow-ship': {
        const sid = Number(btn.dataset['ship']);
        cb.send({
          type: 'set_route',
          stops: [{ kind: 'follow_ship', target_id: sid, stand_off: 360 }],
        });
        break;
      }
      case 'locate-point': {
        const x = Number(btn.dataset['x']);
        const y = Number(btn.dataset['y']);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          cb.focusWorldPoint?.(x, y);
        }
        break;
      }
      case 'deploy-mine': {
        cb.send(deployMine(view.self_ship));
        break;
      }
      case 'close-inspect':
        cb.clearSelection();
        break;
      case 'order-orbit-star':
      case 'queue-orbit-star': {
        const id = Number(btn.dataset['id']);
        const radius = Number(btn.dataset['radius']) || 200;
        const stop: RouteStop = { kind: 'orbit_star', star_id: id, radius, direction: 1 };
        cb.send(action === 'order-orbit-star' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-orbit-planet':
      case 'queue-orbit-planet': {
        const id = Number(btn.dataset['id']);
        const radius = Number(btn.dataset['radius']) || 64;
        const stop: RouteStop = { kind: 'orbit_planet', planet_id: id, radius, direction: 1 };
        cb.send(action === 'order-orbit-planet' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-dock-gate':
      case 'queue-dock-gate': {
        const id = Number(btn.dataset['id']);
        const stop: RouteStop = { kind: 'dock_gate', gate_id: id };
        cb.send(action === 'order-dock-gate' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-loot': {
        const id = Number(btn.dataset['id']);
        cb.send({ type: 'set_route', stops: [{ kind: 'loot_debris', debris_id: id }] });
        break;
      }
      case 'start-special-project': {
        const id = Number(btn.dataset['id']);
        if (Number.isInteger(id)) {
          cb.send({ type: 'start_special_project', project_id: id });
        }
        break;
      }
      case 'cancel-special-project': {
        cb.send({ type: 'cancel_special_project' });
        break;
      }
      case 'set-res-focus': {
        const focus = btn.dataset['focus'] as ResourceFocus | undefined;
        if (focus && cb.setResourceFocus) cb.setResourceFocus(focus);
        break;
      }
      case 'set-res-horizon': {
        const h = Number(btn.dataset['horizon']);
        if ((h === 60 || h === 120 || h === 300) && cb.setResourceHorizon) {
          cb.setResourceHorizon(h);
        }
        break;
      }
      case 'set-bp-filter': {
        const f = btn.dataset['bpFilter'] as BlueprintFilter | undefined;
        if (f && cb.setBlueprintFilter) cb.setBlueprintFilter(f);
        break;
      }
      case 'set-tech-subtab': {
        const st = btn.dataset['subtab'] as TechSubTab | undefined;
        if (st && cb.setTechSubTab) cb.setTechSubTab(st);
        break;
      }
    }
  });

  root.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.closest(`.${READONLY_CLASS}`)) return;
    if (input.dataset['range'] === 'pop-ratio') {
      cb.send({ type: 'set_active_pop_ratio', ratio: Number(input.value) / 100 });
    } else if (input.dataset['range'] === 'cruise-speed') {
      cb.send({ type: 'set_cruise_speed', speed: Number(input.value) });
    }
  });

  root.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.closest(`.${READONLY_CLASS}`)) return;
    if (input.dataset['toggle'] === 'auto-equip') {
      cb.send({ type: 'set_auto_equip', enabled: input.checked });
    } else if (input.dataset['toggle'] === 'auto-engage') {
      cb.send({ type: 'set_auto_engage', enabled: input.checked });
    }
  });
}
