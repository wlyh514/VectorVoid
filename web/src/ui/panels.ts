import { GATE_MIN_ACTIVE_CREW, gateActivationPercent } from '../gateActivation.ts';
import { activeAbility, type ActiveAbilityKind } from '../abilities.ts';
import {
  formatSpecialReward,
  t,
  tBlueprint,
  tFacilityKind,
  tPlanetKind,
  tSpecialProject,
  tTech,
  type MessageKey,
} from '../i18n/index.ts';
import type {
  BlueprintSpec,
  ChartSelection,
  Command,
  FacilityKind,
  FacilityMode,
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
import { formatDurationYears, formatSignedPerYear, formatSpeedPerYear, ratePerYear } from './timeFormat.ts';
import { routePlan, type RoutePlan } from './routePlan.ts';

export type WindowId = 'resources' | 'ship' | 'factory' | 'tech' | 'nav' | 'combat';
export type DrawerTab = WindowId;
export type BlueprintFilter = 'all' | 'combat' | 'util';
export type FacilityCategory = 'research' | 'weapons' | 'repair' | 'abilities';

export interface PanelUiState {
  readonly resourceFocus: ResourceFocus;
  readonly resourceHorizon: ProjectionHorizon;
  readonly blueprintFilter?: BlueprintFilter;
  /**
   * Spectator/replay viewing: panels stay fully readable and navigable
   * (tabs, filters, scrolling) but every gameplay command control is disabled.
   */
  readonly readOnly?: boolean;
}

export interface PanelCallbacks {
  send(cmd: Command): void;
  clearSelection(): void;
  triggerAbility?: (kind: ActiveAbilityKind) => void;
  focusWorldPoint?: (x: number, y: number) => void;
  selectWormhole?: (wormholeId: number) => void;
  setResourceFocus?: (focus: ResourceFocus) => void;
  setResourceHorizon?: (horizon: ProjectionHorizon) => void;
  setBlueprintFilter?: (filter: BlueprintFilter) => void;
}

/** CSS class marking a container whose gameplay controls are disabled (viewing only). */
export const READONLY_CLASS = 'is-readonly';

/**
 * `data-action` values that issue ship/match commands. Everything else
 * (`set-res-focus`, `set-bp-filter`, `set-res-horizon`,
 * `close-inspect`, `locate-point`) is pure UI navigation and stays enabled
 * inside read-only scopes.
 */
export const GAMEPLAY_ACTIONS: Record<string, true> = {
  'set-slot-mode': true,
  'set-category-mode': true,
  'match-crew-jobs': true,
  'unequip-slot': true,
  'equip-item': true,
  'dismantle-item': true,
  'queue-bp': true,
  'cancel-queue': true,
  'toggle-tech': true,
  'clear-route': true,
  'remove-stop': true,
  'set-speed-preset': true,
  'lock-target': true,
  'lock-entity': true,
  'clear-target': true,
  'follow-ship': true,
  'aim-torpedo': true,
  'order-orbit-star': true,
  'queue-orbit-star': true,
  'order-orbit-planet': true,
  'queue-orbit-planet': true,
  'order-dock-gate': true,
  'queue-dock-gate': true,
  'order-wormhole': true,
  'queue-wormhole': true,
  'order-loot': true,
  'queue-loot': true,
  'debris-move-front': true,
  'debris-move-back': true,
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
  'research',
  'weapons',
  'repair',
  'abilities',
];

const FACILITY_CATEGORY_META: Record<
  FacilityCategory,
  { readonly labelKey: MessageKey; readonly icon: TablerIconName; readonly accent: string }
> = {
  research: { labelKey: 'ship.cat_research', icon: 'microscope', accent: '#b38cf7' },
  weapons: { labelKey: 'ship.cat_weapons', icon: 'target', accent: '#ef6c72' },
  repair: { labelKey: 'kind.repair', icon: 'shield-half', accent: '#71aac9' },
  abilities: { labelKey: 'ship.cat_abilities', icon: 'sparkles', accent: '#c084fc' },
};

function facilityCategoryOf(kind: FacilityKind): FacilityCategory {
  switch (kind) {
    case 'research':
      return 'research';
    case 'repair':
      return 'repair';
    case 'teleporter':
    case 'blackhole_generator':
      return 'abilities';
    case 'artillery':
    case 'drones':
    case 'torpedo_launcher':
      return 'weapons';
  }
}

export const FACILITY_ACCENTS: Record<FacilityKind, string> = {
  research: '#b38cf7',
  artillery: '#ef6c72',
  drones: '#4fd1c5',
  torpedo_launcher: ICON_COLORS.rocket,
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
  if (!spec.researchable) return false;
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
      bp.kind === 'torpedo_launcher' ||
      bp.kind === 'teleporter' ||
      bp.kind === 'blackhole_generator'
    );
  }
  return bp.kind === 'research' || bp.kind === 'repair';
}

function weaponLimit(kind: FacilityKind, range: number): string {
  return kind === 'torpedo_launcher' ? formatSpeedPerYear(range) : `${Math.round(range)}km`;
}

