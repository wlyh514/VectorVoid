import { gateActivationPercent } from './gateActivation.ts';
import { gameMenuHtml } from './ui/gameMenu.ts';
import { createLobbyPanel } from './ui/lobbyPanel.ts';
import { deployMine, mineStatus, updateMineButton } from './mine.ts';
import {
  DEFAULT_MATCH_CONFIG,
  DEFAULT_SESSION_SETTINGS,
  generateRandomSeed,
  loadStoredSessionSettings,
  sanitizeMatchConfig,
  saveStoredSessionSettings,
} from './configStorage.ts';
import {
  getLocale,
  onLocaleChange,
  setLocale,
  t,
  tDeathReason,
  type MessageKey,
} from './i18n/index.ts';
import { LobbyClient } from './kernel/lobbyClient.ts';
import { RemoteWsKernel } from './kernel/remoteKernel.ts';
import type { InspectTarget, KernelMode } from './kernel/types.ts';
import { WasmKernel } from './kernel/wasmKernel.ts';
import type {
  ChartSelection,
  Command,
  MatchConfig,
  PlayerView,
  StaticCatalog,
} from './protocol.ts';
import { createStarChart } from './render/chart.ts';
import { bindChartPointerGestures } from './render/chartGestures.ts';
import { createAlertTray, type AlertAction } from './ui/alerts.ts';
import { hydrateTablerIcons, setIconSlot } from './ui/icons.ts';
import { createInspectionControls } from './ui/inspectionControls.ts';
import {
  bindPanelActions,
  renderContextInspector,
  setPanelReadOnly,
  renderGuideResourcesHtml,
  renderMissionBriefing,
  type BlueprintFilter,
  type PanelUiState,
  type TechSubTab,
  type WindowId,
} from './ui/panels.ts';
import type { ProjectionHorizon, ResourceFocus } from './ui/resourceCharts.ts';
import {
  formatDurationYears,
  formatSignedPerYear,
  formatSpeedMultiplier,
  formatYearClock,
  ratePerYear,
} from './ui/timeFormat.ts';
import { createWindowManager, DESKTOP_HOTKEY_ORDER } from './ui/windowManager.ts';

const SIM_HZ = 60;
const SIM_DT = 1 / SIM_HZ;
const HUD_REFRESH_MS = 50;
const PANEL_REFRESH_MS = 180;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>('chart');
const chart = createStarChart(canvas);

const dockNav = $<HTMLElement>('dock-nav');
const windowLayer = $<HTMLElement>('window-layer');
const alertTrayEl = $<HTMLElement>('alert-tray');
const contextInspector = $<HTMLElement>('context-inspector');
const vectorLegend = $<HTMLElement>('vector-legend');
const endOverlay = $<HTMLElement>('end-overlay');
const guideModal = $<HTMLElement>('guide-modal');
const sessionModal = $<HTMLDialogElement>('session-modal');
const gameMenu = $('game-menu');
const gameLobby = $('game-lobby');
const gameConfig = $<HTMLFormElement>('game-config');
const speedButton = $<HTMLButtonElement>('speed-btn');
const objectivePill = $<HTMLButtonElement>('objective-pill');

let cfgMode: 'local' | 'create' = 'local';
const cfgRoomName = $<HTMLInputElement>('cfg-room-name');
const cfgName = $<HTMLInputElement>('cfg-name');
const cfgColor = $<HTMLInputElement>('cfg-color');
const cfgAi = $<HTMLInputElement>('cfg-ai');
const cfgSeed = $<HTMLInputElement>('cfg-seed');
const cfgMapSize = $<HTMLInputElement>('cfg-map-size');
const cfgMapSizeVal = $<HTMLElement>('cfg-map-size-val');
const cfgStarDensity = $<HTMLInputElement>('cfg-star-density');
const cfgStarDensityVal = $<HTMLElement>('cfg-star-density-val');
const cfgPlanetRarity = $<HTMLInputElement>('cfg-planet-rarity');
const cfgPlanetRarityVal = $<HTMLElement>('cfg-planet-rarity-val');
const cfgPulsars = $<HTMLInputElement>('cfg-pulsars');
const cfgGates = $<HTMLInputElement>('cfg-gates');
const cfgWallSpeed = $<HTMLInputElement>('cfg-wall-speed');
const cfgYps = $<HTMLInputElement>('cfg-yps');
const cfgYpsVal = $<HTMLElement>('cfg-yps-val');
const cfgResearchProgressMultiplier = $<HTMLInputElement>('cfg-research-progress-multiplier');
const cfgError = $<HTMLElement>('cfg-error');
const cfgCancel = $<HTMLButtonElement>('cfg-cancel');
const cfgLaunch = $<HTMLButtonElement>('cfg-launch');
const cfgSpectator = $<HTMLInputElement>('cfg-spectator');
const cfgRecording = $<HTMLInputElement>('cfg-recording');
const inspectButton = $<HTMLButtonElement>('inspect-btn');
const replayButton = $<HTMLButtonElement>('replay-btn');
const saveRecordingButton = $<HTMLButtonElement>('save-recording-btn');
const guideResourcesBody = $<HTMLElement>('guide-resources-body');
const pauseButton = $<HTMLButtonElement>('pause-btn');
const playAgainButton = $<HTMLButtonElement>('play-again-btn');
const mineButton = $<HTMLButtonElement>('mine-btn');
const zoomInButton = $<HTMLButtonElement>('zoom-in-btn');
const zoomOutButton = $<HTMLButtonElement>('zoom-out-btn');
const tracesButton = $<HTMLButtonElement>('traces-btn');

let kernel: WasmKernel | RemoteWsKernel | null = null;
let displayedTarget: InspectTarget | null = null;
let displayedShipId: number | null = null;
let finished = false;
let replay: { end: number; playing: boolean; speed: number; seeking: number | null } | null = null;
let catalog: StaticCatalog | null = null;
let latestView: PlayerView | null = null;
let lastHudView: PlayerView | null = null;
let unsubSnapshot: (() => void) | null = null;
let sessionState:
  | { kind: 'idle' | 'connecting' | 'disconnected' | 'remote-failed' }
  | { kind: 'local-failed'; message: string } = { kind: 'idle' };

type ClientScreen =
  | { readonly phase: 'menu' | 'leave' | 'config' | 'lobby' }
  | { readonly phase: 'help'; readonly fromLaunch: boolean }
  | { readonly phase: 'game' };

let clientScreen: ClientScreen = { phase: 'menu' };
let resourceFocus: ResourceFocus = 'all';
let resourceHorizon: ProjectionHorizon = 120;
let blueprintFilter: BlueprintFilter = 'all';
let techSubTab: TechSubTab = 'research';
let selection: ChartSelection = { kind: 'none' };
let briefingOpen = true;
let hoverSelection: ChartSelection = { kind: 'none' };
let showVectors = false;
let showTraces = false;
let activePanelPointer = false;
let refreshOnNextSnapshot = false;
let chartDirty = true;
let lastHudRenderAt = 0;
let lastPanelRenderAt = 0;
let lastPanelView: PlayerView | null = null;
const SIM_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
const WALL_GRACE_SEC = 20;

function sameSelection(a: ChartSelection, b: ChartSelection): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'none':
      return true;
    case 'star':
      return a.starId === (b as typeof a).starId;
    case 'planet':
      return a.planetId === (b as typeof a).planetId;
    case 'gate':
      return a.gateId === (b as typeof a).gateId;
    case 'contact':
      return a.shipId === (b as typeof a).shipId;
    case 'debris':
      return a.debrisId === (b as typeof a).debrisId;
  }
}

const initialStored = loadStoredSessionSettings();
let lastConfig: MatchConfig = initialStored.config;
let lastKernelMode: KernelMode = initialStored.mode;
let lastRemoteUrl = initialStored.remoteUrl;

