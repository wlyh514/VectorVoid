import {
  t,
  tBlueprint,
  tFacilityKind,
  tSpecialProject,
  tSpecialProjectDesc,
  tTech,
  tTechCategory,
  type MessageKey,
} from '../i18n/index.ts';
import type {
  PlayerView,
  SpecialProjectKind,
  SpecialRewardKind,
  StaticCatalog,
} from '../protocol.ts';
import {
  facilityIconName,
  techCategoryIconName,
  ti,
  type TablerIconName,
} from './icons.ts';
import {
  blueprintStatChipsHtml,
  FACILITY_ACCENTS,
  TECH_CAT_ACCENTS,
  techEffectBadgesHtml,
  theoryOutlookHtml,
  type WindowId,
} from './panels.ts';
import { renderResourceTextHtml } from './resourceIcons.ts';
import {
  SpecialProjectRewardQueue,
  type SpecialProjectCompletedEvent,
} from './specialProjectQueue.ts';
import { formatYearClock } from './timeFormat.ts';

const MOBILE_BREAKPOINT = 720;

const PROJECT_ICONS: Record<SpecialProjectKind, TablerIconName> = {
  ancient_data_vault: 'server',
  precursor_relic: 'sparkles',
  solar_anomaly: 'sun',
  derelict_shipyard: 'tool',
  bio_sanctuary: 'leaf',
  gate_cipher: 'aperture',
};

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

interface RewardTileSpec {
  readonly icon: TablerIconName;
  readonly color: string;
  readonly label: string;
  readonly value: string;
}

function renderRewardTiles(tiles: readonly RewardTileSpec[]): string {
  const colsClass = tiles.length === 1 ? ' is-single' : '';
  const items = tiles
    .map(
      (tile) => `<div class="sp-reward-tile" style="--tile-accent:${tile.color}" title="${esc(tile.label)}" aria-label="${esc(`${tile.label} ${tile.value}`)}">
        <div class="sp-reward-tile-icon">${ti(tile.icon, { size: 18, color: tile.color })}</div>
        <strong class="sp-reward-tile-val">${esc(tile.value)}</strong>
      </div>`,
    )
    .join('');
  return `<div class="sp-reward-grid${colsClass}">${items}</div>`;
}

function resourceTiles(fuel: number, biomass: number, mineral: number, pop = 0): RewardTileSpec[] {
  const tiles: RewardTileSpec[] = [];
  if (fuel > 0) {
    tiles.push({
      icon: 'flame',
      color: '#f2b66d',
      label: t('telemetry.fuel'),
      value: `+${Math.round(fuel)}`,
    });
  }
  if (biomass > 0) {
    tiles.push({
      icon: 'leaf',
      color: '#5ce0a0',
      label: t('telemetry.biomass'),
      value: `+${Math.round(biomass)}`,
    });
  }
  if (mineral > 0) {
    tiles.push({
      icon: 'diamond',
      color: '#df9b74',
      label: t('telemetry.mineral'),
      value: `+${Math.round(mineral)}`,
    });
  }
  if (pop > 0) {
    tiles.push({
      icon: 'user',
      color: '#b38cf7',
      label: t('telemetry.pop'),
      value: `+${Math.round(pop)}`,
    });
  }
  return tiles;
}