export function blueprintStatChips(bp: BlueprintSpec): string[] {
  const stats: string[] = [];
  if (bp.research_per_worker > 0) stats.push(`${bp.research_per_worker.toFixed(2)} ${t('tab.tech')}/w`);
  if (bp.hull_repair) {
    const { hp_per_worker, workstations, mineral_per_hp } = bp.hull_repair;
    stats.push(t('ship.repair_rate', {
      rate: ratePerYear(hp_per_worker * workstations).toFixed(2),
      crew: workstations,
    }));
    if (mineral_per_hp > 0) {
      stats.push(formatResourceTextPlain(t('ship.repair_mineral', { cost: mineral_per_hp.toFixed(1) })));
    }
  }
  if (bp.weapon) {
    stats.push(`${weaponLimit(bp.kind, bp.weapon.range)} · ${Math.round(bp.weapon.damage)} dmg`);
    if (bp.weapon.mineral_per_shot > 0) {
      stats.push(formatResourceTextPlain(t('ship.shot_mineral', { cost: bp.weapon.mineral_per_shot.toFixed(1) })));
    }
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
  if (bp.research_per_worker > 0) {
    stats.push(renderResourceAmount('research', `${bp.research_per_worker.toFixed(2)}/w`, 11));
  }
  if (bp.hull_repair) {
    const { hp_per_worker, workstations, mineral_per_hp } = bp.hull_repair;
    stats.push(esc(t('ship.repair_rate', {
      rate: ratePerYear(hp_per_worker * workstations).toFixed(2),
      crew: workstations,
    })));
    if (mineral_per_hp > 0) {
      stats.push(renderResourceAmount('mineral', `${mineral_per_hp.toFixed(1)}/HP`, 11));
    }
  }
  if (bp.weapon) {
    stats.push(esc(`${weaponLimit(bp.kind, bp.weapon.range)} · ${Math.round(bp.weapon.damage)} dmg`));
    if (bp.weapon.mineral_per_shot > 0) {
      stats.push(renderResourceAmount('mineral', `-${bp.weapon.mineral_per_shot.toFixed(1)}/shot`, 11));
    }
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

function slotCrewCap(spec: BlueprintSpec | undefined): number {
  return spec?.workstations ?? 5;
}

function renderSlotModeSegmented(
  slotIndex: number,
  mode: FacilityMode,
  transferRate: number,
  compact = false,
): string {
  const modes: ReadonlyArray<{ readonly id: FacilityMode; readonly labelKey: MessageKey; readonly tip: string }> = [
    { id: 'off', labelKey: 'ship.mode_off', tip: t('ship.mode_off_tip', { rate: transferRate.toFixed(1) }) },
    { id: 'normal', labelKey: 'ship.mode_normal', tip: t('ship.mode_normal_tip') },
    { id: 'prioritized', labelKey: 'ship.mode_prioritized', tip: t('ship.mode_prioritized_tip') },
  ];
  const btns = modes
    .map(
      (m) => `<button
        type="button"
        class="mode-seg-btn is-${m.id} ${mode === m.id ? 'is-selected' : ''}"
        data-action="set-slot-mode"
        data-slot="${slotIndex}"
        data-mode="${m.id}"
        aria-pressed="${mode === m.id ? 'true' : 'false'}"
        title="${esc(m.tip)}"
      >${esc(t(m.labelKey))}</button>`,
    )
    .join('');
  return `<div class="slot-mode-seg ${compact ? 'is-compact' : ''}" role="group">${btns}</div>`;
}

function renderSlotCrewGauge(
  spec: BlueprintSpec | undefined,
  workers: number,
  targetWorkers: number,
  mode: FacilityMode,
  accent: string,
): string {
  const cap = Math.max(1, slotCrewCap(spec));
  const cur = Math.max(0, workers);
  const tgt = Math.max(0, targetWorkers);
  const curPct = Math.min(100, Math.round((cur / cap) * 100));
  const tgtPct = Math.min(100, Math.round((tgt / cap) * 100));
  const shifting = Math.abs(cur - tgt) > 0.08;
  const staffingUp = shifting && cur < tgt;
  const draining = shifting && cur > tgt;

  const label = shifting
    ? t('ship.crew_gauge_shifting', { workers: cur.toFixed(1), target: tgt.toFixed(1), cap })
    : t('ship.crew_gauge', { workers: cur.toFixed(1), cap });

  const stateCls =
    mode === 'off' && !shifting
      ? 'is-off'
      : shifting
        ? 'is-shifting'
        : cur >= cap - 0.05
          ? 'is-full'
          : cur < 1.0
            ? 'is-low'
            : '';

  const fillColor = mode === 'off' ? '#58708c' : mode === 'prioritized' ? '#f2b66d' : accent;
  const trackInner = staffingUp
    ? `<span class="slot-crew-target" style="width:${tgtPct}%;background:${fillColor}"></span><span class="slot-crew-fill" style="width:${curPct}%;background:${fillColor}"></span>`
    : draining
      ? `<span class="slot-crew-drain" style="width:${curPct}%"></span><span class="slot-crew-fill" style="width:${tgtPct}%;background:${fillColor}"></span>`
      : `<span class="slot-crew-fill" style="width:${curPct}%;background:${fillColor}"></span>`;

  return `<div class="slot-crew-gauge ${stateCls}">
    <div class="slot-crew-track">${trackInner}</div>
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

function renderHarvestEfficiencyCard(
  efficiency: number,
  maxEff: number,
  ramping: boolean,
  accent: string,
  key: string,
): string {
  const cap = Math.max(1, maxEff);
  const pct = Math.max(0, Math.min(100, Math.round((efficiency / cap) * 100)));
  const atCap = ramping && efficiency >= cap - 0.01;
  const statusText = atCap
    ? t('inspect.harvest_max')
    : ramping
      ? t('inspect.harvest_ramping')
      : t('inspect.harvest_outer');
  const fillColor = !ramping ? '#94a3b8' : efficiency < 0.995 ? '#f6d57a' : accent;
  return `<div class="inspect-harvest-gauge" data-key="${key}">
    <div class="inspect-harvest-head">
      <span>${esc(t('inspect.harvest_eff'))}</span>
      <span>${esc(statusText)}</span>
    </div>
    <div class="inspect-sp-progress">
      <div class="queue-progress-track"><span style="width:${pct}%;background:${fillColor}"></span></div>
      <span class="mono-val">${efficiency.toFixed(2)}×</span>
    </div>
  </div>`;
}

function renderSpecialProjectCard(
  sp: SpecialProjectView,
  catalog: StaticCatalog,
): string {
  const spec = catalog.special_projects.find((item) => item.id === sp.kind);
  const queue = spec?.queue ?? 'research';
  const isGateCipher = sp.kind === 'gate_cipher';
  const pct = Math.min(100, Math.round((sp.progress / Math.max(1, sp.work_required)) * 100));
  const queueLabel =
    queue === 'research' ? t('sp.queue_research') : t('sp.queue_manufacture');
  const queueIcon: TablerIconName = queue === 'research' ? 'microscope' : 'tool';
  const accent = isGateCipher ? '#38e8ff' : queue === 'research' ? '#c084fc' : '#f2b66d';
  const cardIcon: TablerIconName = isGateCipher ? 'aperture' : 'flask-2';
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
        ${ti(cardIcon, { size: 12 })}
        <span>${esc(sp.can_work ? t('sp.start') : t('sp.need_orbit'))}</span>
        ${sp.can_work ? '<kbd>J</kbd>' : ''}
      </button>`;

  return `<div class="inspect-sp-card ${sp.active ? 'is-active' : ''} ${isGateCipher ? 'is-gate-key' : ''}" style="--slot-accent:${accent}" data-key="sp-card-${sp.id}">
    <div class="inspect-sp-head">
      <span class="row-title-with-icon">${ti(cardIcon, { size: 14, color: accent })}<strong>${esc(tSpecialProject(sp.kind))}</strong></span>
      <span class="meta-pill ${isGateCipher ? 'cyan' : queue === 'research' ? 'pulsar-pill' : 'cyan'} row-title-with-icon">${ti(isGateCipher ? 'aperture' : queueIcon, { size: 11 })}${esc(isGateCipher ? t('sp.badge_gate_key') : queueLabel)}</span>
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
    case 'enter_wormhole': {
      const w = (view.wormholes ?? []).find((wh) => wh.id === stop.wormhole_id);
      return t('nav.stop_wormhole', { name: w?.name ?? `#${stop.wormhole_id}` });
    }
  }
}

export function renderGuideResourcesHtml(): string {
  return renderResourceTextHtml(t('guide.resources_body'), 14);
}

function computeFactoryWorkRate(ship: PlayerView['self_ship'], catalog: StaticCatalog): number {
  return ship.resources.fuel >= 0.5 ? (catalog.base_factory_work_rate || 1.8) : 0;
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
  const dismantleWorkRatio = catalog.dismantle_work_ratio || 0.5;
  const activeJob = ship.factory_queue[0];
  const activeJobSpec = activeJob ? blueprintSpec(catalog, activeJob.blueprint) : undefined;
  const activeWorkReq = activeJobSpec
    ? activeJob?.kind === 'dismantle'
      ? activeJobSpec.build_work * dismantleWorkRatio
      : activeJobSpec.build_work
    : 1;
  const activeBuildPct = activeJobSpec
    ? Math.min(100, Math.round((ship.factory_progress / Math.max(0.1, activeWorkReq)) * 100))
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
      .map((job, idx) => {
        const bp = job.blueprint;
        const isDismantle = job.kind === 'dismantle';
        const spec = blueprintSpec(catalog, bp);
        const kind = spec?.kind ?? 'research';
        const accent = isDismantle ? '#f2b66d' : FACILITY_ACCENTS[kind];
        const rowIcon: TablerIconName = isDismantle ? 'recycle' : facilityIconName(kind);
        const rowTitle = isDismantle
          ? t('ship.factory_dismantle_label', { bp: tBlueprint(bp) })
          : tBlueprint(bp);
        const cancelTip = isDismantle
          ? t('ship.click_to_cancel_dismantle')
          : t('ship.click_to_cancel');
        const keySuffix = isDismantle ? `dismantle-${job.item_id}` : `build-${bp}`;
        if (!activeSp && idx === 0 && spec) {
          const workReq = isDismantle ? spec.build_work * dismantleWorkRatio : spec.build_work;
          const remWork = Math.max(0, workReq - ship.factory_progress);
          const etaText =
            factoryWorkRate > 0.02 && ship.resources.fuel > 0.1
              ? t('ship.queue_eta', { dur: formatDurationYears(remWork / factoryWorkRate) })
              : t('ship.queue_stalled');
          return `<button type="button" class="queue-active-card is-compact is-clickable ${isDismantle ? 'is-dismantle-job' : ''}" style="--slot-accent:${accent}" data-key="queue-0-${keySuffix}" data-action="cancel-queue" data-index="0" title="${esc(cancelTip)}" aria-label="${esc(`${t('ship.factory_cancel')}: ${rowTitle}`)}">
            <div class="queue-active-main">
              <div class="queue-active-head">
                <span class="row-title-with-icon queue-active-title">
                  ${ti(rowIcon, { size: 14, color: accent })}
                  <strong>${esc(rowTitle)}</strong>
                  ${!isDismantle ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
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
        return `<button type="button" class="queue-row is-compact is-clickable ${isDismantle ? 'is-dismantle-job' : ''}" style="--slot-accent:${accent}" data-key="queue-${idx}-${keySuffix}" data-action="cancel-queue" data-index="${idx}" title="${esc(cancelTip)}" aria-label="${esc(`${t('ship.factory_cancel')}: ${rowTitle}`)}">
          <span class="slot-idx">${idx + 1}</span>
          <span class="row-title-with-icon route-label">${ti(rowIcon, { size: 13, color: accent })}<span>${esc(rowTitle)}</span></span>
        </button>`;
      })
      .join('');
    queueHtml = `<div class="queue-list" data-key="queue-list">${activeSpHtml}${itemsHtml}</div>`;
  }

  const unlockedBlueprints = catalog.blueprints.filter(
    (bp) => !bp.unlock_tech || hasTech(ship.completed_tech_mask, bp.unlock_tech, catalog),
  );
  const filteredBlueprints = unlockedBlueprints.filter((bp) =>
    blueprintMatchesFilter(bp, bpFilter) &&
    !unlockedBlueprints.some((other) => other.kind === bp.kind && other.tier > bp.tier),
  );
  const queueFull = ship.factory_queue.length >= 8;

  const bpFilters: Array<{ id: BlueprintFilter; label: string }> = [
    { id: 'all', label: t('ship.bp_filter_all') },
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
  wormhole_stabilization: [164, 6.25, 'sparkles'],

  statistical_mechanics: [62, 7.75, 'chart-pie'],
  solar_collectors: [164, 7.25, 'sun'],
  closed_loop_bio: [164, 8.25, 'leaf'],
  core_drills: [62, 9.75, 'tool'],
  composite_hull: [164, 9.25, 'shield-half'],
  proximity_torpedoes: [164, 10.25, 'rocket'],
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

        <section class="factory-options-panel" data-key="factory-options-panel">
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
    const activateRate = catalog.crew_activate_rate || 1.0;
    const transferRate = catalog.crew_transfer_rate || 2.0;
    const factory = buildFactoryMarkup(view, catalog, bpFilter);

    let openStationDemand = 0;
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
      const cat = spec ? facilityCategoryOf(spec.kind) : 'research';
      groupedSlots.get(cat)?.push({ index, slot });
      if (slot.state === 'active' && slot.mode !== 'off' && spec) {
        openStationDemand += spec.workstations;
      }
    });

    const categoryGroupsHtml: string[] = [];
    for (const cat of FACILITY_CATEGORY_ORDER) {
      const entries = groupedSlots.get(cat) ?? [];
      if (entries.length === 0) continue;

      const meta = FACILITY_CATEGORY_META[cat];
      const catLabel = t(meta.labelKey);
      const activeIndices: number[] = [];
      let enabledCount = 0;
      let allOff = true;
      let allNormal = true;
      let allPrio = true;
      for (const entry of entries) {
        if (entry.slot.state === 'active') {
          activeIndices.push(entry.index);
          if (entry.slot.mode !== 'off') enabledCount += 1;
          if (entry.slot.mode !== 'off') allOff = false;
          if (entry.slot.mode !== 'normal') allNormal = false;
          if (entry.slot.mode !== 'prioritized') allPrio = false;
        }
      }

      const cardsHtml = entries
        .map(({ index: i, slot }) => {
          const spec = blueprintSpec(catalog, slot.module.blueprint);
          const accent = spec ? FACILITY_ACCENTS[spec.kind] : meta.accent;
          const facIcon = spec ? facilityIconName(spec.kind) : meta.icon;
          const modName = tBlueprint(slot.module.blueprint);

          const unequipTimeRatio = catalog.unequip_time_ratio || 0.75;
          const unequipDur = spec
            ? formatDurationYears(spec.equip_time * unequipTimeRatio)
            : '';
          const unequipTitle =
            slot.state === 'active' && unequipDur
              ? t('ship.unequip_tip', { dur: unequipDur })
              : t('ship.unequip');
          const unequipColHtml = `<button type="button" class="slot-unequip-col" data-key="unequip-${i}" data-action="unequip-slot" data-slot="${i}" title="${esc(unequipTitle)}" aria-label="${esc(`${t('ship.unequip')}: ${modName}`)}">${ti('player-eject', { size: 13 })}</button>`;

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

          if (slot.state === 'unequipping') {
            const pct = Math.round(((slot.total - slot.remaining) / Math.max(0.1, slot.total)) * 100);
            return `<div class="slot-card is-unequipping" style="--slot-accent:#f2b66d" data-key="slot-${i}">
              <div class="slot-card-main is-static">
                <div class="slot-top">
                  ${ti(facIcon, { size: 14, color: '#f2b66d' })}
                  <span class="slot-name">${esc(modName)}</span>
                  ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                </div>
                <div class="slot-sub">${esc(t('ship.slot_unequipping', { dur: formatDurationYears(slot.remaining) }))}</div>
                <div class="mini-bar striped"><span style="width:${pct}%;background:#f2b66d"></span></div>
              </div>
            </div>`;
          }

          const statLineHtml = spec ? blueprintStatChipsHtml(spec).slice(0, 2).join('<span class="stat-sep">·</span>') : '';
          const crewGaugeHtml = renderSlotCrewGauge(
            spec,
            slot.workers,
            slot.target_workers,
            slot.mode,
            accent,
          );
          const dryMineral =
            slot.mode !== 'off' &&
            ((spec?.kind === 'repair' && ship.hp < ship.max_hp - 0.1 && ship.resources.mineral < 0.2) ||
              (spec?.weapon && spec.weapon.mineral_per_shot > 0 && ship.resources.mineral < spec.weapon.mineral_per_shot));
          const modeCls = slot.mode === 'off' ? 'is-off' : slot.mode === 'prioritized' ? 'is-prioritized' : 'is-on';

          return `<div class="slot-card is-active ${modeCls}" style="--slot-accent:${accent}" data-key="slot-${i}">
            <div class="slot-card-main is-static">
              <div class="slot-top">
                ${ti(facIcon, { size: 14, color: slot.mode === 'off' ? '#68809b' : slot.mode === 'prioritized' ? '#f2b66d' : accent })}
                <span class="slot-name">${esc(modName)}</span>
                ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                ${dryMineral ? `<span class="meta-pill warn-pill slot-warn-pill">${renderResourceTextHtml(t('ship.no_mineral_short'), 10)}</span>` : ''}
              </div>
              ${statLineHtml ? `<div class="slot-stat-line">${statLineHtml}</div>` : ''}
              ${crewGaugeHtml}
              ${renderSlotModeSegmented(i, slot.mode, transferRate)}
            </div>
            ${unequipColHtml}
          </div>`;
        })
        .join('');

      const countLabel =
        activeIndices.length === entries.length
          ? `${enabledCount}/${activeIndices.length}`
          : `${enabledCount}/${entries.length}`;

      const catBatchHtml =
        activeIndices.length > 1
          ? `<div class="cat-mode-seg" role="group">
              ${(['off', 'normal', 'prioritized'] as const)
                .map((m) => {
                  const selected =
                    (m === 'off' && allOff) ||
                    (m === 'normal' && allNormal) ||
                    (m === 'prioritized' && allPrio);
                  const modeName = t(`ship.mode_${m}` as MessageKey);
                  return `<button
                    type="button"
                    class="mode-seg-btn is-${m} ${selected ? 'is-selected' : ''}"
                    data-action="set-category-mode"
                    data-slots="${activeIndices.join(',')}"
                    data-mode="${m}"
                    title="${esc(t('ship.cat_set_mode', { cat: catLabel, mode: modeName }))}"
                  >${esc(modeName)}</button>`;
                })
                .join('')}
            </div>`
          : '';

      categoryGroupsHtml.push(`<div class="fac-group" style="--cat-accent:${meta.accent}" data-key="fac-cat-${cat}">
        <div class="fac-group-head">
          <div class="fac-group-title">
            ${ti(meta.icon, { size: 13, color: meta.accent })}
            <span>${esc(catLabel)}</span>
            <span class="fac-group-count">${countLabel}</span>
          </div>
          ${catBatchHtml}
        </div>
        <div class="fac-group-grid">${cardsHtml}</div>
      </div>`);
    }

    const refundRatio = catalog.dismantle_refund_ratio || (1 / 3);
    const dismantleWorkRatio = catalog.dismantle_work_ratio || 0.5;
    const factoryRate = Math.max(0.1, catalog.base_factory_work_rate || 1.8);
    const queueFull = ship.factory_queue.length >= 8;
    const invHtml =
      ship.inventory.length === 0
        ? `<p class="muted-note" data-key="inv-empty">${esc(t('ship.inventory_empty'))}</p>`
        : `<div class="item-list" data-key="inv-list">${ship.inventory
            .map((item) => {
              const spec = blueprintSpec(catalog, item.blueprint);
              const kind = spec?.kind ?? 'research';
              const statSummaryHtml = spec ? blueprintStatChipsHtml(spec)[0] ?? '' : '';
              const equipTitle = freeSlots > 0 ? t('ship.equip_prompt') : t('ship.slots_full');
              const refundParts: string[] = [];
              if (spec) {
                const minRef = spec.build_cost.mineral * refundRatio;
                const fuelRef = spec.build_cost.fuel * refundRatio;
                const bioRef = spec.build_cost.biomass * refundRatio;
                if (minRef >= 0.05) refundParts.push(`+${minRef.toFixed(1)} ${t('telemetry.mineral')}`);
                if (fuelRef >= 0.05) refundParts.push(`+${fuelRef.toFixed(1)} ${t('telemetry.fuel')}`);
                if (bioRef >= 0.05) refundParts.push(`+${bioRef.toFixed(1)} ${t('telemetry.biomass')}`);
              }
              const dismantleDur = spec
                ? formatDurationYears((spec.build_work * dismantleWorkRatio) / factoryRate)
                : '';
              const dismantleTitle = t('ship.dismantle_tip', {
                refund: refundParts.join(', '),
                dur: dismantleDur,
              });
              return `<div class="item-row" style="--slot-accent:${FACILITY_ACCENTS[kind]}" data-key="item-${item.item_id}">
                <div class="item-row-info">
                  <div class="row-title-with-icon">
                    ${ti(facilityIconName(kind), { size: 15, title: tFacilityKind(kind) })}
                    <strong>${esc(tBlueprint(item.blueprint))}</strong>
                    ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                  </div>
                  ${statSummaryHtml ? `<span class="muted-tiny">${statSummaryHtml}</span>` : ''}
                </div>
                <div class="item-row-actions">
                  <button type="button" class="btn-sm primary icon-only-btn" data-action="equip-item" data-item="${item.item_id}" ${freeSlots === 0 ? 'disabled' : ''} title="${esc(equipTitle)}" aria-label="${esc(`${equipTitle}: ${tBlueprint(item.blueprint)}`)}">
                    ${ti('circle-plus', { size: 15, color: '#4fd1c5' })}
                  </button>
                  <button type="button" class="btn-sm icon-only-btn dismantle-btn" data-action="dismantle-item" data-item="${item.item_id}" ${queueFull ? 'disabled' : ''} title="${esc(dismantleTitle)}" aria-label="${esc(`${t('ship.dismantle')}: ${tBlueprint(item.blueprint)}`)}">
                    ${ti('recycle', { size: 15, color: '#f2b66d' })}
                  </button>
                </div>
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

    const crewShifting = Math.abs(ship.rates.active_population - ship.rates.target_active_population) > 0.08;
    const totalPop = Math.max(0, ship.population);
    const awakePop = Math.max(0, ship.rates.active_population);
    const limitPct = Math.max(0, Math.min(100, ship.active_ratio * 100));
    const awakePct = totalPop > 0.01 ? Math.max(0, Math.min(100, (awakePop / totalPop) * 100)) : 0;
    const jobsPct = totalPop > 0.01 ? Math.max(0, Math.min(100, (openStationDemand / totalPop) * 100)) : 0;
    const jobsExceedPop = openStationDemand > totalPop + 0.05;
    const matchRatio = totalPop > 0.01 ? Math.max(0, Math.min(1, openStationDemand / totalPop)) : 0;
    const isMatched = totalPop > 0.01 && Math.abs(ship.active_ratio - matchRatio) < 0.012;
    const canMatch = totalPop > 0.01 && (ship.resources.biomass > 0.5 || matchRatio === 0);
    const sliderVal = Math.round(ship.active_ratio * 1000);
    const waking = ship.rates.target_active_population > ship.rates.active_population + 0.08;
    const activeShiftRate = waking ? activateRate : transferRate;
    const awakeText = crewShifting
      ? t('ship.crew_awake_shifting', {
          awake: awakePop.toFixed(1),
          target: ship.rates.target_active_population.toFixed(1),
          rate: activeShiftRate.toFixed(1),
        })
      : t('ship.crew_awake', { awake: awakePop.toFixed(1) });

    patchHtml(
      container,
      `
      <div class="ship-panel-layout" data-key="ship-layout">
        <section class="panel-block ship-crew-bar" data-key="ship-pop">
          <div class="ship-crew-head">
            <h3 class="row-title-with-icon">${ti('user', { size: 14 })}${esc(t('ship.pop_title'))}</h3>
            <button
              type="button"
              class="crew-match-btn ${isMatched ? 'is-matched' : ''}"
              data-action="match-crew-jobs"
              data-ratio="${matchRatio.toFixed(6)}"
              ${canMatch ? '' : 'disabled'}
              title="${esc(t('ship.crew_match_jobs_tip', { jobs: openStationDemand }))}"
            >
              ${ti(isMatched ? 'circle-check' : 'target', { size: 11, color: isMatched ? '#5ce0a0' : '#f2b66d' })}
              <span>${esc(t(isMatched ? 'ship.crew_matched' : 'ship.crew_match_jobs', { jobs: openStationDemand }))}</span>
            </button>
            <span class="mono-val">${popPct}%</span>
          </div>
          <div class="crew-slider-wrap" data-key="crew-slider">
            <div class="crew-slider-rail" aria-hidden="true">
              <div class="crew-slider-limit" style="width:${limitPct.toFixed(2)}%"></div>
              <div class="crew-slider-awake" style="width:${awakePct.toFixed(2)}%"></div>
              <span class="crew-slider-awake-pip" style="left:${awakePct.toFixed(2)}%"></span>
              <span class="crew-slider-jobs-mark ${jobsExceedPop ? 'is-over' : ''}" style="left:${jobsPct.toFixed(2)}%"></span>
            </div>
            <input
              class="crew-range-input"
              aria-label="${esc(t('ship.pop_title'))}"
              type="range"
              min="0"
              max="1000"
              step="1"
              value="${sliderVal}"
              data-range="pop-ratio"
            />
          </div>
          <div class="crew-slider-meta">
            <span class="crew-meta-item is-awake ${crewShifting ? 'is-shifting' : ''}">
              <span class="crew-swatch is-awake" aria-hidden="true"></span>
              <span>${esc(awakeText)}</span>
            </span>
            <span class="crew-meta-item is-jobs ${jobsExceedPop ? 'is-over' : ''}">
              <span class="crew-swatch is-jobs" aria-hidden="true"></span>
              <span>${esc(t('ship.crew_jobs', { jobs: openStationDemand }))}</span>
            </span>
            <span class="crew-meta-item is-total">
              <span>${esc(t('ship.crew_total', { total: totalPop.toFixed(1) }))}</span>
            </span>
          </div>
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
     RESEARCH (Technology tree)
     ========================================================= */
  if (tab === 'tech') {
    const reserved = ship.max_research_projects === 0;
    const ratePerProject = ship.rates.research_rate;
    const techBadges = (spec: TechSpec): string[] => techEffectBadges(spec, catalog);
    const completedTechs = catalog.techs.filter((spec) =>
      hasTech(ship.completed_tech_mask, spec.id, catalog),
    );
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
      const specialOnly = !spec.researchable;
      const status = done
        ? t('tech.completed')
        : active
          ? t('tech.researching')
          : specialOnly
            ? t('tech.special_only')
            : available
              ? t('tech.ready')
              : t('tech.blocked');
      const progress = done ? spec.cost : ship.tech_progress[index] ?? 0;
      const pct = done ? 100 : spec.cost > 0 ? Math.min(99, Math.floor((progress * 100) / spec.cost)) : 0;
      const rem = Math.max(0, spec.cost - progress);
      const eta = !done && !specialOnly && ratePerProject > 0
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
          : specialOnly
            ? `<div class="tech-parents">${renderResourceTextHtml(t('tech.special_only_hint'), 13)}</div>`
            : `<div class="tech-node-progress">
                <span>${Math.floor(progress)}/${spec.cost}${eta ? ` · ${esc(eta)}` : ''}</span>
                <span>${pct}%</span>
              </div>
              <div class="queue-progress-track"><span style="width:${pct}%;background:${active ? '#4fd1c5' : accent}"></span></div>`
        }
        ${!done && !specialOnly && !available && reqsPlain ? `<div class="tech-parents">${esc(reqsPlain)}</div>` : ''}
        <div class="tech-badges">${benefitHtml.map((b) => `<span>${b}</span>`).join('')}</div>
        ${theoryOutlookHtml(spec, catalog)}
        ${actionBtnHtml ? `<div class="tech-detail-actions">${actionBtnHtml}</div>` : ''}
      </div>`;
    }
    const canvasHeight = centerY(TECH_MAP.proximity_torpedoes[1]) + halfBox + 38;
    patchHtml(container, `<section class="tech-tree" data-key="tech-tree" data-open-tech="${esc(openTech)}" data-open-mode="${esc(openMode)}" aria-label="${esc(t('tech.tree'))}">
      <div class="tech-viewport" tabindex="0" role="region" aria-label="${esc(t('tech.tree'))}">
        <div class="tech-canvas" style="width:${TECH_CANVAS_W}px;height:${canvasHeight}px">
          <svg aria-hidden="true" width="100%" height="100%">${edges}</svg>
          ${nodes}
        </div>
      </div>
      <div class="tech-popover" data-key="tech-popover" role="dialog" ${openTech ? '' : 'hidden'}>${details}</div>
    </section>`);
    const treeEl = container.querySelector<HTMLElement>('.tech-tree')!;
    if (!previous) bindTechMap(treeEl);
    if (openTech) positionTechPopover(treeEl);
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
    const entities = view.entities ?? [];
    const lockedContact = view.contacts.find((c) => c.id === ship.target_ship);
    const lockedEntity = entities.find((e) => e.id === ship.target_entity);
    const lockedName = lockedContact?.name ?? lockedEntity?.name ?? null;
    const lockedColor = lockedContact?.color ?? lockedEntity?.color ?? null;
    const hasLockedTarget = ship.target_ship !== null || ship.target_entity !== null;
    const weaponRows: string[] = [];
    const launcher = activeAbility(ship, catalog, 'torpedo');
    let maxWeaponRange = 0;

    const transferRate = catalog.crew_transfer_rate || 2.0;
    ship.slots.forEach((slot, i) => {
      if (slot.state !== 'active') return;
      const spec = blueprintSpec(catalog, slot.module.blueprint);
      if (!spec?.weapon) return;
      const cd = ship.weapon_cooldowns[i] ?? 0;
      const pct = cd <= 0 ? 100 : Math.max(0, Math.round((1 - cd / spec.weapon.cooldown) * 100));
      if (slot.mode !== 'off' && spec.kind !== 'torpedo_launcher' && spec.weapon.range > maxWeaponRange) {
        maxWeaponRange = spec.weapon.range;
      }
      const accent = FACILITY_ACCENTS[spec.kind];
      const dryAmmo =
        slot.mode !== 'off' &&
        spec.weapon.mineral_per_shot > 0 &&
        ship.resources.mineral < spec.weapon.mineral_per_shot;
      const ammoChip =
        spec.weapon.mineral_per_shot > 0
          ? ` · ${renderResourceAmount('mineral', spec.weapon.mineral_per_shot.toFixed(1), 10)}`
          : '';
      const modeCls = slot.mode === 'off' ? 'is-off' : slot.mode === 'prioritized' ? 'is-prioritized' : '';

      weaponRows.push(`<div class="weapon-card ${modeCls}" style="--slot-accent:${accent}" data-key="weapon-${i}">
        <div class="weapon-title">
          <strong class="row-title-with-icon">${ti(facilityIconName(spec.kind), { size: 14 })}${esc(tBlueprint(slot.module.blueprint))}</strong>
          ${dryAmmo ? `<span class="meta-pill warn-pill slot-warn-pill">${renderResourceTextHtml(t('ship.no_mineral_short'), 10)}</span>` : ''}
        </div>
        <div class="weapon-sub">
          <span class="weapon-sub-stats">${esc(weaponLimit(spec.kind, spec.weapon.range))} · ${Math.round(spec.weapon.damage)}dmg${ammoChip}</span>
          <span class="mono-val">${cd <= 0 ? ti('circle-check', { size: 13, title: t('combat.ready') }) : esc(formatDurationYears(cd))}</span>
        </div>
        <div class="mini-bar"><span style="width:${pct}%;background:${accent}"></span></div>
        ${renderSlotCrewGauge(spec, slot.workers, slot.target_workers, slot.mode, accent)}
        ${renderSlotModeSegmented(i, slot.mode, transferRate, true)}
      </div>`);
    });

    const sortedContacts = [...view.contacts].sort(
      (a, b) =>
        Math.hypot(a.pos.x - ship.pos.x, a.pos.y - ship.pos.y) -
        Math.hypot(b.pos.x - ship.pos.x, b.pos.y - ship.pos.y),
    );
    const sortedEntities = [...entities].sort(
      (a, b) =>
        Math.hypot(a.pos.x - ship.pos.x, a.pos.y - ship.pos.y) -
        Math.hypot(b.pos.x - ship.pos.x, b.pos.y - ship.pos.y),
    );
    const totalHostiles = sortedContacts.length + sortedEntities.length;

    const entityCardsHtml = sortedEntities
      .map((e) => {
        const dist = Math.hypot(e.pos.x - ship.pos.x, e.pos.y - ship.pos.y);
        const locked = ship.target_entity === e.id;
        const inRange = maxWeaponRange > 0 && dist <= maxWeaponRange;
        const hpPct = Math.max(0, Math.min(100, Math.round((e.hp / Math.max(1, e.max_hp)) * 100)));
        return `<div class="contact-card ${locked ? 'is-locked-target' : ''}" style="--slot-accent:${esc(e.color)}" data-key="entity-${e.id}">
          <div class="contact-top">
            <span class="civ-dot" style="background:${esc(e.color)}"></span>
            <strong>${esc(e.name)}</strong>
            <span class="meta-pill danger-pill">${esc(t('combat.non_civ_badge'))}</span>
            ${inRange ? `<span class="meta-pill danger-pill">${esc(t('combat.in_range'))}</span>` : ''}
            <span class="mono-val">${Math.round(dist)} km</span>
          </div>
          <div class="contact-meta">
            <span class="cost-chip">${ti('shield-half', { size: 12, color: hpPct < 35 ? '#ef6c72' : '#ff5e6c' })}${Math.round(e.hp)}/${Math.round(e.max_hp)}</span>
            ${e.exposed_by_pulsar ? `<span class="pulsar-tag row-title-with-icon" data-key="pulsar">${ti('sparkles', { size: 12 })}${esc(t('combat.pulsar_tag'))}</span>` : ''}
          </div>
          <div class="mini-bar"><span style="width:${hpPct}%;background:${hpPct < 35 ? '#ffb469' : e.color}"></span></div>
          <div class="contact-actions">
            <button type="button" class="btn-sm icon-inline-btn ${locked ? 'danger' : 'primary'}" data-action="lock-entity" data-entity="${e.id}">
              ${ti('target', { size: 12, color: locked ? '#ef6c72' : '#4fd1c5' })}
              <span>${esc(t('combat.lock'))}</span>
            </button>
            <button type="button" class="btn-sm icon-inline-btn" data-action="locate-point" data-x="${Math.round(e.pos.x)}" data-y="${Math.round(e.pos.y)}" title="${esc(t('combat.locate'))}">
              ${ti('eye', { size: 12 })}
              <span>${esc(t('combat.locate'))}</span>
            </button>
          </div>
        </div>`;
      })
      .join('');

    const contactsHtml =
      totalHostiles === 0
        ? `<p class="muted-note" data-key="contacts-empty">${esc(t('combat.no_contacts', { range: Math.round(ship.sensor_range) }))}</p>`
        : `<div class="contact-list" data-key="contacts-list">${entityCardsHtml}${sortedContacts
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
    const launcherTitle = launcher.status === 'ready'
      ? t('action.aim_torpedo')
      : launcher.status === 'missing'
        ? t('combat.torpedo_need_module')
        : t('combat.torpedo_unavailable');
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

        <div class="metric-box ${lockedName ? 'is-target-box' : ''}">
          <span class="row-title-with-icon">
            ${lockedColor ? `<span class="civ-dot" style="background:${esc(lockedColor)}"></span>` : ''}
            ${esc(lockedName ? t('combat.target_locked', { name: lockedName }) : t('combat.target_none'))}
          </span>
          ${
            hasLockedTarget
              ? `<button type="button" class="chip-btn" data-key="clear-target-btn" data-action="clear-target">${esc(t('combat.clear_target'))}</button>`
              : ''
          }
        </div>
      </section>

      <section class="panel-block" data-key="combat-weapons">
        <div class="block-head">
          <h3>${esc(t('combat.weapons_title'))}</h3>
          <button type="button" class="btn-sm primary icon-inline-btn" data-action="aim-torpedo" ${launcher.status === 'ready' ? '' : 'disabled'} title="${esc(launcherTitle)}">
            ${ti('rocket', { size: 15 })}
            <span>${esc(t('combat.aim_torpedo'))}</span>
          </button>
        </div>
        ${weaponRows.length > 0 ? `<div class="weapon-grid" data-key="weapon-list">${weaponRows.join('')}</div>` : `<p class="muted-note" data-key="weapons-empty">${esc(t('combat.no_weapons'))}</p>`}
      </section>

      <section class="panel-block" data-key="combat-contacts">
        <div class="block-head">
          <h3>${esc(t('combat.contacts_title', { count: totalHostiles }))}</h3>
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

export function techEffectBadges(spec: TechSpec, _catalog: StaticCatalog): string[] {
  const badges: string[] = [];
  if (spec.unlocks_gate_activation) badges.push(t('tech.gate_badge'));
  if (spec.unlocks_wormhole_travel) badges.push(t('tech.wormhole_badge'));
  if (spec.id === 'deep_scan_array') badges.push(t('tech.wormhole_vision_badge'));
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
    const harvestingStar =
      ship.alive &&
      !ship.extracted &&
      ship.rates.refueling_star === s.id &&
      (ship.rates.star_harvest_ramping || ship.rates.flows.fuel_in_solar > 0.15);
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
      ${harvestingStar ? renderHarvestEfficiencyCard(ship.rates.star_harvest_efficiency, catalog.harvest_eff_max, ship.rates.star_harvest_ramping, '#f2b66d', `harvest-star-${s.id}`) : ''}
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
    const harvestingPlanet =
      ship.alive && !ship.extracted && ship.rates.extracting_planet === p.id;
    const planetAccent =
      p.kind === 'habitable' ? '#5ce0a0' : p.kind === 'rocky' ? '#df9b74' : '#4fd1c5';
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
      ${harvestingPlanet ? renderHarvestEfficiencyCard(ship.rates.planet_harvest_efficiency, catalog.harvest_eff_max, ship.rates.planet_harvest_ramping, planetAccent, `harvest-planet-${p.id}`) : ''}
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
    const hasGateTech = hasTech(ship.completed_tech_mask, 'warp_gate_activation', catalog);
    const hasCrew = ship.rates.active_population >= GATE_MIN_ACTIVE_CREW;
    const visibleGuardians = (view.entities ?? []).filter((e) => e.anchor_gate_id === g.id).length;
    let desc = t('inspect.gate_unknown');
    let hint = '';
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

      if (!hasGateTech) hint = t('inspect.gate_hint_cipher');
      else if (!hasCrew) hint = t('inspect.gate_hint_crew', { crew: GATE_MIN_ACTIVE_CREW });
      else hint = t('inspect.gate_hint_ready', { duration: formatDurationYears(catalog.gate_activate_time) });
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
      ${visibleGuardians > 0 ? `<p class="inspect-desc" data-key="gate-guardians">${esc(t('inspect.gate_hint_guardians', { count: visibleGuardians }))}</p>` : ''}
      ${hint ? `<p class="inspect-desc" data-key="gate-guidance">${renderResourceTextHtml(hint, 13)}</p>` : ''}
      ${next?.kind === 'dock_gate' && next.gate_id === g.id ? flightFeedback(view) : ''}
      <div class="inspect-actions" data-key="inspect-actions-gate">
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="order-dock-gate" data-id="${g.id}"><span>${esc(t(status?.state === 'active' ? 'inspect.gate_extract' : 'inspect.dock_gate'))}</span><kbd>O</kbd></button>
        <button type="button" class="btn-sm" data-action="queue-dock-gate" data-id="${g.id}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'entity') {
    const e = (view.entities ?? []).find((en) => en.id === selection.entityId);
    if (!e) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(e.pos.x - ship.pos.x, e.pos.y - ship.pos.y);
    const locked = ship.target_entity === e.id;
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti('target', { size: 16, color: e.color })}
        <strong>${esc(e.name)}</strong>
        <span class="mono-val cost-row">${Math.round(dist)} km <span class="cost-chip">${ti('shield-half', { size: 12, color: e.color })}${Math.round(e.hp)}/${Math.round(e.max_hp)}</span></span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(t('inspect.entity_gate_guardian'))}</p>
      <div class="inspect-actions" data-key="inspect-actions-entity">
        <button type="button" class="btn-sm ${locked ? 'primary' : 'danger'} icon-inline-btn" data-action="lock-entity" data-entity="${e.id}"><span>${esc(t(locked ? 'combat.clear_target' : 'inspect.lock_target'))}</span><kbd>L</kbd></button>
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
    const items = d.items ?? [];
    const techCount = items.filter((entry) => entry.item.kind === 'tech').length;
    const salvagingPct = Math.round(d.salvage_progress * 100);
    const itemsHtml =
      items.length === 0
        ? `<p class="muted-note debris-empty-note" data-key="debris-empty">${esc(t('inspect.debris_resources_only'))}</p>`
        : `<ol class="debris-salvage-list" data-key="debris-list-${d.id}" data-debris-id="${d.id}">${items
            .map((entry, idx) => {
              const isSalvaging =
                d.active_salvage_id === entry.salvage_id && d.salvage_progress > 0.005;
              const durLabel = formatDurationYears(entry.salvage_time);
              const isFirst = idx === 0;
              const isLast = idx === items.length - 1;
              const moveBtnsHtml =
                items.length > 1
                  ? `<div class="debris-row-moves">
                      <button type="button" class="debris-move-btn" data-action="debris-move-front" data-debris="${d.id}" data-salvage-id="${entry.salvage_id}" ${isFirst ? 'disabled' : ''} title="${esc(t('inspect.debris_move_front'))}" aria-label="${esc(t('inspect.debris_move_front'))}">
                        ${ti('arrow-bar-to-up', { size: 12 })}
                      </button>
                      <button type="button" class="debris-move-btn" data-action="debris-move-back" data-debris="${d.id}" data-salvage-id="${entry.salvage_id}" ${isLast ? 'disabled' : ''} title="${esc(t('inspect.debris_move_back'))}" aria-label="${esc(t('inspect.debris_move_back'))}">
                        ${ti('arrow-bar-to-down', { size: 12 })}
                      </button>
                    </div>`
                  : '';

              if (entry.item.kind === 'resource') {
                const res = entry.item.resource;
                const resMeta =
                  res === 'fuel'
                    ? { icon: 'flame' as TablerIconName, accent: '#f2b66d', label: t('telemetry.fuel') }
                    : res === 'biomass'
                      ? { icon: 'leaf' as TablerIconName, accent: '#5ce0a0', label: t('telemetry.biomass') }
                      : { icon: 'diamond' as TablerIconName, accent: '#df9b74', label: t('telemetry.mineral') };
                const amtLabel = String(Math.round(entry.amount));
                return `<li class="debris-salvage-row is-resource ${isSalvaging ? 'is-salvaging' : ''}" style="--slot-accent:${resMeta.accent}" data-key="salvage-${entry.salvage_id}" data-salvage-id="${entry.salvage_id}">
                  <span class="debris-drag-handle" aria-hidden="true">${ti('grip-vertical', { size: 13 })}</span>
                  <span class="debris-order-idx">${idx + 1}</span>
                  ${ti(resMeta.icon, { size: 14, color: resMeta.accent })}
                  <div class="debris-row-main">
                    <div class="debris-row-head">
                      <span class="debris-row-name">${esc(resMeta.label)}</span>
                      <span class="mono-val debris-res-amt">${amtLabel}</span>
                    </div>
                    ${isSalvaging ? `<div class="debris-row-progress"><div class="queue-progress-track"><span style="width:${salvagingPct}%;background:${resMeta.accent}"></span></div><span class="mono-val">${salvagingPct}%</span></div>` : ''}
                  </div>
                  <span class="debris-row-dur mono-val">${esc(durLabel)}</span>
                  ${moveBtnsHtml}
                </li>`;
              }

              if (entry.item.kind === 'tech') {
                const tid = entry.item.tech;
                const spec = catalog.techs.find((item) => item.id === tid);
                const isGateKey = tid === 'warp_gate_activation';
                const accent = isGateKey
                  ? '#38e8ff'
                  : spec
                    ? TECH_CAT_ACCENTS[spec.category]
                    : '#b38cf7';
                const icon: TablerIconName = isGateKey
                  ? 'aperture'
                  : spec
                    ? techCategoryIconName(spec.category)
                    : 'microscope';
                const classIconHtml = isGateKey
                  ? `<span class="debris-class-icon is-gate-key" title="${esc(t('sp.badge_gate_key'))}" aria-label="${esc(t('sp.badge_gate_key'))}">${ti('aperture', { size: 12, color: '#38e8ff' })}</span>`
                  : `<span class="debris-class-icon is-tech" title="${esc(t('inspect.debris_tag_tech'))}" aria-label="${esc(t('inspect.debris_tag_tech'))}">${ti('microscope', { size: 12, color: '#b38cf7' })}</span>`;
                return `<li class="debris-salvage-row is-tech ${isGateKey ? 'is-gate-key' : ''} ${isSalvaging ? 'is-salvaging' : ''}" style="--slot-accent:${accent}" data-key="salvage-${entry.salvage_id}" data-salvage-id="${entry.salvage_id}">
                  <span class="debris-drag-handle" aria-hidden="true">${ti('grip-vertical', { size: 13 })}</span>
                  <span class="debris-order-idx">${idx + 1}</span>
                  ${ti(icon, { size: 14, color: accent })}
                  <div class="debris-row-main">
                    <div class="debris-row-head">
                      <span class="debris-row-name">${esc(tTech(tid))}</span>
                      ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                      ${classIconHtml}
                    </div>
                    ${isSalvaging ? `<div class="debris-row-progress"><div class="queue-progress-track"><span style="width:${salvagingPct}%;background:${accent}"></span></div><span class="mono-val">${salvagingPct}%</span></div>` : ''}
                  </div>
                  <span class="debris-row-dur mono-val">${esc(durLabel)}</span>
                  ${moveBtnsHtml}
                </li>`;
              }
              const bp = entry.item.module.blueprint;
              const spec = blueprintSpec(catalog, bp);
              const kind = spec?.kind ?? 'research';
              const accent = FACILITY_ACCENTS[kind];
              const classIconHtml = `<span class="debris-class-icon is-module" title="${esc(t('inspect.debris_tag_module'))}" aria-label="${esc(t('inspect.debris_tag_module'))}">${ti('package', { size: 12, color: '#df9b74' })}</span>`;
              return `<li class="debris-salvage-row is-module ${isSalvaging ? 'is-salvaging' : ''}" style="--slot-accent:${accent}" data-key="salvage-${entry.salvage_id}" data-salvage-id="${entry.salvage_id}">
                <span class="debris-drag-handle" aria-hidden="true">${ti('grip-vertical', { size: 13 })}</span>
                <span class="debris-order-idx">${idx + 1}</span>
                ${ti(facilityIconName(kind), { size: 14, color: accent })}
                <div class="debris-row-main">
                  <div class="debris-row-head">
                    <span class="debris-row-name">${esc(tBlueprint(bp))}</span>
                    ${spec ? `<span class="tier-tag">T${spec.tier}</span>` : ''}
                    ${classIconHtml}
                  </div>
                  ${isSalvaging ? `<div class="debris-row-progress"><div class="queue-progress-track"><span style="width:${salvagingPct}%;background:${accent}"></span></div><span class="mono-val">${salvagingPct}%</span></div>` : ''}
                </div>
                <span class="debris-row-dur mono-val">${esc(durLabel)}</span>
                ${moveBtnsHtml}
              </li>`;
            })
            .join('')}</ol>`;

    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti('package', { size: 16, color: d.color })}
        <strong>${esc(d.original_ship_name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <div class="inspect-desc cost-row" data-key="inspect-desc">
        <span class="cost-chip">${ti('flame', { size: 12 })}${Math.round(d.resources.fuel)}</span>
        <span class="cost-chip">${ti('leaf', { size: 12 })}${Math.round(d.resources.biomass)}</span>
        <span class="cost-chip">${ti('diamond', { size: 12 })}${Math.round(d.resources.mineral)}</span>
        <span class="cost-chip">${ti('package', { size: 12 })}${d.module_count}</span>
        ${techCount > 0 ? `<span class="cost-chip">${ti('microscope', { size: 12, color: '#b38cf7' })}${techCount}</span>` : ''}
      </div>
      <div class="debris-salvage-section" data-key="debris-salvage-section">
        ${itemsHtml}
      </div>
      ${next?.kind === 'loot_debris' && next.debris_id === d.id ? flightFeedback(view) : ''}
      <div class="inspect-actions" data-key="inspect-actions-debris">
        <button type="button" class="btn-sm primary icon-inline-btn" data-action="order-loot" data-id="${d.id}"><span>${esc(t('inspect.loot_debris'))}</span><kbd>O</kbd></button>
        <button type="button" class="btn-sm" data-action="queue-loot" data-id="${d.id}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'wormhole') {
    const wormholes = view.wormholes ?? [];
    const w = wormholes.find((wh) => wh.id === selection.wormholeId);
    if (!w) {
      el.hidden = true;
      return;
    }
    const partner = wormholes.find((wh) => wh.id === w.partner_id);
    const dist = Math.hypot(w.pos.x - ship.pos.x, w.pos.y - ship.pos.y);
    const pairDist = partner ? Math.hypot(partner.pos.x - w.pos.x, partner.pos.y - w.pos.y) : 0;
    const stabilized = hasTech(ship.completed_tech_mask, 'wormhole_stabilization', catalog);
    const hasVision = hasTech(ship.completed_tech_mask, 'deep_scan_array', catalog);
    const partnerName = partner?.name ?? `#${w.partner_id}`;
    const statusDesc =
      stabilized && hasVision
        ? t('inspect.wormhole_vision_ready')
        : stabilized
          ? t('inspect.wormhole_ready', { partner: partnerName })
          : hasVision
            ? t('inspect.wormhole_vision_only')
            : t('inspect.wormhole_locked');

    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        ${ti('sparkles', { size: 16, color: stabilized ? '#9d96ff' : '#8094b4' })}
        <strong>${esc(w.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect" aria-label="${esc(t('window.close'))}">${ti('circle-x', { size: 15, color: '#9ab0c9' })}</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(t('inspect.wormhole_linked', { partner: partnerName, dist: Math.round(pairDist) }))}</p>
      <p class="inspect-desc" data-key="wormhole-status">${esc(statusDesc)}</p>
      ${next?.kind === 'enter_wormhole' && next.wormhole_id === w.id ? flightFeedback(view) : ''}
      <div class="inspect-actions" data-key="inspect-actions-wormhole">
        ${
          partner
            ? `<button type="button" class="btn-sm icon-inline-btn" data-action="jump-wormhole-pair" data-id="${partner.id}" data-x="${Math.round(partner.pos.x)}" data-y="${Math.round(partner.pos.y)}">${ti('eye', { size: 12 })}<span>${esc(t('inspect.wormhole_jump_camera', { partner: partnerName }))}</span></button>`
            : ''
        }
        ${
          stabilized
            ? `<button type="button" class="btn-sm primary icon-inline-btn" data-action="order-wormhole" data-id="${w.id}"><span>${esc(t('inspect.wormhole_transit'))}</span><kbd>O</kbd></button>
               <button type="button" class="btn-sm" data-action="queue-wormhole" data-id="${w.id}">${esc(t('inspect.add_stop'))}</button>`
            : ''
        }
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
      case 'set-slot-mode': {
        event.stopPropagation();
        const idx = Number(btn.dataset['slot']);
        const mode = btn.dataset['mode'] as FacilityMode | undefined;
        if (mode === 'off' || mode === 'normal' || mode === 'prioritized') {
          cb.send({ type: 'set_slot_mode', slot_index: idx, mode });
        }
        break;
      }
      case 'set-category-mode': {
        event.stopPropagation();
        const mode = btn.dataset['mode'] as FacilityMode | undefined;
        if (mode !== 'off' && mode !== 'normal' && mode !== 'prioritized') break;
        const slotList = (btn.dataset['slots'] ?? '')
          .split(',')
          .map((s) => Number(s))
          .filter((n) => Number.isInteger(n) && n >= 0);
        for (const idx of slotList) {
          const slot = view.self_ship.slots[idx];
          if (slot && slot.state === 'active' && slot.mode !== mode) {
            cb.send({ type: 'set_slot_mode', slot_index: idx, mode });
          }
        }
        break;
      }
      case 'match-crew-jobs': {
        event.stopPropagation();
        const ratio = Number(btn.dataset['ratio']);
        if (Number.isFinite(ratio)) {
          cb.send({ type: 'set_active_pop_ratio', ratio: Math.max(0, Math.min(1, ratio)) });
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
      case 'dismantle-item': {
        const itemId = Number(btn.dataset['item']);
        if (Number.isInteger(itemId)) {
          cb.send({ type: 'dismantle_module', item_id: itemId });
        }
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
      case 'lock-entity': {
        const eid = Number(btn.dataset['entity']);
        const next = view.self_ship.target_entity === eid ? null : eid;
        cb.send({ type: 'set_target_entity', target_id: next });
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
      case 'jump-wormhole-pair': {
        const x = Number(btn.dataset['x']);
        const y = Number(btn.dataset['y']);
        const partnerId = Number(btn.dataset['id']);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          cb.focusWorldPoint?.(x, y);
        }
        if (Number.isInteger(partnerId)) {
          cb.selectWormhole?.(partnerId);
        }
        break;
      }
      case 'aim-torpedo':
        cb.triggerAbility?.('torpedo');
        break;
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
      case 'order-wormhole':
      case 'queue-wormhole': {
        const id = Number(btn.dataset['id']);
        const stop: RouteStop = { kind: 'enter_wormhole', wormhole_id: id };
        cb.send(action === 'order-wormhole' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-loot': {
        const id = Number(btn.dataset['id']);
        cb.send({ type: 'set_route', stops: [{ kind: 'loot_debris', debris_id: id }] });
        break;
      }
      case 'queue-loot': {
        const id = Number(btn.dataset['id']);
        cb.send({ type: 'push_route_stop', stop: { kind: 'loot_debris', debris_id: id } });
        break;
      }
      case 'debris-move-front':
      case 'debris-move-back': {
        event.stopPropagation();
        const debrisId = Number(btn.dataset['debris']);
        const salvageId = Number(btn.dataset['salvageId']);
        const deb = view.debris.find((item) => item.id === debrisId);
        if (!deb || !Number.isInteger(salvageId)) break;
        const ids = deb.items.map((item) => item.salvage_id);
        const curIdx = ids.indexOf(salvageId);
        if (curIdx < 0) break;
        ids.splice(curIdx, 1);
        if (action === 'debris-move-front') {
          ids.unshift(salvageId);
        } else {
          ids.push(salvageId);
        }
        cb.send({ type: 'set_debris_salvage_order', debris_id: debrisId, order: ids });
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
    }
  });

  root.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.closest(`.${READONLY_CLASS}`)) return;
    if (input.dataset['range'] === 'pop-ratio') {
      cb.send({ type: 'set_active_pop_ratio', ratio: Number(input.value) / 1000 });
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
    } else if (input.dataset['range'] === 'pop-ratio') {
      const view = getView();
      if (view && view.self_ship.resources.biomass <= 0.5 && Number(input.value) > 0) {
        input.value = String(Math.round(view.self_ship.active_ratio * 1000));
      }
    }
  });

  // Pointer-event drag-to-reorder for debris scavenging sequences (desktop mouse + touch).
  let dragState: {
    pointerId: number;
    list: HTMLElement;
    row: HTMLElement;
    debrisId: number;
    startY: number;
    started: boolean;
    dropTarget: HTMLElement | null;
    dropAfter: boolean;
  } | null = null;

  const clearDropIndicators = (list: HTMLElement) => {
    list
      .querySelectorAll('.is-drop-before, .is-drop-after')
      .forEach((node) => node.classList.remove('is-drop-before', 'is-drop-after'));
  };

  const finishDrag = (commit: boolean) => {
    if (!dragState) return;
    const { list, row, debrisId, started, dropTarget, dropAfter, pointerId } = dragState;
    dragState = null;
    if (row.hasPointerCapture(pointerId)) {
      row.releasePointerCapture(pointerId);
    }
    row.classList.remove('is-dragging');
    list.classList.remove('is-reordering');
    clearDropIndicators(list);
    delete root.dataset['dragging'];
    if (!commit || !started || !dropTarget || dropTarget === row) return;

    const rows = Array.from(list.querySelectorAll<HTMLElement>('.debris-salvage-row'));
    const fromIdx = rows.indexOf(row);
    const targetIdx = rows.indexOf(dropTarget);
    if (fromIdx < 0 || targetIdx < 0) return;

    if (dropAfter) {
      dropTarget.after(row);
    } else {
      dropTarget.before(row);
    }
    const reordered = Array.from(list.querySelectorAll<HTMLElement>('.debris-salvage-row'));
    reordered.forEach((el, idx) => {
      const idxEl = el.querySelector('.debris-order-idx');
      if (idxEl) idxEl.textContent = String(idx + 1);
    });
    const order = reordered
      .map((el) => Number(el.dataset['salvageId']))
      .filter((id) => Number.isInteger(id));
    if (order.length > 0) {
      cb.send({ type: 'set_debris_salvage_order', debris_id: debrisId, order });
    }
  };

  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('button')) return;
    const row = target?.closest<HTMLElement>('.debris-salvage-row') ?? null;
    if (!row || row.closest(`.${READONLY_CLASS}`)) return;
    // On touch devices, only the drag handle initiates reordering so swiping rows scrolls naturally.
    if (e.pointerType === 'touch' && !target?.closest('.debris-drag-handle')) return;
    const list = row.closest<HTMLElement>('.debris-salvage-list');
    if (!list) return;
    const rows = list.querySelectorAll('.debris-salvage-row');
    if (rows.length <= 1) return;
    const debrisId = Number(list.dataset['debrisId']);
    if (!Number.isInteger(debrisId)) return;

    e.stopPropagation();
    row.setPointerCapture(e.pointerId);
    dragState = {
      pointerId: e.pointerId,
      list,
      row,
      debrisId,
      startY: e.clientY,
      started: false,
      dropTarget: null,
      dropAfter: false,
    };
  });

  root.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    if (!dragState.started) {
      if (Math.abs(e.clientY - dragState.startY) < 4) return;
      dragState.started = true;
      root.dataset['dragging'] = '1';
      dragState.row.classList.add('is-dragging');
      dragState.list.classList.add('is-reordering');
    }
    e.preventDefault();
    e.stopPropagation();
    const { list, row } = dragState;
    clearDropIndicators(list);
    const siblings = Array.from(list.querySelectorAll<HTMLElement>('.debris-salvage-row')).filter(
      (el) => el !== row,
    );
    let chosen: HTMLElement | null = null;
    let after = false;
    for (const sib of siblings) {
      const rect = sib.getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      if (e.clientY < mid) {
        chosen = sib;
        after = false;
        break;
      }
      chosen = sib;
      after = true;
    }
    dragState.dropTarget = chosen;
    dragState.dropAfter = after;
    if (chosen) {
      chosen.classList.add(after ? 'is-drop-after' : 'is-drop-before');
    }
  });

  root.addEventListener('pointerup', (e) => {
    if (dragState && e.pointerId === dragState.pointerId) {
      finishDrag(true);
    }
  });

  root.addEventListener('pointercancel', (e) => {
    if (dragState && e.pointerId === dragState.pointerId) {
      finishDrag(false);
    }
  });
}