const lobby = new LobbyClient(
  () => renderLobby(),
  ({ config, spectator, gameplayUrl }) => void startSession(config, spectator, gameplayUrl),
);
const lobbyPanel = createLobbyPanel({
  connect(address) {
    lastRemoteUrl = address || DEFAULT_SESSION_SETTINGS.remoteUrl;
    lobbyPanel.address.value = lastRemoteUrl;
    sessionState = { kind: 'idle' };
    lobby.connect(lastRemoteUrl);
  },
  create(player) {
    cfgRoomName.value = '';
    cfgRoomName.setCustomValidity('');
    openConfig('create', player);
  },
  join(id, player, spectator) {
    sessionState = { kind: 'idle' };
    lobby.join(id, { ...lastConfig, player_name: player }, spectator);
  },
  ready: (ready) => lobby.ready(ready),
  start: () => lobby.start(),
  leave: () => lobby.leave(),
  back: menuBack,
});
gameLobby.append(lobbyPanel.element);

function getUiState(): PanelUiState {
  return {
    resourceFocus,
    resourceHorizon,
    blueprintFilter,
    techSubTab,
    readOnly: displayedTarget !== null,
  };
}

function canControlMatch(): boolean {
  return kernel?.mode === 'wasm' || kernel?.isHost === true;
}

function togglePause(): void {
  if (replay && kernel?.mode === 'wasm') {
    if (latestView?.tick === replay.end) seekReplay(0);
    replay.playing = !replay.playing;
    simAccum = 0;
    forceRefreshPanels();
    return;
  }
  if (!finished && latestView && canControlMatch()) {
    sendCommand({ type: 'set_paused', paused: latestView.match_state.phase !== 'paused' });
  }
}

function sendCommand(cmd: Command): void {
  if (!kernel || !latestView) return;
  if (replay || finished || (kernel.inspectTarget !== null &&
      cmd.type !== 'set_paused' && cmd.type !== 'set_game_speed')) return;
  const prevNavMode = latestView.self_ship.nav_mode;
  kernel.sendCommand(cmd);
  if (cmd.type === 'set_manual_thrust') {
    if (kernel.mode === 'remote') {
      if (prevNavMode !== 'manual') refreshOnNextSnapshot = true;
    } else if (latestView.self_ship.nav_mode !== prevNavMode) {
      forceRefreshPanels();
    }
    return;
  }
  if (kernel.mode === 'remote') {
    refreshOnNextSnapshot = true;
    return;
  }
  forceRefreshPanels();
}

function seekReplay(tick: number): void {
  if (!replay || kernel?.mode !== 'wasm') return;
  simAccum = 0;
  replay.seeking = Math.max(0, Math.min(replay.end, Math.round(tick)));
  if (latestView) updateHud(latestView);
}

const inspectionControls = createInspectionControls(
  (target) => {
    if (!kernel) return;
    if (target === 'map') {
      // Keep the currently focused channel civ when returning to Full Galaxy if valid.
      kernel.inspect('map', latestView?.self_ship.id ?? 0);
    } else {
      kernel.inspect(target);
    }
  },
  seekReplay,
  togglePause,
);

const panelCallbacks = {
  send: sendCommand,
  clearSelection() {
    briefingOpen = false;
    selection = { kind: 'none' };
    contextInspector.hidden = true;
    chartDirty = true;
  },
  focusWorldPoint(x: number, y: number) {
    chart.focusWorldPoint(x, y);
    updateZoomButtons();
  },
  setResourceFocus(focus: ResourceFocus) {
    resourceFocus = focus;
    forceRefreshPanels();
  },
  setResourceHorizon(horizon: ProjectionHorizon) {
    resourceHorizon = horizon;
    forceRefreshPanels();
  },
  setBlueprintFilter(filter: BlueprintFilter) {
    blueprintFilter = filter;
    forceRefreshPanels();
  },
  setTechSubTab(tab: TechSubTab) {
    techSubTab = tab;
    forceRefreshPanels();
  },
};

function syncClientScreen(): void {
  guideModal.hidden = clientScreen.phase !== 'help';
  if (clientScreen.phase === 'game' || clientScreen.phase === 'help') {
    sessionModal.close();
    return;
  }
  heldKeys.clear();
  chartGestures.reset();
  const config = clientScreen.phase === 'config';
  const browsing = clientScreen.phase === 'lobby';
  gameConfig.hidden = !config;
  gameLobby.hidden = !browsing;
  gameMenu.hidden = config || browsing;
  sessionModal.setAttribute('aria-labelledby', config ? 'config-heading' : browsing ? 'lobby-heading' : 'menu-heading');
  if (browsing) renderLobby();
  else if (!config) {
    const state = clientScreen.phase === 'leave' ? 'leave' : !latestView ? 'title'
      : finished && !replay ? 'finished'
      : kernel?.mode === 'remote' && latestView.match_state.phase !== 'paused' ? 'online' : 'paused';
    gameMenu.innerHTML = gameMenuHtml(state);
  }
  if (!sessionModal.open) sessionModal.showModal();
  if (config) {
    gameConfig.scrollTop = 0;
    gameConfig.querySelector('.form-grid')!.scrollTop = 0;
    (cfgMode === 'create' ? cfgRoomName : cfgName).focus({ preventScroll: true });
  } else if (browsing) {
    lobbyPanel.heading.focus({ preventScroll: true });
  } else {
    gameMenu.querySelector('button')?.focus();
  }
}

function enterHelpFromLaunch(): void {
  clientScreen = { phase: 'help', fromLaunch: true };
  if (kernel?.mode === 'wasm' && latestView && latestView.match_state.phase !== 'paused') {
    kernel.sendCommand({ type: 'set_paused', paused: true });
    latestView = kernel.getLatestView();
  }
  syncClientScreen();
  forceRefreshPanels();
}

function dismissHelpModal(): void {
  if (clientScreen.phase !== 'help') return;
  const shouldResume = clientScreen.fromLaunch;
  clientScreen = { phase: 'game' };
  syncClientScreen();
  if (shouldResume && kernel?.mode === 'wasm' && latestView?.match_state.phase === 'paused') {
    sendCommand({ type: 'set_paused', paused: false });
  }
}

const alertTray = createAlertTray(alertTrayEl, (action: AlertAction) => {
  switch (action.kind) {
    case 'open-window':
      winMgr.open(action.windowId);
      break;
    case 'open-resources':
      resourceFocus = action.focus;
      winMgr.open('resources');
      break;
    case 'open-nav-center':
      chart.centerOnShip();
      updateZoomButtons();
      winMgr.open('nav');
      break;
    case 'focus-contact': {
      if (!latestView) break;
      const sorted = [...latestView.contacts].sort(
        (a, b) =>
          Math.hypot(a.pos.x - latestView!.self_ship.pos.x, a.pos.y - latestView!.self_ship.pos.y) -
          Math.hypot(b.pos.x - latestView!.self_ship.pos.x, b.pos.y - latestView!.self_ship.pos.y),
      );
      let contact = sorted.find((c) => c.id === action.shipId) ?? sorted[0];
      if (
        contact &&
        selection.kind === 'contact' &&
        selection.shipId === contact.id &&
        sorted.length > 1
      ) {
        const curIdx = sorted.findIndex((c) => c.id === contact!.id);
        contact = sorted[(curIdx + 1) % sorted.length] ?? contact;
      }
      if (!contact) {
        winMgr.open('combat');
        break;
      }
      briefingOpen = false;
      selection = { kind: 'contact', shipId: contact.id };
      chart.focusWorldPoint(contact.pos.x, contact.pos.y);
      updateZoomButtons();
      break;
    }
    case 'inspect-gate': {
      const gate = latestView?.gates.find((item) => item.id === action.gateId);
      if (!gate || !latestView) break;
      briefingOpen = false;
      selection = { kind: 'gate', gateId: action.gateId };
      const { x, y } = chart.worldToScreen(gate.pos.x, gate.pos.y);
      if (x < 0 || x > canvas.clientWidth || y < 0 || y > canvas.clientHeight) {
        chart.setGalaxyOverview(latestView.map_half_size);
        updateZoomButtons();
      }
      break;
    }
  }
  forceRefreshPanels();
});