function renderRewardBody(reward: SpecialRewardKind, catalog: StaticCatalog): string {
  switch (reward.kind) {
    case 'resources': {
      const tiles = resourceTiles(reward.fuel, reward.biomass, reward.mineral, reward.pop);
      return renderRewardTiles(tiles);
    }

    case 'research_progress': {
      const tiles: RewardTileSpec[] = [
        {
          icon: 'microscope',
          color: '#b38cf7',
          label: t('sp.popup_research_label'),
          value: `+${Math.round(reward.amount)}`,
        },
      ];
      return `${renderRewardTiles(tiles)}
        <p class="sp-reward-footnote">${renderResourceTextHtml(t('sp.popup_research_burst'), 12)}</p>`;
    }

    case 'combo_resources_and_research': {
      const tiles = resourceTiles(reward.fuel, reward.biomass, reward.mineral);
      if (reward.research > 0) {
        tiles.push({
          icon: 'microscope',
          color: '#b38cf7',
          label: t('sp.popup_research_label'),
          value: `+${Math.round(reward.research)}`,
        });
      }
      return `${renderRewardTiles(tiles)}
        ${reward.research > 0 ? `<p class="sp-reward-footnote">${renderResourceTextHtml(t('sp.popup_research_burst'), 12)}</p>` : ''}`;
    }

    case 'complete_tech': {
      const tid = reward.preferred;
      const spec = tid ? catalog.techs.find((item) => item.id === tid) : undefined;
      if (!tid || !spec) {
        return `<div class="sp-reward-feature" style="--feature-accent:#b38cf7">
          <div class="sp-reward-feature-icon">${ti('microscope', { size: 22, color: '#b38cf7' })}</div>
          <div class="sp-reward-feature-main">
            <strong>${esc(t('sp.reward_complete_random_tech'))}</strong>
            <span class="sp-reward-feature-sub">${esc(t('sp.popup_tech_unlocked'))}</span>
          </div>
        </div>`;
      }
      const accent = TECH_CAT_ACCENTS[spec.category];
      const badges = techEffectBadgesHtml(spec, catalog)
        .map((badge) => `<span>${badge}</span>`)
        .join('');
      return `<div class="sp-reward-feature" style="--feature-accent:${accent}">
        <div class="sp-reward-feature-icon">${ti(techCategoryIconName(spec.category), { size: 22, color: accent })}</div>
        <div class="sp-reward-feature-main">
          <div class="sp-reward-feature-head">
            <strong>${esc(tTech(tid))}</strong>
            <span class="tier-tag">T${spec.tier}</span>
            <span class="meta-pill good row-title-with-icon">${ti('circle-check', { size: 11, color: '#5ce0a0' })}${esc(t('tech.completed'))}</span>
          </div>
          <span class="sp-reward-feature-sub">${esc(tTechCategory(spec.category))} · ${esc(t('sp.popup_tech_unlocked'))}</span>
          ${badges ? `<div class="tech-badges">${badges}</div>` : ''}
          ${theoryOutlookHtml(spec, catalog)}
        </div>
      </div>`;
    }

    case 'grant_module': {
      const bp = catalog.blueprints.find((item) => item.id === reward.blueprint);
      const accent = bp ? FACILITY_ACCENTS[bp.kind] : '#4fd1c5';
      const icon: TablerIconName = bp ? facilityIconName(bp.kind) : 'package';
      const stats = bp
        ? blueprintStatChipsHtml(bp)
            .map((chip) => `<span>${chip}</span>`)
            .join('')
        : '';
      return `<div class="sp-reward-feature" style="--feature-accent:${accent}">
        <div class="sp-reward-feature-icon">${ti(icon, { size: 22, color: accent })}</div>
        <div class="sp-reward-feature-main">
          <div class="sp-reward-feature-head">
            <strong>${esc(tBlueprint(reward.blueprint))}</strong>
            ${bp ? `<span class="tier-tag">T${bp.tier}</span>` : ''}
            ${bp ? `<span class="meta-pill cyan">${esc(tFacilityKind(bp.kind))}</span>` : ''}
          </div>
          ${stats ? `<div class="tech-badges">${stats}</div>` : ''}
          <span class="sp-reward-cargo-note row-title-with-icon">${ti('package', { size: 13, color: '#4fd1c5' })}${esc(t('sp.popup_delivered_cargo'))}</span>
        </div>
      </div>`;
    }
  }
}

interface RewardShortcut {
  readonly windowId: WindowId;
  readonly icon: TablerIconName;
  readonly labelKey: MessageKey;
}

function rewardShortcut(reward: SpecialRewardKind): RewardShortcut {
  switch (reward.kind) {
    case 'grant_module':
      return { windowId: 'ship', icon: 'package', labelKey: 'sp.popup_open_cargo' };
    case 'complete_tech':
    case 'research_progress':
    case 'combo_resources_and_research':
      return { windowId: 'tech', icon: 'microscope', labelKey: 'sp.popup_open_research' };
    case 'resources':
      return { windowId: 'resources', icon: 'chart-pie', labelKey: 'sp.popup_open_resources' };
  }
}

