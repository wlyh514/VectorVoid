import type { Meta, StoryObj } from '@storybook/html-vite';
import { computeActiveAbilities, type ActiveAbilityKind } from '../abilities.ts';
import { t } from '../i18n/index.ts';
import type { ChartSelection } from '../protocol.ts';
import { createStarChart, type AbilityTargetingOverlay } from '../render/chart.ts';
import { renderAbilityControls } from '../ui/abilityBar.ts';
import { createAlertTray, type AlertAction } from '../ui/alerts.ts';
import { ti } from '../ui/icons.ts';
import { createInspectionControls } from '../ui/inspectionControls.ts';
import {
  bindPanelActions,
  formatSigned,
  renderContextInspector,
  type BlueprintFilter,
  type PanelUiState,
  type WindowId,
} from '../ui/panels.ts';
import type { ProjectionHorizon, ResourceFocus } from '../ui/resourceCharts.ts';
import { createSpecialProjectPopup } from '../ui/specialProjectPopup.ts';
import { createWindowManager } from '../ui/windowManager.ts';
import { createMockPlayerView, DUST_FOCUS, MAP_ZOOMS, MOCK_CATALOG, PANEL_WORKSPACE } from './fixtures.ts';

interface ConsoleStoryArgs {
  initialWindow: WindowId | 'none';
  panelsHidden: boolean;
  secondaryWindow: WindowId | 'none';
  galaxyOverview: boolean;
  mapZoom: number;
  showVectors: boolean;
  showTraces: boolean;
  lowFuel: boolean;
  torpedoCooldown: number;
  allAbilities: boolean;
  aimTorpedo: boolean;
  readOnly: boolean;
}