const winMgr = createWindowManager({
  dockEl: dockNav,
  layerEl: windowLayer,
  getView: () => latestView,
  callbacks: panelCallbacks,
  onPointerActive: (active) => {
    activePanelPointer = active;
  },
  onLayoutChange: () => {
    forceRefreshPanels();
  },
});

function applyStaticTranslations(): void {
  document.title = t('app.title');
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset['i18n'] as MessageKey | undefined;
    if (key) el.textContent = t(key);
  });
  document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const key = el.dataset['i18nTitle'] as MessageKey | undefined;
    if (key) el.title = t(key);
  });
  guideResourcesBody.innerHTML = renderGuideResourcesHtml();
  $('locale-label').textContent = getLocale() === 'en' ? 'EN' : '中文';
  renderSessionState();
  winMgr.refreshLabels();
}

function currentGameSpeed(): number {
  const raw = replay?.speed ?? latestView?.years_per_second ?? lastConfig.years_per_second;
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function updateSpeedButton(): void {
  const speed = currentGameSpeed();
  const canControl = Boolean(latestView && canControlMatch() && (replay || !finished));
  const label = formatSpeedMultiplier(speed);
  speedButton.hidden = false;
  speedButton.disabled = !canControl;
  speedButton.textContent = `${label}×`;
  speedButton.classList.toggle('is-boosted', speed > 1.001);
  speedButton.classList.toggle('is-slow', speed < 0.999);
  speedButton.title = canControl ? t('status.sim_speed', { speed: label }) : t('kernel.host_only');
}

function cycleSimSpeed(step: 1 | -1): void {
  if (!latestView || !canControlMatch() || (!replay && finished)) return;
  const cur = currentGameSpeed();
  let next: number;
  if (step === 1) {
    next = SIM_SPEEDS.find((s) => s > cur + 1e-4) ?? SIM_SPEEDS[0];
  } else {
    const lower = [...SIM_SPEEDS].reverse().find((s) => s < cur - 1e-4);
    next = lower ?? SIM_SPEEDS[SIM_SPEEDS.length - 1]!;
  }
  if (replay) replay.speed = next;
  else sendCommand({ type: 'set_game_speed', speed: next });
  updateSpeedButton();
}

function updateZoomButtons(): void {
  chartDirty = true;
  const mapHalf = latestView?.map_half_size ?? catalog?.map_half_size ?? lastConfig.map_half_size;
  zoomInButton.disabled = !chart.canStepZoom(1, mapHalf);
  zoomOutButton.disabled = !chart.canStepZoom(-1, mapHalf);
}

function renderLobby(): void {
  if (clientScreen.phase !== 'lobby') return;
  const message = sessionState.kind === 'disconnected' ? t('kernel.disconnected')
    : sessionState.kind === 'remote-failed' ? t('kernel.remote_error') : '';
  lobbyPanel.render(lobby.state, sessionState.kind === 'connecting', message);
}

function renderSessionState(): void {
  updateSpeedButton();
  $('kernel-btn').title = `${t('menu.label')} (Esc)`;
  $('kernel-btn').setAttribute('aria-label', t('menu.label'));
  $('config-heading').textContent = t(cfgMode === 'create' ? 'lobby.create' : 'kernel.mode_local');
  $('cfg-ai-label').textContent = t(cfgMode === 'create' ? 'lobby.capacity' : 'kernel.ai_count');
  cfgLaunch.disabled = sessionState.kind === 'connecting';
  cfgRecording.disabled = cfgLaunch.disabled;
  cfgCancel.disabled = cfgLaunch.disabled;
  gameConfig.querySelector<HTMLElement>('.form-grid')!.inert = cfgLaunch.disabled;
  $('cfg-reset').inert = cfgLaunch.disabled;
  gameMenu.inert = cfgLaunch.disabled;
  cfgLaunch.textContent = t(sessionState.kind === 'connecting' ? 'kernel.connecting'
    : cfgMode === 'create' ? 'lobby.create' : 'kernel.launch');
  const message = sessionState.kind === 'local-failed' ? t('kernel.error', { msg: sessionState.message }) : '';
  cfgError.hidden = !message;
  cfgError.textContent = message;
  renderLobby();
  if (!latestView) {
    pauseButton.disabled = true;
    playAgainButton.disabled = true;
  }
}

function refreshInspector(view: PlayerView): void {
  if (!catalog) return;
  if (briefingOpen) renderMissionBriefing(contextInspector, view);
  else renderContextInspector(contextInspector, selection, view, catalog);
  setPanelReadOnly(contextInspector, displayedTarget !== null);
}

function forceRefreshPanels(): void {
  chartDirty = true;
  if (!latestView || !catalog) return;
  winMgr.renderOpenWindows(latestView, catalog, getUiState());
  winMgr.syncDockBadges(latestView);
  alertTray.update(latestView, catalog);
  refreshInspector(latestView);
  updateHud(latestView);
  const now = performance.now();
  lastPanelRenderAt = now;
  lastPanelView = latestView;
}

function updateHud(view: PlayerView): void {
  lastHudView = view;
  lastHudRenderAt = performance.now();
  const s = view.self_ship;
  if (catalog) updateMineButton(mineButton, s, catalog, displayedTarget !== null || finished || !!replay);

  const yps = currentGameSpeed();
  const clockLabel = formatYearClock(view.time);
  updateSpeedButton();

  // Match status & clock cluster
  const statusPill = $('match-status-pill');
  const phase = replay ? (replay.playing ? 'running' : 'paused') : view.match_state.phase;
  statusPill.dataset['phase'] = phase;
  const statusText = t(`status.${phase}`);
  statusPill.title = `${statusText} · ${clockLabel} (${t('time.scale_badge', { rate: formatSpeedMultiplier(yps) })})`;
  $('match-clock').textContent = clockLabel;

  const wallPill = $('wall-pill');
  const wallDist = Math.min(
    s.pos.x - view.walls.min_x,
    view.walls.max_x - s.pos.x,
    s.pos.y - view.walls.min_y,
    view.walls.max_y - s.pos.y,
  );
  const wallAlert = s.taking_wall_damage || (view.walls.active && wallDist < 420);
  if (view.walls.active) {
    $('wall-readout').textContent = `${Math.max(0, Math.round(wallDist))} km`;
    wallPill.title = `${t('status.wall_closing')} (${Math.max(0, Math.round(wallDist))} km)`;
  } else if (view.walls.shrink_speed > 0 && view.time < WALL_GRACE_SEC) {
    const remSec = Math.max(0, WALL_GRACE_SEC - view.time);
    const remDur = formatDurationYears(remSec);
    $('wall-readout').textContent = remDur;
    wallPill.title = t('status.wall_countdown', { dur: remDur });
  } else {
    $('wall-readout').textContent = '—';
    wallPill.title = t('status.wall_grace');
  }
  wallPill.classList.toggle('is-alert', wallAlert);
  setIconSlot($('wall-icon'), 'barrier-block', 13, wallAlert ? '#ef6c72' : '#f2b66d');

  const aliveCount = view.civs.filter((c) => c.alive && !c.extracted).length;
  $('civs-readout').textContent = `${aliveCount}/${view.civs.length}`;
  $('civs-pill').title = t('status.civs_alive', {
    alive: aliveCount,
    total: view.civs.length,
  });

  // Pause icon
  const isPaused = replay ? !replay.playing : view.match_state.phase === 'paused';
  setIconSlot(
    $('pause-icon-slot'),
    isPaused ? 'player-play' : 'player-pause',
    13,
    isPaused ? '#5ce0a0' : '#e6b85c',
  );
  const canControl = canControlMatch() && (!finished || replay !== null);
  const pauseLabel = canControl ? (isPaused ? t('action.resume') : t('action.pause')) : t('kernel.host_only');
  pauseButton.disabled = !canControl;
  pauseButton.title = canControl ? `${pauseLabel} (Space)` : pauseLabel;
  pauseButton.setAttribute('aria-label', pauseLabel);
  playAgainButton.disabled = !finished && !canControl;
  playAgainButton.title = playAgainButton.disabled ? t('kernel.host_only') : '';

  // Nearest star badge + live activity indicator
  let nearestStar = view.stars[0];
  let bestD = Infinity;
  for (const st of view.stars) {
    const d = Math.hypot(st.pos.x - s.pos.x, st.pos.y - s.pos.y);
    if (d < bestD) {
      bestD = d;
      nearestStar = st;
    }
  }
  if (nearestStar) {
    $('nearest-star-name').textContent = `${nearestStar.name} (${Math.round(bestD)} km)`;
    setIconSlot(
      $('nearest-star-icon'),
      nearestStar.is_pulsar ? 'sparkles' : 'sun',
      16,
      nearestStar.is_pulsar ? '#b38cf7' : '#f2b66d',
    );
  }
  const activityParts: string[] = [];
  if (s.nav_mode === 'orbiting') activityParts.push(t('nav.mode_orbiting'));
  else if (s.nav_mode === 'following') activityParts.push(t('nav.mode_following'));
  if (s.resources.fuel < 0.5 && s.rates.flows.fuel_out_facilities <= 0.001) {
    activityParts.push(t('status.fuel_standby'));
  } else if (s.rates.refueling_star !== null) {
    activityParts.push(s.rates.fuel_net > 0.02 ? `${t('telemetry.fuel')} +` : t('status.solar_trickle'));
  }
  if (s.rates.pulsar_bonus > 0.05) {
    activityParts.push(t('tech.pulsar_boost', { pct: Math.round(s.rates.pulsar_bonus * 100) }));
  }
  if (s.rates.extracting_planet !== null) {
    const p = view.planets.find((pl) => pl.id === s.rates.extracting_planet);
    if (p) activityParts.push(p.name);
  }
  if (s.rates.looting_debris !== null) activityParts.push(t('nav.stop_loot'));
  if (s.rates.docking_gate !== null) activityParts.push(t('mission.docking'));
  $('status-activity').textContent = activityParts.join(' · ');

  // Live Mission Objective tracker pill (eliminates "what is my win condition?" confusion)
  if (catalog) {
    const hasTechBit = (id: string) => {
      const idx = catalog!.techs.findIndex((item) => item.id === id);
      return idx >= 0 && (s.completed_tech_mask & (1 << idx)) !== 0;
    };
    const activeGate = view.gates.find((g) => g.status?.state === 'active');
    const activatingGate = view.gates.find(
      (g) => g.status?.state === 'activating' && g.status.by_ship === s.id,
    );
    const hasGateTech = hasTechBit('warp_gate_activation');

    if (activeGate) {
      $('objective-text').textContent = t('objective.extract_gate', { gate: activeGate.name });
      objectivePill.dataset['state'] = 'active-gate';
      objectivePill.title = t('objective.active_gate_spotted');
      setIconSlot($('objective-icon'), 'aperture', 14, '#5ce0a0');
    } else if (activatingGate && activatingGate.status?.state === 'activating') {
      const pct = gateActivationPercent(activatingGate.status, catalog);
      $('objective-text').textContent = t('objective.activating_gate', {
        gate: activatingGate.name,
        pct,
      });
      objectivePill.dataset['state'] = 'activating';
      objectivePill.title = t('objective.dock_gate');
      setIconSlot($('objective-icon'), 'aperture', 14, '#f7be7c');
    } else if (hasGateTech) {
      $('objective-text').textContent = t('objective.dock_gate');
      objectivePill.dataset['state'] = 'ready';
      objectivePill.title = t('objective.dock_gate');
      setIconSlot($('objective-icon'), 'aperture', 14, '#4fd1c5');
    } else {
      const chain = ['wideband_sensors', 'ion_injectors', 'ancient_cipher', 'warp_gate_activation'];
      const done = chain.filter(hasTechBit).length;
      $('objective-text').textContent = t('objective.research_gate', { done });
      objectivePill.dataset['state'] = 'tech';
      objectivePill.title = t('objective.research_gate_hint');
      setIconSlot($('objective-icon'), 'aperture', 14, '#e6b85c');
    }
  }

  // Coordinates & Speed
  const fx = `${s.pos.x >= 0 ? '+' : '-'}${String(Math.round(Math.abs(s.pos.x))).padStart(4, '0')}`;
  const fy = `${s.pos.y >= 0 ? '+' : '-'}${String(Math.round(Math.abs(s.pos.y))).padStart(4, '0')}`;
  $('coords').textContent = `${fx} / ${fy}`;

  const speed = Math.hypot(s.vel.x, s.vel.y);
  $('tel-speed').textContent = speed.toFixed(0);
  $('bar-power').style.width = `${Math.round(s.engine_power * 100)}%`;

  // Top Ribbon Hull + Resource Readouts
  $('tel-hull').textContent = String(Math.ceil(s.hp));
  $('tel-hull-max').textContent = `/${Math.round(s.max_hp)}`;
  const hullPct = Math.max(0, Math.min(100, (s.hp / Math.max(1, s.max_hp)) * 100));
  $('bar-hull').style.width = `${hullPct}%`;
  $('bar-hull').parentElement?.classList.toggle('is-low', hullPct < 35);
  setIconSlot($('hull-icon'), 'shield-half', 14, hullPct < 35 ? '#ef6c72' : '#5ce0a0');

  $('tel-fuel').textContent = s.resources.fuel.toFixed(0);
  $('tel-fuel-cap').textContent = `/${Math.round(s.caps.fuel)}`;
  $('bar-fuel').style.width = `${Math.min(100, (s.resources.fuel / Math.max(1, s.caps.fuel)) * 100)}%`;
  setRate($('rate-fuel'), s.rates.fuel_net);

  $('tel-bio').textContent = s.resources.biomass.toFixed(0);
  $('tel-bio-cap').textContent = `/${Math.round(s.caps.biomass)}`;
  $('bar-bio').style.width = `${Math.min(100, (s.resources.biomass / Math.max(1, s.caps.biomass)) * 100)}%`;
  setRate($('rate-bio'), s.rates.biomass_net);

  $('tel-min').textContent = s.resources.mineral.toFixed(0);
  $('tel-min-cap').textContent = `/${Math.round(s.caps.mineral)}`;
  $('bar-min').style.width = `${Math.min(100, (s.resources.mineral / Math.max(1, s.caps.mineral)) * 100)}%`;
  setRate($('rate-min'), s.rates.mineral_net);

  // Show total pop / pop cap to match bar fill & Economy panel, with active crew breakdown in tooltip
  $('tel-pop').textContent = s.population.toFixed(0);
  $('tel-pop-cap').textContent = `/${Math.round(s.max_population)}`;
  $('bar-pop').style.width = `${Math.min(100, (s.population / Math.max(1, s.max_population)) * 100)}%`;
  const popBtn = $('tel-pop').closest('button');
  if (popBtn) {
    popBtn.title = t('telemetry.pop_detail', {
      pop: Math.round(s.population),
      cap: Math.round(s.max_population),
      active: Math.round(s.rates.active_population),
      pct: Math.round(s.active_ratio * 100),
    });
  }

  $('tel-sci').textContent = `+${ratePerYear(s.rates.research_rate).toFixed(1)}${t('time.per_year')}`;

  // End-of-match overlay
  const ms = view.match_state;
  const target = kernel?.inspectTarget ?? null;
  if (target === null && !replay) {
    inspectionControls.hide();
  } else {
    inspectionControls.update(view, target, replay);
  }
  const eliminated = ms.phase === 'extracted' || ms.phase === 'defeated';
  inspectButton.hidden = finished || target !== null || !eliminated;
  const hasRecord = !replay && finished && kernel?.getRecording() != null;
  replayButton.hidden = saveRecordingButton.hidden = !hasRecord;
  if (replay || (target !== null && !finished)) {
    endOverlay.hidden = true;
  } else if (finished) {
    endOverlay.hidden = false;
    $('end-title').textContent = t('end.match_finished');
    $('end-detail').textContent = t('end.match_finished_detail');
  } else if (ms.phase === 'extracted') {
    endOverlay.hidden = false;
    const winner = view.civs.find((c) => c.id === ms.winner_id);
    if (ms.winner_id === s.id) {
      $('end-title').textContent = t('end.victory_title');
      $('end-detail').textContent = t('end.victory_detail', {
        name: s.name,
        time: clockLabel,
      });
    } else {
      $('end-title').textContent = t('end.other_win_title');
      $('end-detail').textContent = t('end.other_win_detail', {
        name: winner?.name ?? 'Rival',
      });
    }
  } else if (ms.phase === 'defeated') {
    endOverlay.hidden = false;
    $('end-title').textContent = t('end.defeat_title');
    $('end-detail').textContent = tDeathReason(ms.reason);
  } else {
    endOverlay.hidden = true;
  }
}

function setRate(el: HTMLElement, valuePerSec: number): void {
  const perYear = ratePerYear(valuePerSec);
  el.textContent = `${formatSignedPerYear(valuePerSec)}`;
  el.classList.toggle('pos', perYear > 0.05);
  el.classList.toggle('neg', perYear < -0.05);
}

function updateConfigReadouts(): void {
  cfgMapSizeVal.textContent = `${Math.round(Number(cfgMapSize.value) || DEFAULT_MATCH_CONFIG.map_half_size)} km`;
  const density = Number(cfgStarDensity.value) || DEFAULT_MATCH_CONFIG.star_density;
  cfgStarDensityVal.textContent = `${density.toFixed(1)}×`;
  const rarity = Number(cfgPlanetRarity.value) || DEFAULT_MATCH_CONFIG.planet_rarity;
  const rarityTag =
    rarity < 0.85
      ? t('kernel.rarity_abundant')
      : rarity > 1.25
        ? t('kernel.rarity_scarce')
        : t('kernel.rarity_normal');
  cfgPlanetRarityVal.textContent = `${rarity.toFixed(1)}× (${rarityTag})`;
  const yps = Number(cfgYps.value) || DEFAULT_MATCH_CONFIG.years_per_second;
  cfgYpsVal.textContent = t('time.scale_badge', { rate: yps.toFixed(1) });
}

function populateConfigForm(cfg: MatchConfig): void {
  const creating = cfgMode === 'create';
  $('cfg-room-title').hidden = !creating;
  $('cfg-spectator-row').hidden = creating;
  $('cfg-capacity-hint').hidden = !creating;
  cfgName.value = cfg.player_name;
  cfgColor.value = cfg.player_color;
  cfgAi.min = creating ? '2' : '1';
  cfgAi.max = creating ? '31' : '30';
  cfgAi.value = String(cfg.ai_count + Number(creating));
  cfgSeed.value = String(cfg.seed);
  cfgMapSize.value = String(cfg.map_half_size);
  cfgStarDensity.value = String(cfg.star_density);
  cfgPlanetRarity.value = String(cfg.planet_rarity);
  cfgPulsars.value = String(cfg.pulsar_count);
  cfgGates.value = String(cfg.gate_count);
  cfgWallSpeed.value = String(cfg.wall_close_speed);
  cfgYps.value = String(cfg.years_per_second);
  cfgResearchProgressMultiplier.value = String(cfg.research_progress_multiplier);
  updateConfigReadouts();
  renderSessionState();
}

function clearSession(): void {
  unsubSnapshot?.();
  unsubSnapshot = null;
  kernel?.disconnect();
  kernel = null;
  replay = null;
  finished = false;
  displayedTarget = null;
  displayedShipId = null;
  document.body.classList.remove('is-inspecting');
  inspectionControls.hide();
  catalog = null;
  latestView = null;
  lastHudView = null;
  lastPanelView = null;
  chartDirty = true;
  selection = { kind: 'none' };
  briefingOpen = true;
  alertTray.resetDismissed();
  chart.resetFog();
  activePanelPointer = false;
  refreshOnNextSnapshot = false;
  simAccum = 0;
  heldKeys.clear();
  chartGestures.reset();
  endOverlay.hidden = true;
}

function openConfig(mode: 'local' | 'create', player = lastConfig.player_name): void {
  sessionState = { kind: 'idle' };
  cfgMode = mode;
  // Always propose a fresh random seed instead of remembering previous seeds.
  populateConfigForm({ ...lastConfig, seed: generateRandomSeed(), player_name: player });
  clientScreen = { phase: 'config' };
  syncClientScreen();
}

function openLobby(failure?: 'disconnected' | 'remote-failed'): void {
  clientScreen = { phase: 'lobby' };
  sessionState = { kind: failure ?? 'idle' };
  lobbyPanel.address.value = lastRemoteUrl;
  lobbyPanel.player.value = lastConfig.player_name;
  lobbyPanel.player.setCustomValidity('');
  lobby.connect(lastRemoteUrl);
  syncClientScreen();
}

function publishView(view: PlayerView): void {
  chartDirty = true;
  const target = kernel?.inspectTarget ?? null;
  const revealMap = target === 'map';
  const perspectiveChanged = target !== displayedTarget;
  const mapFocusChanged = !perspectiveChanged && revealMap && displayedShipId !== view.self_ship.id;
  const previousPhase = latestView?.match_state.phase;
  const wasFinished = finished;
  latestView = view;
  finished = !view.civs.some((civ) => civ.alive && !civ.extracted);
  if (clientScreen.phase === 'menu' && (previousPhase !== view.match_state.phase || wasFinished !== finished)) {
    syncClientScreen();
  }
  if (replay && kernel?.mode === 'wasm') {
    replay.end = kernel.replayEndTick!;
    if (view.tick >= replay.end) replay.playing = false;
  }
  const initialAttach = displayedShipId === null;
  displayedShipId = view.self_ship.id;
  if (perspectiveChanged) {
    displayedTarget = target;
    document.body.classList.toggle('is-inspecting', target !== null);
    selection = hoverSelection = { kind: 'none' };
    briefingOpen = target === null;
    contextInspector.hidden = !briefingOpen;
    heldKeys.clear();
    chartGestures.reset();
    const history = kernel?.getHistory() ?? null;
    if (history) chart.hydrateHistory(view, history, revealMap);
    else chart.resetFog();
    if (revealMap) chart.setGalaxyOverview(view.map_half_size);
    else chart.centerOnShip();
    updateZoomButtons();
    refreshOnNextSnapshot = true;
  } else if (mapFocusChanged) {
    // Switching channel focus in Full Galaxy stays on the galaxy view and refreshes panels.
    const history = kernel?.mode === 'remote' ? kernel.getHistory() : null;
    if (history) chart.hydrateHistory(view, history, true);
    else chart.syncTrace(view, true);
    refreshOnNextSnapshot = true;
  } else if (kernel?.mode === 'remote') {
    const history = kernel.getHistory();
    if (history) chart.hydrateHistory(view, history, revealMap);
    else chart.syncTrace(view, revealMap);
  } else if (initialAttach) {
    const history = kernel?.getHistory() ?? null;
    if (history) chart.hydrateHistory(view, history, revealMap);
    else chart.syncTrace(view, revealMap);
  } else if (!replay || replay.seeking === null) {
    chart.syncTrace(view, revealMap);
  }
  if (refreshOnNextSnapshot && !activePanelPointer) {
    refreshOnNextSnapshot = false;
    forceRefreshPanels();
  }
}

function attachSession(next: WasmKernel | RemoteWsKernel, nextCatalog: StaticCatalog): void {
  kernel = next;
  catalog = nextCatalog;
  sessionState = { kind: 'idle' };
  unsubSnapshot = next.onSnapshot(publishView);
  chart.centerOnShip();
  const view = next.getLatestView();
  if (view) publishView(view);
  updateZoomButtons();
  renderSessionState();
}

async function startSession(config: MatchConfig, spectator: boolean, gameplayUrl?: string): Promise<void> {
  if (sessionState.kind === 'connecting') return;
  clearSession();
  lastKernelMode = gameplayUrl ? 'remote' : 'wasm';
  lastConfig = config;
  sessionState = { kind: 'connecting' };
  renderSessionState();

  const nextKernel = gameplayUrl ? new RemoteWsKernel(gameplayUrl, spectator)
    : new WasmKernel(undefined, spectator);
  let res;
  try {
    res = nextKernel.mode === 'wasm' ? await nextKernel.connect(config)
      : await nextKernel.connect(config, () => {
        clearSession();
        openLobby('disconnected');
      });
  } catch (err) {
    if (gameplayUrl) openLobby('remote-failed');
    else {
      sessionState = { kind: 'local-failed', message: err instanceof Error ? err.message : String(err) };
      renderSessionState();
    }
    return;
  }

  attachSession(nextKernel, res.catalog);
  saveStoredSessionSettings({ mode: lastKernelMode, remoteUrl: lastRemoteUrl, config });
  enterHelpFromLaunch();
}

async function openRecording(source: File | Uint8Array): Promise<void> {
  if (sessionState.kind === 'connecting') return;
  sessionState = { kind: 'connecting' };
  renderSessionState();
  const next = new WasmKernel();
  try {
    const bytes = source instanceof File ? new Uint8Array(await source.arrayBuffer()) : source;
    const result = await next.connectReplay(bytes);
    clearSession();
    replay = { end: next.replayEndTick!, playing: false, speed: 1, seeking: null };
    clientScreen = { phase: 'game' };
    syncClientScreen();
    attachSession(next, result.catalog);
  } catch {
    next.disconnect();
    sessionState = { kind: 'local-failed', message: t('replay.invalid_file') };
    renderSessionState();
    if (latestView && kernel?.mode === 'remote') {
      $('end-detail').textContent = t('replay.invalid_file');
    } else if (latestView) {
      openConfig('local');
      sessionState = { kind: 'local-failed', message: t('replay.invalid_file') };
      renderSessionState();
    } else {
      $('recording-error').hidden = false;
      $('recording-error').textContent = t('replay.invalid_file');
    }
  }
}

cfgRecording.addEventListener('change', () => {
  const file = cfgRecording.files?.[0];
  cfgRecording.value = '';
  if (file) void openRecording(file);
});
inspectButton.addEventListener('click', () => kernel?.inspect('map'));
replayButton.addEventListener('click', () => {
  const bytes = kernel?.getRecording();
  if (bytes) void openRecording(bytes);
});
saveRecordingButton.addEventListener('click', () => {
  const bytes = kernel?.getRecording();
  if (!bytes) return;
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  link.href = url;
  link.download = `vector-void-${latestView?.tick}.vvrec`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// Wire context inspector interactions
bindPanelActions(contextInspector, () => latestView, panelCallbacks);
contextInspector.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-inspect-planet]');
  if (!button || !latestView) return;
  briefingOpen = false;
  selection = { kind: 'planet', planetId: Number(button.dataset['inspectPlanet']) };
  chartDirty = true;
  refreshInspector(latestView);
});