export function renderSpecialProjectPopupHtml(
  event: SpecialProjectCompletedEvent,
  catalog: StaticCatalog,
  remainingCount = 0,
): string {
  const spec = catalog.special_projects.find((item) => item.id === event.project_kind);
  const queue = spec?.queue ?? 'research';
  const isGateCipher = event.project_kind === 'gate_cipher';
  const accent = isGateCipher ? '#38e8ff' : queue === 'research' ? '#c084fc' : '#f2b66d';
  const queueIcon: TablerIconName = queue === 'research' ? 'microscope' : 'tool';
  const queueLabel = isGateCipher
    ? t('sp.badge_gate_key')
    : queue === 'research'
      ? t('sp.queue_research')
      : t('sp.queue_manufacture');
  const heroIcon = PROJECT_ICONS[event.project_kind];
  const shortcut = rewardShortcut(event.reward);
  const ackLabel =
    remainingCount > 0 ? t('sp.popup_next', { count: remainingCount }) : t('sp.popup_ack');

  return `
    <header class="win-header sp-popup-header" data-drag-handle="1">
      <div class="win-title-group">
        ${ti('flask-2', { size: 17, color: accent, className: 'win-ti' })}
        <h2 class="win-title">${esc(t('sp.popup_title'))}</h2>
        ${remainingCount > 0 ? `<span class="meta-pill pulsar-pill">${esc(t('sp.popup_queue_badge', { count: remainingCount }))}</span>` : ''}
      </div>
      <div class="win-controls">
        <button type="button" class="win-ctrl-btn win-close-btn" data-sp-action="dismiss" title="${esc(t('window.close'))}" aria-label="${esc(t('window.close'))}">
          ${ti('circle-x', { size: 15, color: '#9ab0c9' })}
        </button>
      </div>
    </header>
    <div class="win-body sp-popup-body">
      <div class="sp-popup-hero" style="--sp-accent:${accent}">
        <div class="sp-popup-emblem">${ti(heroIcon, { size: 24, color: accent })}</div>
        <div class="sp-popup-hero-copy">
          <div class="sp-popup-hero-head">
            <h3>${esc(tSpecialProject(event.project_kind))}</h3>
            <span class="meta-pill ${queue === 'research' ? 'pulsar-pill' : 'cyan'} row-title-with-icon">${ti(queueIcon, { size: 11 })}${esc(queueLabel)}</span>
          </div>
          <p class="sp-popup-desc">${esc(tSpecialProjectDesc(event.project_kind))}</p>
          <span class="sp-popup-time row-title-with-icon">${ti('clock', { size: 12, color: '#849bb5' })}${esc(formatYearClock(event.time))}</span>
        </div>
      </div>

      <section class="sp-popup-rewards" aria-label="${esc(t('sp.popup_rewards_heading'))}">
        <div class="sp-popup-section-label">${esc(t('sp.popup_rewards_heading'))}</div>
        ${renderRewardBody(event.reward, catalog)}
      </section>
    </div>
    <footer class="sp-popup-footer">
      <button type="button" class="btn-secondary icon-inline-btn" data-sp-action="open-window" data-window="${shortcut.windowId}">
        ${ti(shortcut.icon, { size: 14 })}
        <span>${esc(t(shortcut.labelKey))}</span>
      </button>
      <button type="button" class="btn-primary" data-sp-action="dismiss">
        ${esc(ackLabel)}
      </button>
    </footer>
  `;
}

export interface SpecialProjectPopupOptions {
  readonly onOpenWindow: (id: WindowId) => void;
}

export interface SpecialProjectPopupController {
  syncView(view: PlayerView, catalog: StaticCatalog, allowAutoPopup: boolean): void;
  show(event: SpecialProjectCompletedEvent, catalog: StaticCatalog): void;
  dismiss(): boolean;
  dismissAll(): void;
  reset(): void;
  isOpen(): boolean;
  refreshLocale(): void;
}