const meta: Meta<ConsoleStoryArgs> = {
  title: 'Screens/Full Console',
  argTypes: {
    initialWindow: {
      control: 'select',
      options: ['none', 'resources', 'ship', 'factory', 'tech', 'nav', 'combat'],
    },
    secondaryWindow: {
      control: 'select',
      options: ['none', 'resources', 'ship', 'factory', 'tech', 'nav', 'combat'],
    },
    galaxyOverview: { control: 'boolean' },
    mapZoom: { control: 'select', options: [0, ...MAP_ZOOMS] },
    showVectors: { control: 'boolean' },
    showTraces: { control: 'boolean' },
    lowFuel: { control: 'boolean' },
    allAbilities: { control: 'boolean' },
    readOnly: { control: 'boolean' },
  },
  args: {
    panelsHidden: false,
    initialWindow: 'resources',
    secondaryWindow: 'none',
    galaxyOverview: false,
    mapZoom: 0,
    showVectors: false,
    showTraces: false,
    lowFuel: false,
    torpedoCooldown: 0,
    allAbilities: false,
    aimTorpedo: false,
    readOnly: false,
  },
  render: (args) => {
    const baseView = createMockPlayerView({ lowFuel: args.lowFuel, incomingAttack: true, torpedoCooldown: args.torpedoCooldown });
    const view = args.allAbilities
      ? {
          ...baseView,
          self_ship: {
            ...baseView.self_ship,
            slots: baseView.self_ship.slots.map((slot, idx) =>
              idx === 4
                ? { state: 'active' as const, module: { item_id: 6, blueprint: 'phase_teleporter' as const }, mode: 'normal' as const, workers: 3, target_workers: 3 }
                : idx === 5
                  ? { state: 'active' as const, module: { item_id: 7, blueprint: 'singularity_generator' as const }, mode: 'normal' as const, workers: 4, target_workers: 4 }
                  : slot,
            ),
            weapon_cooldowns: [0, 2.3, 0.4, args.torpedoCooldown, 0, 7.4],
          },
        }
      : baseView;
    const s = view.self_ship;
    let uiState: PanelUiState = {
      resourceFocus: args.lowFuel ? 'fuel' : 'all',
      resourceHorizon: 120,
      blueprintFilter: 'all',
      readOnly: args.readOnly,
    };
    let selection: ChartSelection = args.aimTorpedo || args.initialWindow === 'combat'
      ? { kind: 'none' }
      : { kind: 'gate', gateId: 0 };

    const root = document.createElement('div');
    root.className = 'sb-full-console';
    // Mirrors body.is-inspecting in the app: swaps command hints for viewing
    // hints and drops gameplay-only chrome (cut-thrust, extraction hint).
    root.classList.toggle('is-inspecting', args.readOnly);

    root.innerHTML = `
      <header class="top-ribbon">
        <div class="ribbon-brand">
          <img src="./vector-void.svg" alt="" width="26" height="26" />
          <h1>${t('app.title')}</h1>
        </div>
        <div class="resource-strip">
          <button class="res-chip res-fuel" type="button" data-res-open="fuel" title="${t('telemetry.fuel')}">
            ${ti('flame', { size: 14 })}
            <span class="res-chip-val">${s.resources.fuel}</span>
            <span class="res-chip-cap">/${s.caps.fuel}</span>
            <span class="rate-num ${s.rates.fuel_net >= 0 ? 'pos' : 'neg'}">${formatSigned(s.rates.fuel_net)}</span>
            <span class="res-chip-bar"><span style="width:${Math.round((s.resources.fuel / s.caps.fuel) * 100)}%"></span></span>
          </button>
          <button class="res-chip res-bio" type="button" data-res-open="biomass" title="${t('telemetry.biomass')}">
            ${ti('leaf', { size: 14 })}
            <span class="res-chip-val">${s.resources.biomass}</span>
            <span class="res-chip-cap">/${s.caps.biomass}</span>
            <span class="rate-num pos">${formatSigned(s.rates.biomass_net)}</span>
            <span class="res-chip-bar"><span style="width:55%"></span></span>
          </button>
          <button class="res-chip res-min" type="button" data-res-open="mineral" title="${t('telemetry.mineral')}">
            ${ti('diamond', { size: 14 })}
            <span class="res-chip-val">${s.resources.mineral}</span>
            <span class="res-chip-cap">/${s.caps.mineral}</span>
            <span class="rate-num pos">${formatSigned(s.rates.mineral_net)}</span>
            <span class="res-chip-bar"><span style="width:48%"></span></span>
          </button>
          <button class="res-chip res-pop" type="button" data-res-open="population" title="${t('telemetry.pop')}">
            ${ti('user', { size: 14 })}
            <span class="res-chip-val">${Math.round(s.population)}</span>
            <span class="res-chip-cap">/${Math.round(s.max_population)}</span>
            <span class="res-chip-bar"><span style="width:${Math.round((s.population / Math.max(1, s.max_population)) * 100)}%"></span></span>
          </button>
          <button aria-keyshortcuts="3" class="res-chip res-sci" type="button" data-win-open="tech" title="${t('dock.tech')}">
            ${ti('microscope', { size: 14 })}
            <span class="res-chip-val">+${s.rates.research_rate.toFixed(1)}${t('time.per_year')}</span>
          </button>
        </div>
        <div class="ribbon-right">
          <div class="hull-chip" title="${t('telemetry.hull')}">
            ${ti('shield-half', { size: 14 })}
            <span class="hull-chip-val">${s.hp}<span class="res-chip-cap">/${s.max_hp}</span></span>
            <span class="hull-chip-bar"><span style="width:${Math.round((s.hp / s.max_hp) * 100)}%"></span></span>
          </div>
          <span class="meta-readout wall-pill" title="${t('status.wall_closing')}">${ti('barrier-block', { size: 13 })}<span>2340 km</span></span>
          <span class="meta-readout civs-pill" title="${t('status.civs_alive', { alive: 5, total: 6 })}">${ti('flag', { size: 13 })}<span>5/6</span></span>
          <div class="clock-cluster" data-phase="running">
            <span class="status-lamp"></span>
            <span class="clock-text">188.0 yr</span>
            <button aria-keyshortcuts="F" class="clock-speed-btn" type="button" title="${t('status.sim_speed', { speed: 1 })}">1×</button>
            <button aria-keyshortcuts="Space" class="clock-pause-btn" type="button" title="${t('action.pause')}">${ti('player-pause', { size: 13 })}</button>
          </div>
          <button aria-keyshortcuts="H" class="pill-button icon-pill-btn guide-btn" type="button" title="${t('guide.button')}">${ti('help-circle', { size: 14 })}</button>
          <button class="pill-button icon-pill-btn" type="button">${ti('server', { size: 14 })}<span class="pill-btn-text">${t('kernel.local')}</span></button>
          <button class="pill-button icon-pill-btn" type="button">${ti('message-language', { size: 14 })}<span>EN</span></button>
        </div>
      </header>

      <main class="stage-root">
        <section class="viewport">
          <canvas id="chart"></canvas>
          <div class="chart-frame"></div>

          <aside class="command-dock">
            <nav class="dock-nav" data-role="dock-nav"></nav>
            <div class="dock-footer">
              <button class="icon-button" type="button" aria-keyshortcuts="P" aria-pressed="false" title="${t('action.hide_panels')}">${ti('eye', { size: 16 })}</button>
              <button class="dock-cut-btn" type="button" title="${t('action.cut_thrust')}">
                ${ti('player-stop', { size: 16 })}
                <kbd>X</kbd>
              </button>
            </div>
          </aside>

          <div class="window-layer" data-role="window-layer"></div>

          <div class="alert-tray" data-role="alert-tray"></div>

          <div class="chart-top-right">
            <div class="system-badge">
              ${ti('sparkles', { size: 16 })}
              <div class="system-meta">
                <div class="system-name">Vela-X Pulsar (840 km)</div>
                <div class="system-sub">${t('tech.pulsar_boost', { pct: 140 })} · Solis Opal</div>
              </div>
            </div>
            <div class="extraction-hint" data-state="cipher" title="${t('hint.find_cipher_tip')}">
              ${ti('aperture', { size: 12, color: '#38e8ff' })}
              <span class="extraction-hint-text">${t('hint.find_cipher')}</span>
            </div>
            <div class="chart-tools">
              <button aria-keyshortcuts="V" class="icon-button" type="button" aria-pressed="${args.showVectors}" data-role="vectors">${ti('direction-arrows', { size: 16 })}</button>
              <button aria-keyshortcuts="T" class="icon-button" type="button" aria-pressed="${args.showTraces}" data-role="traces">${ti('arrow-guide', { size: 16 })}</button>
              <button aria-keyshortcuts="C" class="icon-button" type="button" data-role="snap">${ti('navigation', { size: 16 })}</button>
              <button aria-keyshortcuts="G" class="icon-button" type="button" data-role="galaxy">${ti('map', { size: 16 })}</button>
              <div class="zoom-group">
                <button aria-keyshortcuts="+" class="icon-button" type="button" data-role="zin">${ti('circle-plus', { size: 16 })}</button>
                <button aria-keyshortcuts="-" class="icon-button" type="button" data-role="zout">${ti('circle-minus', { size: 16 })}</button>
              </div>
            </div>
          </div>

          <aside class="context-inspector" data-role="inspector"></aside>

          <div class="ability-bar" data-role="ability-bar" ${args.readOnly ? 'hidden' : ''}></div>
          <div class="ability-target-banner" data-role="ability-target-banner" hidden></div>

          <div id="inspector-strip" data-role="inspector-strip" hidden></div>

          <section class="cmd-window sp-reward-popup" data-role="sp-reward-popup" role="dialog" aria-modal="false" hidden></section>

          <div class="chart-footer">
            <span class="chart-hint">${t('chart.hint')}</span>
            <span class="chart-hint-mobile">${t('chart.hint_mobile')}</span>
            <span class="chart-hint-spectate">${t('chart.hint_spectate')}</span>
            <div class="flight-pill">
              ${ti('gauge', { size: 14 })}
              <span class="flight-speed">77 <span class="flight-unit">km/s</span></span>
              <span class="flight-throttle"><span style="width:72%"></span></span>
              <span class="coords-wrap">
                ${ti('map-pin', { size: 12, color: '#849bb5' })}
                <span class="coords">+1840 / -1120</span>
              </span>
            </div>
          </div>
        </section>
      </main>
    `;

    const dockNav = root.querySelector<HTMLElement>('[data-role="dock-nav"]')!;
    const windowLayer = root.querySelector<HTMLElement>('[data-role="window-layer"]')!;
    const alertTrayEl = root.querySelector<HTMLElement>('[data-role="alert-tray"]')!;
    const spPopupEl = root.querySelector<HTMLElement>('[data-role="sp-reward-popup"]')!;
    const inspector = root.querySelector<HTMLElement>('[data-role="inspector"]')!;
    const canvas = root.querySelector<HTMLCanvasElement>('#chart')!;

    const panelsButton = root.querySelector<HTMLButtonElement>('[aria-keyshortcuts="P"]')!;
    panelsButton.onclick = () => {
      windowLayer.hidden = !windowLayer.hidden;
      refresh();
    };
    const refresh = () => {
      panelsButton.setAttribute('aria-pressed', String(windowLayer.hidden));
      winMgr.renderOpenWindows(view, MOCK_CATALOG, uiState);
      winMgr.syncDockBadges(view);
      alertTray.update(view, MOCK_CATALOG);
    };

    const alertTray = createAlertTray(alertTrayEl, (action: AlertAction) => {
      if (action.kind === 'open-window') winMgr.open(action.windowId);
      else if (action.kind === 'open-resources') {
        uiState = { ...uiState, resourceFocus: action.focus };
        winMgr.open('resources');
      } else if (action.kind === 'focus-contact') {
        const contact = view.contacts.find((c) => c.id === action.shipId);
        if (contact) {
          selection = { kind: 'contact', shipId: contact.id };
          renderContextInspector(inspector, selection, view, MOCK_CATALOG);
        }
      } else if (action.kind === 'inspect-gate') {
        selection = { kind: 'gate', gateId: action.gateId };
        renderContextInspector(inspector, selection, view, MOCK_CATALOG);
      } else if (action.kind === 'open-special-project-reward') {
        spPopup.show(action.event, MOCK_CATALOG);
      } else {
        winMgr.open('nav');
      }
      refresh();
    });

    const spPopup = createSpecialProjectPopup(spPopupEl, {
      onOpenWindow(id) {
        windowLayer.hidden = false;
        winMgr.open(id);
        refresh();
      },
    });

    const abilityBar = root.querySelector<HTMLElement>('[data-role="ability-bar"]')!;
    const banner = root.querySelector<HTMLElement>('[data-role="ability-target-banner"]')!;
    const abilities = computeActiveAbilities(s, MOCK_CATALOG);
    let abilityTarget: AbilityTargetingOverlay | null = null;
    const triggerAbility = (kind: ActiveAbilityKind, cursorClient: AbilityTargetingOverlay['cursorClient'] = null) => {
      const ab = abilities.find((a) => a.kind === kind);
      if (args.readOnly || ab?.status !== 'ready') return;
      abilityTarget = abilityTarget?.mode === kind ? null : { mode: kind, range: ab.range, cursorClient };
      if (abilityTarget && window.innerWidth <= 720) winMgr.closeTopmost();
      renderAbilityControls(abilityBar, banner, abilities, abilityTarget?.mode ?? 'none');
      canvas.style.cursor = abilityTarget ? 'crosshair' : 'grab';
    };

    const winMgr = createWindowManager({
      dockEl: dockNav,
      layerEl: windowLayer,
      getView: () => view,
      callbacks: {
        send() {},
        clearSelection() {},
        triggerAbility,
        setResourceFocus(focus: ResourceFocus) {
          uiState = { ...uiState, resourceFocus: focus };
          refresh();
        },
        setResourceHorizon(horizon: ProjectionHorizon) {
          uiState = { ...uiState, resourceHorizon: horizon };
          refresh();
        },
        setBlueprintFilter(filter: BlueprintFilter) {
          uiState = { ...uiState, blueprintFilter: filter };
          refresh();
        },
      },
      onLayoutChange: refresh,
    });

    root.querySelectorAll<HTMLButtonElement>('[data-res-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const focus = btn.dataset['resOpen'] as ResourceFocus | undefined;
        if (!focus) return;
        uiState = { ...uiState, resourceFocus: focus };
        winMgr.open('resources');
        refresh();
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-win-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset['winOpen'] as WindowId | undefined;
        if (id) winMgr.open(id, { toggle: true });
      });
    });

    bindPanelActions(inspector, () => view, {
      send() {},
      clearSelection() {
        selection = { kind: 'none' };
        renderContextInspector(inspector, selection, view, MOCK_CATALOG);
      },
    });

    if (args.initialWindow !== 'none') {
      winMgr.open(args.initialWindow);
    }
    if (args.secondaryWindow !== 'none' && args.secondaryWindow !== args.initialWindow) {
      winMgr.open(args.secondaryWindow, { keepOpen: true });
    }
    windowLayer.hidden = args.panelsHidden;
    if (args.readOnly) {
      const stripMount = root.querySelector<HTMLElement>('[data-role="inspector-strip"]')!;
      const controls = createInspectionControls(
        () => {},
        () => {},
        () => {},
        stripMount,
      );
      controls.update(view, 'map', null);
    }
    if (!args.readOnly) {
      renderAbilityControls(abilityBar, banner, abilities, 'none');
      abilityBar.onclick = (event) => {
        const button = (event.target as Element).closest<HTMLButtonElement>('[data-ability]');
        if (button && button.getAttribute('aria-disabled') !== 'true') {
          triggerAbility(button.dataset['ability'] as ActiveAbilityKind);
        }
      };
      canvas.onpointermove = (event) => {
        if (abilityTarget) abilityTarget = { ...abilityTarget, cursorClient: { x: event.clientX, y: event.clientY } };
      };
      canvas.oncontextmenu = (event) => {
        event.preventDefault();
        if (abilityTarget) triggerAbility(abilityTarget.mode);
      };
    }
    refresh();
    renderContextInspector(inspector, selection, view, MOCK_CATALOG);

    requestAnimationFrame(() => {
      const chart = createStarChart(canvas);
      const ro = new ResizeObserver(() => chart.resize());
      ro.observe(canvas);
      chart.resize();
      if (args.galaxyOverview) chart.setGalaxyOverview(view.map_half_size);
      else if (args.mapZoom) chart.focusWorldPoint(DUST_FOCUS.x, DUST_FOCUS.y);
      else chart.centerOnShip();
      if (args.mapZoom) chart.zoomBy(args.mapZoom / chart.getZoom());
      if (args.aimTorpedo) {
        const rect = canvas.getBoundingClientRect();
        triggerAbility('torpedo', {
          x: rect.left + rect.width / 2 + 208 * chart.getZoom(),
          y: rect.top + rect.height / 2 - 36 * chart.getZoom(),
        });
      }

      let showVec = args.showVectors;
      let showTr = args.showTraces;
      const zinBtn = root.querySelector<HTMLButtonElement>('[data-role="zin"]');
      const zoutBtn = root.querySelector<HTMLButtonElement>('[data-role="zout"]');
      const syncZoomBtns = () => {
        if (zinBtn) zinBtn.disabled = !chart.canStepZoom(1, MOCK_CATALOG.map_half_size);
        if (zoutBtn) zoutBtn.disabled = !chart.canStepZoom(-1, MOCK_CATALOG.map_half_size);
      };
      syncZoomBtns();
      root.querySelector('[data-role="vectors"]')?.addEventListener('click', (e) => {
        showVec = !showVec;
        (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(showVec));
      });
      root.querySelector('[data-role="traces"]')?.addEventListener('click', (e) => {
        showTr = !showTr;
        (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(showTr));
      });
      root.querySelector('[data-role="snap"]')?.addEventListener('click', () => {
        chart.centerOnShip();
        syncZoomBtns();
      });
      root.querySelector('[data-role="galaxy"]')?.addEventListener('click', () => {
        chart.setGalaxyOverview(MOCK_CATALOG.map_half_size);
        syncZoomBtns();
      });
      zinBtn?.addEventListener('click', () => {
        chart.stepZoom(1, MOCK_CATALOG.map_half_size);
        syncZoomBtns();
      });
      zoutBtn?.addEventListener('click', () => {
        chart.stepZoom(-1, MOCK_CATALOG.map_half_size);
        syncZoomBtns();
      });

      let rafId = 0;
      const tick = () => {
        if (!canvas.isConnected) {
          ro.disconnect();
          cancelAnimationFrame(rafId);
          return;
        }
        chart.draw(view, selection, showVec, 1 / 60, {
          catalog: MOCK_CATALOG,
          showWeaponRanges: winMgr.isOpen('combat'),
          abilityTarget,
          showTraces: showTr,
          revealMap: args.readOnly,
        });
        rafId = requestAnimationFrame(tick);
      };
      tick();
    });

    return root;
  },
};