const clearPanelPointerDown = () => {
  activePanelPointer = false;
};
contextInspector.addEventListener('pointerdown', () => {
  activePanelPointer = true;
});
window.addEventListener('pointerup', clearPanelPointerDown);
window.addEventListener('pointercancel', clearPanelPointerDown);
window.addEventListener('blur', () => {
  activePanelPointer = false;
  heldKeys.clear();
  chartGestures.reset();
});

// Top ribbon clickable resource chips -> open Resources window focused on that resource
document.querySelectorAll<HTMLButtonElement>('[data-res-open]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const focus = btn.dataset['resOpen'] as ResourceFocus | undefined;
    if (!focus) return;
    if (winMgr.isOpen('resources') && resourceFocus === focus) {
      winMgr.close('resources');
      return;
    }
    resourceFocus = focus;
    winMgr.open('resources');
  });
});

document.querySelectorAll<HTMLButtonElement>('[data-win-open]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset['winOpen'] as WindowId | undefined;
    if (id) winMgr.open(id, { toggle: true });
  });
});

// Masthead controls
$('locale-btn').addEventListener('click', () => {
  setLocale(getLocale() === 'en' ? 'zh-CN' : 'en');
});
onLocaleChange(() => {
  applyStaticTranslations();
  if (clientScreen.phase === 'menu') syncClientScreen();
  forceRefreshPanels();
});