export function createSpecialProjectPopup(
  el: HTMLElement,
  options: SpecialProjectPopupOptions,
): SpecialProjectPopupController {
  const queue = new SpecialProjectRewardQueue();
  let lastCatalog: StaticCatalog | null = null;
  let customPos: { x: number; y: number } | null = null;
  let dragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  const isCompactViewport = () => window.innerWidth <= MOBILE_BREAKPOINT;

  function applyPosition(): void {
    if (isCompactViewport() || customPos === null) {
      el.style.left = '';
      el.style.top = '';
      el.classList.remove('is-positioned');
      return;
    }
    const parent = el.parentElement;
    const maxW = parent?.clientWidth ?? window.innerWidth;
    const maxH = parent?.clientHeight ?? window.innerHeight;
    const w = el.offsetWidth || 440;
    const h = el.offsetHeight || 280;
    const x = Math.max(12, Math.min(maxW - Math.min(w, 220), customPos.x));
    const y = Math.max(12, Math.min(maxH - Math.min(h, 120), customPos.y));
    customPos = { x, y };
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.classList.add('is-positioned');
  }

  function render(): void {
    const current = queue.current;
    if (!current || !lastCatalog) {
      el.hidden = true;
      customPos = null;
      el.style.left = '';
      el.style.top = '';
      el.classList.remove('is-positioned', 'is-dragging');
      el.innerHTML = '';
      return;
    }
    const spec = lastCatalog.special_projects.find((item) => item.id === current.project_kind);
    const accent =
      current.project_kind === 'gate_cipher'
        ? '#38e8ff'
        : spec?.queue === 'manufacture'
          ? '#f2b66d'
          : '#c084fc';
    el.style.setProperty('--win-accent', accent);
    el.setAttribute('aria-label', `${t('sp.popup_title')}: ${tSpecialProject(current.project_kind)}`);
    el.innerHTML = renderSpecialProjectPopupHtml(current, lastCatalog, queue.remainingCount);
    const wasHidden = el.hidden;
    el.hidden = false;
    if (wasHidden) {
      customPos = null;
    }
    applyPosition();
  }

  el.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-sp-action]');
    if (!btn) return;
    const action = btn.dataset['spAction'];
    if (action === 'dismiss') {
      queue.dismiss();
      render();
    } else if (action === 'open-window') {
      const target = btn.dataset['window'] as WindowId | undefined;
      queue.dismiss();
      render();
      if (target) options.onOpenWindow(target);
    }
  });

  el.addEventListener('pointerdown', (e) => {
    if (isCompactViewport() || e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target?.closest('[data-drag-handle="1"]') || target.closest('button')) return;
    const parent = el.parentElement;
    if (!parent) return;
    dragging = true;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
    customPos = {
      x: rect.left - parentRect.left,
      y: rect.top - parentRect.top,
    };
    applyPosition();
    el.classList.add('is-dragging');
  });

  el.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const parent = el.parentElement;
    if (!parent) return;
    const parentRect = parent.getBoundingClientRect();
    customPos = {
      x: e.clientX - parentRect.left - dragOffsetX,
      y: e.clientY - parentRect.top - dragOffsetY,
    };
    applyPosition();
  });

  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    el.classList.remove('is-dragging');
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);

  return {
    syncView(view, catalog, allowAutoPopup) {
      lastCatalog = catalog;
      const changed = queue.sync({
        shipId: view.self_ship.id,
        events: view.events,
        allowAutoPopup,
      });
      if (changed) render();
    },
    show(event, catalog) {
      lastCatalog = catalog;
      const changed = queue.show(event);
      if (changed || el.hidden) render();
    },
    dismiss() {
      const changed = queue.dismiss();
      if (changed) render();
      return changed;
    },
    dismissAll() {
      const changed = queue.dismissAll();
      if (changed || !el.hidden) render();
    },
    reset() {
      queue.reset();
      lastCatalog = null;
      render();
    },
    isOpen() {
      return !el.hidden && queue.current !== null;
    },
    refreshLocale() {
      if (queue.current && lastCatalog) render();
    },
  };
}