export default meta;
type Story = StoryObj<ConsoleStoryArgs>;

export const ResourcesWindowOpen: Story = {
  args: { initialWindow: 'resources', secondaryWindow: 'none', galaxyOverview: false, showVectors: false },
};

export const MultiWindowWorkspace: Story = {
  args: PANEL_WORKSPACE,
};

export const PanelsHidden: Story = {
  args: { ...PANEL_WORKSPACE, panelsHidden: true },
};

export const WaypointFlybys: Story = {
  args: { initialWindow: 'none', secondaryWindow: 'none', galaxyOverview: false, mapZoom: 0.18 },
};

export const WideMap: Story = {
  args: { initialWindow: 'none', galaxyOverview: true, mapZoom: 0.0228 },
};

export const WideMapGrid: Story = {
  args: { initialWindow: 'none', galaxyOverview: true, mapZoom: 0.0294 },
};

export const DustCloseup: Story = {
  args: { initialWindow: 'none', mapZoom: 1.2, showTraces: true },
};

export const CleanFullscreenChart: Story = {
  args: { initialWindow: 'none', secondaryWindow: 'none', galaxyOverview: true, showVectors: false },
};

export const TorpedoLauncher: Story = {
  args: { initialWindow: 'combat' },
};

export const TorpedoLauncherMobile: Story = {
  ...TorpedoLauncher,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

export const TorpedoAim: Story = {
  args: { initialWindow: 'none', aimTorpedo: true },
};

export const TorpedoAimMobile: Story = {
  ...TorpedoAim,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

export const AllAbilitiesReady: Story = {
  args: { initialWindow: 'none', allAbilities: true },
};

export const AllAbilitiesMobile: Story = {
  ...AllAbilitiesReady,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

export const CombatConsole: Story = {
  args: { initialWindow: 'combat', secondaryWindow: 'nav', galaxyOverview: false, showVectors: true },
};

/** Spectator/full-map POV: revealed chart, read-only windows with badges, inspector strip, viewing hints. */
export const SpectatorConsole: Story = {
  args: {
    initialWindow: 'ship',
    secondaryWindow: 'resources',
    galaxyOverview: true,
    showVectors: false,
    showTraces: true,
    lowFuel: false,
    readOnly: true,
  },
};