pauseButton.addEventListener('click', togglePause);
speedButton.addEventListener('click', () => cycleSimSpeed(1));
$('guide-btn').addEventListener('click', () => {
  if (clientScreen.phase === 'help') {
    dismissHelpModal();
  } else if (clientScreen.phase === 'game') {
    clientScreen = { phase: 'help', fromLaunch: false };
    syncClientScreen();
  }
});
$('guide-close-x').addEventListener('click', dismissHelpModal);
$('guide-dismiss-btn').addEventListener('click', dismissHelpModal);
guideModal.addEventListener('click', (e) => {
  if (e.target === guideModal) dismissHelpModal();
});
objectivePill.addEventListener('click', () => {
  if (!latestView || !catalog) return;
  const state = objectivePill.dataset['state'];
  if (state === 'active-gate') {
    const activeGate = latestView.gates.find((g) => g.status?.state === 'active');
    if (activeGate) {
      chart.focusWorldPoint(activeGate.pos.x, activeGate.pos.y);
      updateZoomButtons();
      selection = { kind: 'gate', gateId: activeGate.id };
      briefingOpen = false;
      refreshInspector(latestView);
    }
  } else if (state === 'ready' || state === 'activating') {
    chart.setGalaxyOverview(latestView.map_half_size);
    updateZoomButtons();
  } else {
    techSubTab = 'research';
    winMgr.open('tech');
    forceRefreshPanels();
  }
});
function showMenu(): void {
  clientScreen = { phase: 'menu' };
  sessionState = { kind: 'idle' };
  renderSessionState();
  syncClientScreen();
}

function menuBack(): void {
  if (sessionState.kind === 'connecting') return;
  if (clientScreen.phase === 'lobby') {
    if (lobby.state.room) lobby.leave();
    else {
      lobby.disconnect();
      showMenu();
    }
  } else if (clientScreen.phase === 'config' && cfgMode === 'create') {
    clientScreen = { phase: 'lobby' };
    syncClientScreen();
  } else if (clientScreen.phase === 'config' || clientScreen.phase === 'leave') showMenu();
  else if (latestView) {
    clientScreen = { phase: 'game' };
    syncClientScreen();
  }
}

$('kernel-btn').addEventListener('click', showMenu);
sessionModal.addEventListener('cancel', (event) => {
  event.preventDefault();
  menuBack();
});
gameMenu.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const action = event.target.closest('button')?.dataset['menu'];
  switch (action) {
    case 'wasm': openConfig('local'); break;
    case 'remote': openLobby(); break;
    case 'recording': cfgRecording.click(); break;
    case 'language': $('locale-btn').click(); break;
    case 'return':
    case 'back': menuBack(); break;
    case 'leave':
      clientScreen = { phase: 'leave' };
      syncClientScreen();
      break;
    case 'quit':
      clearSession();
      cfgSpectator.checked = false;
      showMenu();
      break;
  }
});

for (const input of [cfgMapSize, cfgStarDensity, cfgPlanetRarity, cfgYps]) {
  input.addEventListener('input', updateConfigReadouts);
}

$('cfg-reset').addEventListener('click', () => {
  populateConfigForm({
    ...DEFAULT_MATCH_CONFIG,
    seed: generateRandomSeed(),
    player_name: cfgName.value.trim() || DEFAULT_MATCH_CONFIG.player_name,
    player_color: cfgColor.value || DEFAULT_MATCH_CONFIG.player_color,
  });
});

cfgCancel.addEventListener('click', menuBack);
cfgRoomName.addEventListener('input', () => cfgRoomName.setCustomValidity(''));

gameConfig.addEventListener('submit', (event) => {
  event.preventDefault();
  const creating = cfgMode === 'create';
  const name = cfgRoomName.value.trim();
  if (creating) {
    cfgRoomName.setCustomValidity(name ? '' : t('lobby.enter_room_name'));
    if (!gameConfig.reportValidity()) return;
  }
  const cfg = sanitizeMatchConfig({
    seed: Number(cfgSeed.value),
    player_name: cfgName.value,
    player_color: cfgColor.value,
    ai_count: Number(cfgAi.value) - Number(creating),
    map_half_size: Number(cfgMapSize.value),
    star_density: Number(cfgStarDensity.value),
    planet_rarity: Number(cfgPlanetRarity.value),
    pulsar_count: Number(cfgPulsars.value),
    gate_count: Number(cfgGates.value),
    wall_close_speed: Number(cfgWallSpeed.value),
    years_per_second: Number(cfgYps.value),
    research_progress_multiplier: cfgResearchProgressMultiplier.valueAsNumber,
  });
  if (creating) {
    clientScreen = { phase: 'lobby' };
    lobbyPanel.player.value = cfg.player_name;
    lobby.create(name, cfg);
    syncClientScreen();
  } else {
    void startSession(cfg, cfgSpectator.checked);
  }
});

playAgainButton.addEventListener('click', () => {
  if (finished) {
    if (lastKernelMode === 'remote') {
      clearSession();
      openLobby();
    } else openConfig('local');
    return;
  }
  if (!kernel || !latestView || !canControlMatch()) return;
  const nextCfg: MatchConfig = {
    ...lastConfig,
    seed: generateRandomSeed(),
  };
  lastConfig = nextCfg;
  saveStoredSessionSettings({ mode: lastKernelMode, remoteUrl: lastRemoteUrl, config: nextCfg });
  kernel.resetMatch(nextCfg);
  selection = { kind: 'none' };
  briefingOpen = true;
  chart.resetFog();
  chart.centerOnShip();
  updateZoomButtons();
  forceRefreshPanels();
});

// Chart toolbar controls
$('vectors-btn').addEventListener('click', () => {
  showVectors = !showVectors;
  $('vectors-btn').setAttribute('aria-pressed', String(showVectors));
  vectorLegend.hidden = !showVectors;
  chartDirty = true;
});
tracesButton.addEventListener('click', () => {
  showTraces = !showTraces;
  tracesButton.setAttribute('aria-pressed', String(showTraces));
  chartDirty = true;
});
$('snap-btn').addEventListener('click', () => {
  chart.centerOnShip();
  updateZoomButtons();
});
$('galaxy-btn').addEventListener('click', () => {
  chart.setGalaxyOverview(latestView?.map_half_size ?? catalog?.map_half_size ?? 5600);
  updateZoomButtons();
});
zoomInButton.addEventListener('click', () => {
  chart.stepZoom(1, latestView?.map_half_size ?? catalog?.map_half_size ?? 5600);
  updateZoomButtons();
});
zoomOutButton.addEventListener('click', () => {
  chart.stepZoom(-1, latestView?.map_half_size ?? catalog?.map_half_size ?? 5600);
  updateZoomButtons();
});
$('cut-btn').addEventListener('click', () => sendCommand({ type: 'cut_thrust' }));
mineButton.addEventListener('click', () => {
  if (latestView && catalog && mineStatus(latestView.self_ship, catalog) === 'ready') {
    sendCommand(deployMine(latestView.self_ship));
  }
});

// Canvas pointer interaction: pinch -> smooth zoom, drag ship -> manual thrust, drag map -> pan, tap -> select, Shift+Click -> waypoint
const chartGestures = bindChartPointerGestures(canvas, {
  hasView: () => latestView !== null,
  isNearOwnShip: (x, y) => Boolean(latestView && kernel?.inspectTarget === null && chart.isNearOwnShip(x, y, latestView)),
  isFollowingShip: () => chart.isFollowingShip(),
  onHover: (x, y) => {
    if (!latestView) return;
    const nextHover = chart.hitTest(x, y, latestView);
    if (!sameSelection(hoverSelection, nextHover)) {
      hoverSelection = nextHover;
      chartDirty = true;
    }
    canvas.style.cursor =
      hoverSelection.kind !== 'none' || chart.isNearOwnShip(x, y, latestView)
        ? 'pointer'
        : 'grab';
  },
  onHoverLeave: () => {
    if (hoverSelection.kind !== 'none') {
      hoverSelection = { kind: 'none' };
      chartDirty = true;
    }
  },
  onWaypointClick: (x, y) => {
    const worldPt = chart.screenToWorld(x, y);
    sendCommand({
      type: 'push_route_stop',
      stop: { kind: 'waypoint', x: worldPt.x, y: worldPt.y },
    });
  },
  onSelectTap: (x, y) => {
    if (!latestView) return;
    briefingOpen = false;
    const hit = chart.hitTest(x, y, latestView);
    if (kernel?.inspectTarget === 'map' && hit.kind === 'contact') {
      selection = { kind: 'none' };
      contextInspector.hidden = true;
      chartDirty = true;
      kernel.inspect('map', hit.shipId);
      forceRefreshPanels();
      return;
    }
    selection = hit;
    chartDirty = true;
    refreshInspector(latestView);
  },
  onThrustDrag: (x, y) => {
    if (!latestView) return;
    const thr = chart.computeThrustFromDrag(x, y, latestView);
    sendCommand({ type: 'set_manual_thrust', x: thr.x, y: thr.y });
  },
  onPanBy: (dx, dy) => {
    chart.panBy(dx, dy);
    chartDirty = true;
  },
  onPinchZoom: (factor, anchorX, anchorY) => {
    chart.zoomBy(factor, anchorX, anchorY);
    updateZoomButtons();
  },
});

// Right-click on star chart: immediate RTS order on object or fly directly to point in space
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!latestView) return;
  const hit = chart.hitTest(e.clientX, e.clientY, latestView);
  briefingOpen = false;
  selection = hit;
  chartDirty = true;
  refreshInspector(latestView);
  if (kernel?.inspectTarget !== null) return;
  if (hit.kind === 'star') {
    const st = latestView.stars.find((item) => item.id === hit.starId);
    if (st) {
      sendCommand({
        type: 'set_route',
        stops: [{ kind: 'orbit_star', star_id: st.id, radius: Math.round(st.radius + 115), direction: 1 }],
      });
    }
  } else if (hit.kind === 'planet') {
    const p = latestView.planets.find((item) => item.id === hit.planetId);
    if (p) {
      sendCommand({
        type: 'set_route',
        stops: [{ kind: 'orbit_planet', planet_id: p.id, radius: Math.round(Math.max(46, p.radius * 2.1 + 26)), direction: 1 }],
      });
    }
  } else if (hit.kind === 'gate') {
    sendCommand({ type: 'set_route', stops: [{ kind: 'dock_gate', gate_id: hit.gateId }] });
  } else if (hit.kind === 'contact') {
    sendCommand({ type: 'set_target_ship', target_id: hit.shipId });
    sendCommand({
      type: 'set_route',
      stops: [{ kind: 'follow_ship', target_id: hit.shipId, stand_off: 360 }],
    });
  } else if (hit.kind === 'debris') {
    sendCommand({ type: 'set_route', stops: [{ kind: 'loot_debris', debris_id: hit.debrisId }] });
  } else {
    const worldPt = chart.screenToWorld(e.clientX, e.clientY);
    sendCommand({
      type: 'set_route',
      stops: [{ kind: 'waypoint', x: worldPt.x, y: worldPt.y }],
    });
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const sensitivity = e.ctrlKey ? 0.008 : 0.0014;
    const factor = Math.exp(-e.deltaY * sensitivity);
    chart.zoomBy(factor, e.clientX, e.clientY);
    updateZoomButtons();
  },
  { passive: false },
);

// Keyboard flight, camera, and dock window shortcuts (1-6, Esc)
const heldKeys = new Set<string>();
function updateKeyboardThrust(): void {
  if (kernel?.inspectTarget !== null) return;
  let tx = 0;
  let ty = 0;
  if (heldKeys.has('ArrowLeft') || heldKeys.has('KeyA')) tx -= 1;
  if (heldKeys.has('ArrowRight') || heldKeys.has('KeyD')) tx += 1;
  if (heldKeys.has('ArrowUp') || heldKeys.has('KeyW')) ty -= 1;
  if (heldKeys.has('ArrowDown') || heldKeys.has('KeyS')) ty += 1;
  if (tx !== 0 || ty !== 0) {
    const len = Math.hypot(tx, ty);
    sendCommand({ type: 'set_manual_thrust', x: tx / len, y: ty / len });
  }
}

window.addEventListener('keydown', (e) => {
  if (sessionModal.open) return;
  if (
    document.activeElement instanceof HTMLInputElement ||
    document.activeElement instanceof HTMLSelectElement
  ) {
    return;
  }
  if (e.key === 'Escape') {
    if (clientScreen.phase === 'help') {
      dismissHelpModal();
    } else if (!e.repeat && !winMgr.closeTopmost()) {
      e.preventDefault();
      showMenu();
    }
    return;
  }
  if (e.code === 'KeyH' && !e.repeat && !e.ctrlKey && !e.metaKey) {
    if (clientScreen.phase === 'help') {
      dismissHelpModal();
    } else {
      clientScreen = { phase: 'help', fromLaunch: false };
      syncClientScreen();
    }
    return;
  }
  if (clientScreen.phase !== 'game') return;
  if (e.key === ']') {
    cycleSimSpeed(1);
    return;
  }
  if (e.key === '[') {
    cycleSimSpeed(-1);
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key >= '1' && e.key <= '5') {
    const idx = Number(e.key) - 1;
    const winId = DESKTOP_HOTKEY_ORDER[idx];
    if (winId) winMgr.open(winId, { toggle: true });
    return;
  }
  if (e.code === 'Space') {
    if (e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    togglePause();
    return;
  }
  if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
    mineButton.click();
    return;
  }
  if (e.code === 'KeyX') {
    sendCommand({ type: 'cut_thrust' });
    return;
  }
  if (e.code === 'KeyC') {
    chart.centerOnShip();
    updateZoomButtons();
    return;
  }
  if (e.code === 'KeyG') {
    chart.setGalaxyOverview(latestView?.map_half_size ?? catalog?.map_half_size ?? 5600);
    updateZoomButtons();
    return;
  }
  if (e.code === 'KeyV') {
    $('vectors-btn').click();
    return;
  }
  if (e.code === 'KeyT') {
    tracesButton.click();
    return;
  }
  if (e.key === '+' || e.key === '=') {
    chart.stepZoom(1, latestView?.map_half_size ?? catalog?.map_half_size ?? 5600);
    updateZoomButtons();
    return;
  }
  if (e.key === '-') {
    chart.stepZoom(-1, latestView?.map_half_size ?? catalog?.map_half_size ?? 5600);
    updateZoomButtons();
    return;
  }
  if (
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(
      e.code,
    )
  ) {
    e.preventDefault();
    if (!heldKeys.has(e.code)) {
      heldKeys.add(e.code);
      updateKeyboardThrust();
    }
  }
});

window.addEventListener('keyup', (e) => {
  heldKeys.delete(e.code);
});

const resizeObserver = new ResizeObserver(() => {
  chart.resize();
  updateZoomButtons();
});
resizeObserver.observe(canvas);

// Main animation loop (tick clock paced directly by game speed + smooth 60fps Canvas rendering)
let lastFrameMs = performance.now();
let simAccum = 0;

function frame(now: number): void {
  const dt = Math.min(0.08, Math.max(0.001, (now - lastFrameMs) / 1000));
  lastFrameMs = now;
  if (sessionModal.open && kernel?.mode !== 'remote') {
    requestAnimationFrame(frame);
    return;
  }
  const activeSpeed = currentGameSpeed();
  const isPaused = replay ? !replay.playing : finished || latestView?.match_state.phase === 'paused';

  if (kernel && kernel.mode === 'wasm') {
    if (replay && replay.seeking !== null) {
      // A long first seek must not monopolize the UI. Repurpose the same cursor
      // on the next frame if the user moves the slider again.
      const target = replay.seeking;
      kernel.seekToward(target, 360);
      if (latestView) {
        const history = kernel.getHistory();
        if (history) chart.hydrateHistory(latestView, history, kernel.inspectTarget === 'map');
      }
      if (latestView?.tick === target || (finished && latestView && latestView.tick < target)) {
        replay.seeking = null;
        if (latestView) updateHud(latestView);
      }
    } else if (isPaused) {
      simAccum = 0;
    } else {
      // Game speed directly sets the simulation tick rate (60Hz * speed);
      // slower speeds execute fewer ticks/sec and reduce computational load.
      simAccum += dt * activeSpeed;
      const maxTicks = Math.max(1, Math.ceil(5 * activeSpeed));
      const ticks = Math.min(maxTicks, Math.floor(simAccum / SIM_DT));
      if (ticks > 0) {
        simAccum -= ticks * SIM_DT;
        kernel.step(ticks);
      }
    }
  }

  if (latestView && catalog) {
    const shouldDraw = !isPaused || chartDirty;
    if (shouldDraw) {
      const chartView = kernel?.mode === 'remote' ? kernel.sampleChartView(now) ?? latestView : latestView;
      const visualDt = isPaused ? 0 : dt * activeSpeed;
      chart.draw(chartView, selection, showVectors, visualDt, {
        catalog,
        hover: hoverSelection,
        showWeaponRanges: winMgr.isOpen('combat'),
        showTraces,
        revealMap: kernel?.inspectTarget === 'map',
      });
      chartDirty = false;
    }
    if (
      latestView !== lastHudView &&
      (isPaused ||
        latestView.match_state.phase !== lastHudView?.match_state.phase ||
        now - lastHudRenderAt >= HUD_REFRESH_MS)
    ) {
      updateHud(latestView);
    }
    if (
      now - lastPanelRenderAt >= PANEL_REFRESH_MS &&
      (!isPaused || latestView !== lastPanelView)
    ) {
      alertTray.update(latestView, catalog);
      if (!activePanelPointer) {
        winMgr.renderOpenWindows(latestView, catalog, getUiState());
        winMgr.syncDockBadges(latestView);
        if (briefingOpen || selection.kind !== 'none') refreshInspector(latestView);
      }
      lastPanelRenderAt = now;
      lastPanelView = latestView;
    }
  }

  requestAnimationFrame(frame);
}

hydrateTablerIcons(document);
applyStaticTranslations();
if (import.meta.env.DEV) {
  void import('./dev/agentation.ts').then(({ mountAgentation }) => mountAgentation());
}
showMenu();
requestAnimationFrame(frame);
