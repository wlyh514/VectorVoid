import {
  buildMineCommand,
  computeActiveAbilities,
  type AbilityTargetMode,
  type ActiveAbilityKind,
  type ActiveAbilityState,
} from './abilities.ts';
import {
  DEFAULT_MATCH_CONFIG,
  DEFAULT_SESSION_SETTINGS,
  generateRandomSeed,
  loadStoredSessionSettings,
  sanitizeMatchConfig,
  saveStoredSessionSettings,
} from './configStorage.ts';
import { gateActivationPercent } from './gateActivation.ts';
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
  RouteStop,
  StaticCatalog,
  Vec2,
} from './protocol.ts';
import { createStarChart, type AbilityTargetingOverlay } from './render/chart.ts';
import { bindChartPointerGestures } from './render/chartGestures.ts';
import { createAlertTray, type AlertAction } from './ui/alerts.ts';
import { patchHtml } from './ui/domPatch.ts';
import { gameMenuHtml, type MenuState } from './ui/gameMenu.ts';
import { hydrateTablerIcons, setIconSlot, ti, type TablerIconName } from './ui/icons.ts';
import { createInspectionControls } from './ui/inspectionControls.ts';
import { createLobbyPanel } from './ui/lobbyPanel.ts';
import {
  bindPanelActions,
  gateResearchPath,
  renderContextInspector,
  renderGuideResourcesHtml,
  renderMissionBriefing,
  setPanelReadOnly,
  type BlueprintFilter,
  type PanelUiState,
  type WindowId,
} from './ui/panels.ts';
import type { ProjectionHorizon, ResourceFocus } from './ui/resourceCharts.ts';
import { renderResourceAmount, renderResourceTextHtml } from './ui/resourceIcons.ts';
import { createSpecialProjectPopup } from './ui/specialProjectPopup.ts';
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
const panelsButton = $<HTMLButtonElement>('panels-btn');
const alertTrayEl = $<HTMLElement>('alert-tray');
const contextInspector = $<HTMLElement>('context-inspector');
const abilityBar = $<HTMLElement>('ability-bar');
const abilityTargetBanner = $<HTMLElement>('ability-target-banner');
const vectorLegend = $<HTMLElement>('vector-legend');
const endOverlay = $<HTMLElement>('end-overlay');
const spRewardPopupEl = $<HTMLElement>('sp-reward-popup');
const guideModal = $<HTMLElement>('guide-modal');
const sessionModal = $<HTMLDialogElement>('session-modal');
const frontTitle = $('front-title');
const gameMenu = $('game-menu');
const gameLobby = $('game-lobby');
const gameConfig = $<HTMLFormElement>('game-config');
const speedButton = $<HTMLButtonElement>('speed-btn');
const objectivePill = $<HTMLButtonElement>('objective-pill');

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
const cfgResearchMultVal = $<HTMLElement>('cfg-research-mult-val');
const cfgError = $<HTMLElement>('cfg-error');
const cfgCancel = $<HTMLButtonElement>('cfg-cancel');
const cfgLaunch = $<HTMLButtonElement>('cfg-launch');
const cfgSpectator = $<HTMLInputElement>('cfg-spectator');
const cfgRecording = $<HTMLInputElement>('cfg-recording');
const inspectButton = $<HTMLButtonElement>('inspect-btn');
const returnRoomButton = $<HTMLButtonElement>('return-room-btn');
const replayButton = $<HTMLButtonElement>('replay-btn');
const saveRecordingButton = $<HTMLButtonElement>('save-recording-btn');
const guideResourcesBody = $<HTMLElement>('guide-resources-body');
const pauseButton = $<HTMLButtonElement>('pause-btn');
const playAgainButton = $<HTMLButtonElement>('play-again-btn');
const zoomInButton = $<HTMLButtonElement>('zoom-in-btn');
const zoomOutButton = $<HTMLButtonElement>('zoom-out-btn');
const tracesButton = $<HTMLButtonElement>('traces-btn');

let kernel: WasmKernel | RemoteWsKernel | null = null;
let displayedTarget: InspectTarget | null = null;
let displayedShipId: number | null = null;
let finished = false;
let inRoomMatch = false;
let intentionalReturnToRoom = false;
let replay: { end: number; playing: boolean; speed: number; seeking: number | null } | null = null;
let catalog: StaticCatalog | null = null;
let latestView: PlayerView | null = null;
let lastHudView: PlayerView | null = null;
let unsubSnapshot: (() => void) | null = null;
let sessionState:
  | { kind: 'idle' | 'connecting' | 'disconnected' | 'remote-failed' }
  | { kind: 'local-failed'; message: string } = { kind: 'idle' };

type ClientScreen =
  | { readonly phase: 'title' | 'config' | 'lobby' | 'menu' | 'leave' }
  | { readonly phase: 'help'; readonly fromLaunch: boolean }
  | { readonly phase: 'game' };

let clientScreen: ClientScreen = { phase: 'title' };
let resourceFocus: ResourceFocus = 'all';
let resourceHorizon: ProjectionHorizon = 120;
let blueprintFilter: BlueprintFilter = 'all';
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

let abilityTargetMode: AbilityTargetMode = 'none';
let abilityCursorWorld: Vec2 | null = null;

const SIM_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
const FAST_CYCLE_SPEEDS = [0.5, 1, 2, 4] as const;
const WALL_GRACE_SEC = 20;

const ABILITY_META: Record<
  ActiveAbilityKind,
  { readonly icon: TablerIconName; readonly accent: string; readonly labelKey: MessageKey }
> = {
  teleport: { icon: 'sparkles', accent: '#c084fc', labelKey: 'ability.teleport' },
  blackhole: { icon: 'atom-2', accent: '#f472b6', labelKey: 'ability.blackhole' },
  mine: { icon: 'bomb', accent: '#f28c6d', labelKey: 'ability.mine' },
};

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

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
    case 'wormhole':
      return a.wormholeId === (b as typeof a).wormholeId;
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
lobby.setPlayerColor(lastConfig.player_color);

const lobbyPanel = createLobbyPanel({
  connect(address) {
    lastRemoteUrl = address || DEFAULT_SESSION_SETTINGS.remoteUrl;
    lobbyPanel.address.value = lastRemoteUrl;
    sessionState = { kind: 'idle' };
    lobby.connect(lastRemoteUrl);
  },
  create(roomName, player) {
    sessionState = { kind: 'idle' };
    lastConfig = { ...lastConfig, player_name: player };
    lobby.setPlayerColor(lastConfig.player_color);
    lobby.create(roomName, player, {
      ...lastConfig,
      player_name: player,
      seed: generateRandomSeed(),
    });
  },
  join(id, player, spectator) {
    sessionState = { kind: 'idle' };
    lastConfig = { ...lastConfig, player_name: player };
    lobby.setPlayerColor(lastConfig.player_color);
    lobby.join(id, player, spectator);
  },
  updateConfig(config) {
    lastConfig = {
      ...config,
      player_name: lastConfig.player_name,
      player_color: lastConfig.player_color,
    };
    lobby.updateConfig(config);
  },
  setRole: (spectator) => lobby.setRole(spectator),
  ready: (ready) => lobby.ready(ready),
  start: () => lobby.start(),
  spectateMatch: () => lobby.spectateMatch(),
  leave: () => lobby.leave(),
  back: menuBack,
  onColorChange(color) {
    lastConfig = { ...lastConfig, player_color: color };
    lobby.setPlayerColor(color);
  },
});
gameLobby.append(lobbyPanel.element);

function getUiState(): PanelUiState {
  return {
    resourceFocus,
    resourceHorizon,
    blueprintFilter,
    readOnly: displayedTarget !== null,
  };
}

function canControlMatch(): boolean {
  return kernel?.mode === 'wasm' || kernel?.isHost === true;
}

function setAbilityTargetMode(mode: AbilityTargetMode): void {
  if (abilityTargetMode === mode) return;
  abilityTargetMode = mode;
  if (mode === 'none') {
    abilityCursorWorld = null;
    abilityTargetBanner.hidden = true;
    canvas.style.cursor = 'grab';
  } else {
    abilityTargetBanner.textContent = t(
      mode === 'teleport' ? 'ability.targeting_teleport' : 'ability.targeting_blackhole',
    );
    abilityTargetBanner.hidden = false;
    canvas.style.cursor = 'crosshair';
  }
  chartDirty = true;
  if (latestView && catalog) renderAbilityBar(latestView, catalog);
}

function currentAbilityOverlay(view: PlayerView, cat: StaticCatalog): AbilityTargetingOverlay | null {
  if (abilityTargetMode === 'none') return null;
  if (displayedTarget !== null || finished || replay) return null;
  const abilities = computeActiveAbilities(view.self_ship, cat);
  const active = abilities.find((a) => a.kind === abilityTargetMode);
  if (!active || active.status !== 'ready') return null;
  return {
    mode: abilityTargetMode,
    range: active.range,
    cursorWorld: abilityCursorWorld,
  };
}

function renderAbilityBar(view: PlayerView, cat: StaticCatalog): void {
  const readOnly = displayedTarget !== null || finished || Boolean(replay);
  if (readOnly) {
    abilityBar.hidden = true;
    abilityTargetBanner.hidden = true;
    return;
  }
  const abilities = computeActiveAbilities(view.self_ship, cat).filter(
    (a) => a.status !== 'missing',
  );
  if (abilities.length === 0) {
    abilityBar.hidden = true;
    if (abilityTargetMode !== 'none') setAbilityTargetMode('none');
    return;
  }
  if (abilityTargetMode !== 'none') {
    const active = abilities.find((a) => a.kind === abilityTargetMode);
    if (!active || active.status !== 'ready') {
      setAbilityTargetMode('none');
    }
  }
  abilityBar.hidden = false;
  const html = abilities
    .map((ab: ActiveAbilityState) => {
      const meta = ABILITY_META[ab.kind];
      const targeting = abilityTargetMode === ab.kind;
      const ready = ab.status === 'ready';
      const cdPct =
        ab.status === 'cooldown'
          ? Math.max(
              0,
              Math.min(100, Math.round((1 - ab.cooldownRemaining / Math.max(0.1, ab.cooldownTotal)) * 100)),
            )
          : ready
            ? 100
            : 0;
      const statusHtml =
        ab.status === 'ready'
          ? `<span class="is-ready">${esc(t('ability.ready'))}</span>`
          : ab.status === 'cooldown'
            ? `<span>${esc(formatDurationYears(ab.cooldownRemaining))}</span>`
            : ab.status === 'no_fuel'
              ? `<span class="is-warn">${renderResourceTextHtml(t('ability.no_fuel', { amount: Math.round(ab.fuelCost) }), 11)}</span>`
              : `<span>${esc(t('ship.slot_off'))}</span>`;
      const rangePart = ab.range > 0 ? `<span>${Math.round(ab.range)}km</span>` : '';
      const costPart = ab.fuelCost > 0 ? renderResourceAmount('fuel', String(Math.round(ab.fuelCost)), 11) : '';

      return `<button
        type="button"
        class="ability-btn ${targeting ? 'is-targeting' : ''}"
        style="--ab-accent:${meta.accent}"
        data-key="ab-${ab.kind}"
        data-ability="${ab.kind}"
        ${ready ? '' : 'disabled'}
        aria-pressed="${targeting ? 'true' : 'false'}"
        title="${esc(t(meta.labelKey))} (${ab.hotkey})"
      >
        <span class="ability-btn-icon">${ti(meta.icon, { size: 17, color: ready ? meta.accent : '#68809b' })}</span>
        <span class="ability-btn-head">
          <span class="ability-btn-name">${esc(t(meta.labelKey))}</span>
          <kbd>${ab.hotkey}</kbd>
        </span>
        <span class="ability-btn-meta">${statusHtml}${costPart}${rangePart}</span>
        <span class="ability-btn-cd"><span style="width:${cdPct}%"></span></span>
      </button>`;
    })
    .join('');
  patchHtml(abilityBar, html);
}

function triggerAbility(kind: ActiveAbilityKind): void {
  if (!latestView || !catalog || displayedTarget !== null || finished || replay) return;
  const ab = computeActiveAbilities(latestView.self_ship, catalog).find((a) => a.kind === kind);
  if (!ab || ab.status !== 'ready') return;
  if (kind === 'mine') {
    setAbilityTargetMode('none');
    sendCommand(buildMineCommand(latestView.self_ship));
    return;
  }
  setAbilityTargetMode(abilityTargetMode === kind ? 'none' : kind);
}

function executeTargetedAbility(worldPt: Vec2): void {
  if (!latestView || !catalog || abilityTargetMode === 'none') return;
  const ab = computeActiveAbilities(latestView.self_ship, catalog).find(
    (a) => a.kind === abilityTargetMode,
  );
  if (!ab || ab.status !== 'ready') {
    setAbilityTargetMode('none');
    return;
  }
  const shipPos = latestView.self_ship.pos;
  const dx = worldPt.x - shipPos.x;
  const dy = worldPt.y - shipPos.y;
  const dist = Math.hypot(dx, dy);
  const clamped = dist > ab.range && dist > 1e-6 ? ab.range / dist : 1;
  const tx = shipPos.x + dx * clamped;
  const ty = shipPos.y + dy * clamped;
  if (abilityTargetMode === 'teleport') {
    sendCommand({ type: 'teleport', x: tx, y: ty });
  } else {
    sendCommand({ type: 'spawn_blackhole', x: tx, y: ty });
  }
  setAbilityTargetMode('none');
}

function positionContextInspector(view: PlayerView): void {
  if (
    contextInspector.hidden ||
    briefingOpen ||
    selection.kind === 'none' ||
    window.innerWidth <= 720
  ) {
    if (contextInspector.classList.contains('is-anchored')) {
      contextInspector.classList.remove('is-anchored');
      contextInspector.style.left = '';
      contextInspector.style.top = '';
      contextInspector.style.removeProperty('--caret-x');
    }
    return;
  }
  const anchor = chart.getSelectionScreenAnchor(selection, view);
  if (!anchor) {
    contextInspector.classList.remove('is-anchored');
    contextInspector.style.left = '';
    contextInspector.style.top = '';
    contextInspector.style.removeProperty('--caret-x');
    return;
  }
  contextInspector.classList.add('is-anchored');
  const vpW = canvas.clientWidth;
  const vpH = canvas.clientHeight;
  const boxW = contextInspector.offsetWidth || 320;
  const boxH = contextInspector.offsetHeight || 150;
  const minLeft = 64;
  const maxLeft = Math.max(minLeft, vpW - boxW - 14);
  const left = Math.max(minLeft, Math.min(maxLeft, anchor.x - boxW / 2));
  const bottomMargin = abilityBar.hidden ? 56 : 118;
  const maxTop = Math.max(14, vpH - boxH - bottomMargin);
  const top = Math.max(14, Math.min(maxTop, anchor.y + anchor.radius + 16));
  const caretX = Math.max(20, Math.min(boxW - 20, anchor.x - left));
  contextInspector.style.left = `${Math.round(left)}px`;
  contextInspector.style.top = `${Math.round(top)}px`;
  contextInspector.style.setProperty('--caret-x', `${Math.round(caretX)}px`);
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
  if (
    replay ||
    finished ||
    (kernel.inspectTarget !== null && cmd.type !== 'set_paused' && cmd.type !== 'set_game_speed')
  ) {
    return;
  }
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

function returnToMultiplayerRoom(): void {
  intentionalReturnToRoom = true;
  clearSession();
  inRoomMatch = false;
  lobby.returnToRoom();
  sessionState = { kind: 'idle' };
  clientScreen = { phase: 'lobby' };
  syncClientScreen();
  intentionalReturnToRoom = false;
}

const inspectionControls = createInspectionControls(
  (target) => {
    if (!kernel) return;
    if (target === 'map') {
      kernel.inspect('map', latestView?.self_ship.id ?? 0);
    } else {
      kernel.inspect(target);
    }
  },
  seekReplay,
  togglePause,
  undefined,
  returnToMultiplayerRoom,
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
  selectWormhole(wormholeId: number) {
    selection = { kind: 'wormhole', wormholeId };
    chartDirty = true;
    if (latestView) refreshInspector(latestView);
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
};

function resolveInGameMenuState(): MenuState {
  if (clientScreen.phase === 'leave') return 'leave';
  if (finished && !replay) return 'finished';
  if (inRoomMatch) {
    const alivePilot =
      displayedTarget === null &&
      latestView !== null &&
      latestView.self_ship.alive &&
      !latestView.self_ship.extracted;
    return alivePilot ? 'room-pilot' : 'room-spectator';
  }
  if (kernel?.mode === 'remote' && latestView?.match_state.phase !== 'paused') return 'online';
  return 'paused';
}

function syncClientScreen(): void {
  const isFront =
    clientScreen.phase === 'title' ||
    clientScreen.phase === 'config' ||
    clientScreen.phase === 'lobby';
  const wasFront = document.body.dataset['screen'] === 'front';
  document.body.dataset['screen'] = isFront ? 'front' : 'game';

  guideModal.hidden = clientScreen.phase !== 'help';

  if (isFront) {
    if (sessionModal.open) sessionModal.close();
    heldKeys.clear();
    chartGestures.reset();
    setAbilityTargetMode('none');
    frontTitle.hidden = clientScreen.phase !== 'title';
    gameConfig.hidden = clientScreen.phase !== 'config';
    gameLobby.hidden = clientScreen.phase !== 'lobby';
    if (clientScreen.phase === 'title') {
      frontTitle.innerHTML = gameMenuHtml('title');
      frontTitle.querySelector('button')?.focus({ preventScroll: true });
    } else if (clientScreen.phase === 'lobby') {
      renderLobby();
      lobbyPanel.heading.focus({ preventScroll: true });
    } else {
      cfgName.focus({ preventScroll: true });
    }
    return;
  }

  if (wasFront) {
    chart.resize();
    if (latestView) {
      if (kernel?.inspectTarget === 'map') chart.setGalaxyOverview(latestView.map_half_size);
      else chart.centerOnShip();
      updateZoomButtons();
    }
  }

  if (clientScreen.phase === 'game' || clientScreen.phase === 'help') {
    if (sessionModal.open) sessionModal.close();
    return;
  }

  // In-game pause/leave overlay modal
  heldKeys.clear();
  chartGestures.reset();
  sessionModal.setAttribute('aria-labelledby', 'menu-heading');
  gameMenu.innerHTML = gameMenuHtml(resolveInGameMenuState());
  if (!sessionModal.open) sessionModal.showModal();
  gameMenu.querySelector('button')?.focus();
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
    case 'open-special-project-reward': {
      if (catalog) spPopup.show(action.event, catalog);
      break;
    }
  }
  forceRefreshPanels();
});

const spPopup = createSpecialProjectPopup(spRewardPopupEl, {
  onOpenWindow(id) {
    setPanelsHidden(false);
    winMgr.open(id);
    forceRefreshPanels();
  },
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
    setPanelsHidden(false);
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
  updateConfigReadouts();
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
  if (speedButton.hidden) speedButton.hidden = false;
  if (speedButton.disabled === canControl) speedButton.disabled = !canControl;
  setText(speedButton, `${label}×`);
  speedButton.classList.toggle('is-boosted', speed > 1.001);
  speedButton.classList.toggle('is-slow', speed < 0.999);
  const title = canControl ? t('status.sim_speed', { speed: label }) : t('kernel.host_only');
  if (speedButton.title !== title) speedButton.title = title;
}

function cycleSimSpeed(step: 1 | -1, quickCycle = false): void {
  if (!latestView || !canControlMatch() || (!replay && finished)) return;
  const cur = currentGameSpeed();
  const table = quickCycle ? FAST_CYCLE_SPEEDS : SIM_SPEEDS;
  let next: number;
  if (step === 1) {
    next = table.find((s) => s > cur + 1e-4) ?? table[0];
  } else {
    const lower = [...table].reverse().find((s) => s < cur - 1e-4);
    next = lower ?? table[table.length - 1]!;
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
  const message =
    sessionState.kind === 'disconnected'
      ? t('kernel.disconnected')
      : sessionState.kind === 'remote-failed'
        ? t('kernel.remote_error')
        : '';
  lobbyPanel.render(lobby.state, sessionState.kind === 'connecting', message);
}

function renderSessionState(): void {
  updateSpeedButton();
  $('kernel-btn').title = `${t('menu.label')} (Esc)`;
  $('kernel-btn').setAttribute('aria-label', t('menu.label'));
  cfgLaunch.disabled = sessionState.kind === 'connecting';
  cfgRecording.disabled = cfgLaunch.disabled;
  cfgCancel.disabled = cfgLaunch.disabled;
  gameConfig.querySelector<HTMLElement>('.form-grid')!.inert = cfgLaunch.disabled;
  $('cfg-reset').inert = cfgLaunch.disabled;
  gameMenu.inert = cfgLaunch.disabled;
  cfgLaunch.textContent = t(
    sessionState.kind === 'connecting' ? 'kernel.connecting' : 'kernel.launch',
  );
  const message =
    sessionState.kind === 'local-failed' ? t('kernel.error', { msg: sessionState.message }) : '';
  cfgError.hidden = !message;
  cfgError.textContent = message;
  renderLobby();
  if (!latestView) {
    pauseButton.disabled = true;
    playAgainButton.disabled = true;
  }
}

function refreshInspector(view: PlayerView): void {
  if (!catalog || windowLayer.hidden) return;
  if (briefingOpen) renderMissionBriefing(contextInspector, view);
  else renderContextInspector(contextInspector, selection, view, catalog);
  setPanelReadOnly(contextInspector, displayedTarget !== null);
  positionContextInspector(view);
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

function setText(el: HTMLElement, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

function updateHud(view: PlayerView): void {
  lastHudView = view;
  lastHudRenderAt = performance.now();
  const s = view.self_ship;
  if (catalog) renderAbilityBar(view, catalog);

  const yps = currentGameSpeed();
  const clockLabel = formatYearClock(view.time);
  updateSpeedButton();

  // Match status & clock cluster
  const statusPill = $('match-status-pill');
  const phase = replay ? (replay.playing ? 'running' : 'paused') : view.match_state.phase;
  if (statusPill.dataset['phase'] !== phase) statusPill.dataset['phase'] = phase;
  const statusText = t(`status.${phase}`);
  statusPill.title = `${statusText} · ${clockLabel} (${t('time.scale_badge', { rate: formatSpeedMultiplier(yps) })})`;
  setText($('match-clock'), clockLabel);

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
    setText($('wall-readout'), remDur);
    wallPill.title = t('status.wall_countdown', { dur: remDur });
  } else {
    setText($('wall-readout'), '—');
    wallPill.title = t('status.wall_grace');
  }
  wallPill.classList.toggle('is-alert', wallAlert);
  setIconSlot($('wall-icon'), 'barrier-block', 13, wallAlert ? '#ef6c72' : '#f2b66d');

  const aliveCount = view.civs.filter((c) => c.alive && !c.extracted).length;
  setText($('civs-readout'), `${aliveCount}/${view.civs.length}`);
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
  if (pauseButton.disabled === canControl) pauseButton.disabled = !canControl;
  if (pauseButton.ariaLabel !== pauseLabel) {
    pauseButton.title = canControl ? `${pauseLabel} (Space)` : pauseLabel;
    pauseButton.ariaLabel = pauseLabel;
  }
  playAgainButton.disabled = !finished && !canControl;
  playAgainButton.title = playAgainButton.disabled ? t('kernel.host_only') : '';

  // Nearest star badge + live activity indicator
  let nearestStar = view.stars[0];
  let bestD = Infinity;
  for (const st of view.stars) {
    const dx = st.pos.x - s.pos.x;
    const dy = st.pos.y - s.pos.y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      nearestStar = st;
    }
  }
  if (nearestStar) {
    setText($('nearest-star-name'), `${nearestStar.name} (${Math.round(Math.sqrt(bestD))} km)`);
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
  setText($('status-activity'), activityParts.join(' · '));

  // Live Mission Objective tracker pill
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
      const chain = gateResearchPath(catalog);
      let done = 0;
      for (const id of chain) if (hasTechBit(id)) done++;
      setText($('objective-text'), t('objective.research_gate', { done, total: chain.length }));
      objectivePill.dataset['state'] = 'tech';
      objectivePill.title = t('objective.research_gate_hint');
      setIconSlot($('objective-icon'), 'aperture', 14, '#e6b85c');
    }
  }

  // Coordinates & Speed
  const fx = `${s.pos.x >= 0 ? '+' : '-'}${String(Math.round(Math.abs(s.pos.x))).padStart(4, '0')}`;
  const fy = `${s.pos.y >= 0 ? '+' : '-'}${String(Math.round(Math.abs(s.pos.y))).padStart(4, '0')}`;
  setText($('coords'), `${fx} / ${fy}`);

  const speed = Math.hypot(s.vel.x, s.vel.y);
  setText($('tel-speed'), speed.toFixed(0));
  $('bar-power').style.width = `${Math.round(s.engine_power * 100)}%`;

  // Top Ribbon Hull + Resource Readouts
  setText($('tel-hull'), String(Math.ceil(s.hp)));
  setText($('tel-hull-max'), `/${Math.round(s.max_hp)}`);
  const hullPct = Math.max(0, Math.min(100, (s.hp / Math.max(1, s.max_hp)) * 100));
  $('bar-hull').style.width = `${hullPct}%`;
  $('bar-hull').parentElement?.classList.toggle('is-low', hullPct < 35);
  setIconSlot($('hull-icon'), 'shield-half', 14, hullPct < 35 ? '#ef6c72' : '#5ce0a0');

  setText($('tel-fuel'), s.resources.fuel.toFixed(0));
  setText($('tel-fuel-cap'), `/${Math.round(s.caps.fuel)}`);
  $('bar-fuel').style.width = `${Math.min(100, (s.resources.fuel / Math.max(1, s.caps.fuel)) * 100)}%`;
  setRate($('rate-fuel'), s.rates.fuel_net);

  setText($('tel-bio'), s.resources.biomass.toFixed(0));
  setText($('tel-bio-cap'), `/${Math.round(s.caps.biomass)}`);
  $('bar-bio').style.width = `${Math.min(100, (s.resources.biomass / Math.max(1, s.caps.biomass)) * 100)}%`;
  setRate($('rate-bio'), s.rates.biomass_net);

  setText($('tel-min'), s.resources.mineral.toFixed(0));
  setText($('tel-min-cap'), `/${Math.round(s.caps.mineral)}`);
  $('bar-min').style.width = `${Math.min(100, (s.resources.mineral / Math.max(1, s.caps.mineral)) * 100)}%`;
  setRate($('rate-min'), s.rates.mineral_net);

  setText($('tel-pop'), s.population.toFixed(0));
  setText($('tel-pop-cap'), `/${Math.round(s.max_population)}`);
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

  setText($('tel-sci'), `+${ratePerYear(s.rates.research_rate).toFixed(1)}${t('time.per_year')}`);

  // End-of-match overlay & inspector strip
  const ms = view.match_state;
  const target = kernel?.inspectTarget ?? null;
  if (target === null && !replay) {
    inspectionControls.hide();
  } else {
    inspectionControls.update(view, target, replay, inRoomMatch && !replay);
  }
  const eliminated = ms.phase === 'extracted' || ms.phase === 'defeated';
  inspectButton.hidden = finished || target !== null || !eliminated;
  returnRoomButton.hidden = !inRoomMatch || Boolean(replay);
  playAgainButton.hidden = inRoomMatch && !replay;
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
  setText(el, formatSignedPerYear(valuePerSec));
  el.classList.toggle('pos', perYear > 0.05);
  el.classList.toggle('neg', perYear < -0.05);
}

function updateConfigReadouts(): void {
  cfgMapSizeVal.textContent = `${Math.round(Number(cfgMapSize.value) || DEFAULT_MATCH_CONFIG.map_half_size)} km`;
  const density = Number(cfgStarDensity.value) || DEFAULT_MATCH_CONFIG.star_density;
  cfgStarDensityVal.textContent = `${density.toFixed(2).replace(/0$/, '')}×`;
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
  const researchMult =
    Number(cfgResearchProgressMultiplier.value) || DEFAULT_MATCH_CONFIG.research_progress_multiplier;
  cfgResearchMultVal.textContent = `${researchMult.toFixed(1)}×`;
}

function populateConfigForm(cfg: MatchConfig): void {
  cfgName.value = cfg.player_name;
  cfgColor.value = cfg.player_color;
  cfgAi.value = String(cfg.ai_count);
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
  setPanelsHidden(false);
  unsubSnapshot?.();
  unsubSnapshot = null;
  kernel?.disconnect();
  kernel = null;
  replay = null;
  finished = false;
  displayedTarget = null;
  displayedShipId = null;
  setAbilityTargetMode('none');
  document.body.classList.remove('is-inspecting');
  inspectionControls.hide();
  abilityBar.hidden = true;
  catalog = null;
  latestView = null;
  lastHudView = null;
  lastPanelView = null;
  chartDirty = true;
  selection = { kind: 'none' };
  briefingOpen = true;
  alertTray.resetDismissed();
  spPopup.reset();
  chart.resetFog();
  activePanelPointer = false;
  refreshOnNextSnapshot = false;
  simAccum = 0;
  heldKeys.clear();
  chartGestures.reset();
  endOverlay.hidden = true;
}

function showTitle(): void {
  clientScreen = { phase: 'title' };
  sessionState = { kind: 'idle' };
  renderSessionState();
  syncClientScreen();
}

function openConfig(player = lastConfig.player_name): void {
  sessionState = { kind: 'idle' };
  populateConfigForm({ ...lastConfig, seed: generateRandomSeed(), player_name: player });
  clientScreen = { phase: 'config' };
  syncClientScreen();
}

function openLobby(failure?: 'disconnected' | 'remote-failed'): void {
  clientScreen = { phase: 'lobby' };
  sessionState = { kind: failure ?? 'idle' };
  lobbyPanel.address.value = lastRemoteUrl;
  lobbyPanel.player.value = lastConfig.player_name;
  lobbyPanel.setColor(lastConfig.player_color);
  lobbyPanel.player.setCustomValidity('');
  if (lobby.state.connection === 'offline') {
    lobby.connect(lastRemoteUrl);
  }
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
  if (
    clientScreen.phase === 'menu' &&
    (previousPhase !== view.match_state.phase || wasFinished !== finished)
  ) {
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
    spPopup.dismissAll();
    if (target !== null) setAbilityTargetMode('none');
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
  if (catalog) {
    const canPopup = target === null && !replay && !finished && view.self_ship.alive && !view.self_ship.extracted;
    spPopup.syncView(view, catalog, canPopup);
    if (!canPopup && (finished || !view.self_ship.alive || view.self_ship.extracted)) {
      spPopup.dismissAll();
    }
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

async function startSession(
  config: MatchConfig,
  spectator: boolean,
  gameplayUrl?: string,
): Promise<void> {
  if (sessionState.kind === 'connecting') return;
  clearSession();
  lastKernelMode = gameplayUrl ? 'remote' : 'wasm';
  inRoomMatch = Boolean(gameplayUrl && lobby.state.room);
  lastConfig = config;
  sessionState = { kind: 'connecting' };
  renderSessionState();

  const nextKernel = gameplayUrl
    ? new RemoteWsKernel(gameplayUrl, spectator)
    : new WasmKernel(undefined, spectator);
  let res;
  try {
    res =
      nextKernel.mode === 'wasm'
        ? await nextKernel.connect(config)
        : await nextKernel.connect(config, () => {
            if (intentionalReturnToRoom) return;
            const backToActiveRoom = inRoomMatch && lobby.state.room !== null;
            clearSession();
            inRoomMatch = false;
            if (backToActiveRoom) {
              sessionState = { kind: 'idle' };
              clientScreen = { phase: 'lobby' };
              syncClientScreen();
            } else {
              openLobby('disconnected');
            }
          });
  } catch (err) {
    inRoomMatch = false;
    if (gameplayUrl) {
      openLobby('remote-failed');
    } else {
      sessionState = {
        kind: 'local-failed',
        message: err instanceof Error ? err.message : String(err),
      };
      renderSessionState();
    }
    return;
  }

  attachSession(nextKernel, res.catalog);
  saveStoredSessionSettings({ mode: lastKernelMode, remoteUrl: lastRemoteUrl, config });
  if (inRoomMatch) {
    clientScreen = { phase: 'game' };
    syncClientScreen();
    forceRefreshPanels();
  } else {
    enterHelpFromLaunch();
  }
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
    inRoomMatch = false;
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
      openConfig();
      sessionState = { kind: 'local-failed', message: t('replay.invalid_file') };
      renderSessionState();
    } else {
      const errEl = document.getElementById('recording-error');
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = t('replay.invalid_file');
      }
    }
  }
}

cfgRecording.addEventListener('change', () => {
  const file = cfgRecording.files?.[0];
  cfgRecording.value = '';
  if (file) void openRecording(file);
});
inspectButton.addEventListener('click', () => kernel?.inspect('map'));
returnRoomButton.addEventListener('click', returnToMultiplayerRoom);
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

abilityBar.addEventListener('click', (event) => {
  const btn = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-ability]');
  if (!btn || btn.disabled) return;
  const kind = btn.dataset['ability'] as ActiveAbilityKind | undefined;
  if (kind) triggerAbility(kind);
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
    if (!windowLayer.hidden && winMgr.isOpen('resources') && resourceFocus === focus) {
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
  spPopup.refreshLocale();
  if (clientScreen.phase === 'title' || clientScreen.phase === 'menu' || clientScreen.phase === 'leave') {
    syncClientScreen();
  }
  forceRefreshPanels();
});

pauseButton.addEventListener('click', togglePause);
speedButton.addEventListener('click', () => cycleSimSpeed(1, true));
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
function setPanelsHidden(hidden: boolean): void {
  windowLayer.hidden = hidden;
  panelsButton.setAttribute('aria-pressed', String(hidden));
  chartDirty = true;
}

panelsButton.addEventListener('click', () => {
  setPanelsHidden(!windowLayer.hidden);
  if (!windowLayer.hidden) forceRefreshPanels();
});

objectivePill.addEventListener('click', () => {
  if (!latestView || !catalog) return;
  const state = objectivePill.dataset['state'];
  if (state === 'active-gate') {
    const activeGate = latestView.gates.find((g) => g.status?.state === 'active');
    if (activeGate) {
      chart.focusWorldPoint(activeGate.pos.x, activeGate.pos.y);
      updateZoomButtons();
      setPanelsHidden(false);
      selection = { kind: 'gate', gateId: activeGate.id };
      briefingOpen = false;
      refreshInspector(latestView);
    }
  } else if (state === 'ready' || state === 'activating') {
    chart.setGalaxyOverview(latestView.map_half_size);
    updateZoomButtons();
  } else {
    winMgr.open('tech');
    forceRefreshPanels();
  }
});

function showInGameMenu(): void {
  if (!latestView) {
    showTitle();
    return;
  }
  clientScreen = { phase: 'menu' };
  sessionState = { kind: 'idle' };
  renderSessionState();
  syncClientScreen();
}

function menuBack(): void {
  if (sessionState.kind === 'connecting') return;
  if (clientScreen.phase === 'lobby') {
    if (lobby.state.room) {
      lobby.leave();
    } else {
      lobby.disconnect();
      showTitle();
    }
  } else if (clientScreen.phase === 'config') {
    showTitle();
  } else if (clientScreen.phase === 'leave') {
    showInGameMenu();
  } else if (latestView) {
    clientScreen = { phase: 'game' };
    syncClientScreen();
  } else {
    showTitle();
  }
}

$('kernel-btn').addEventListener('click', showInGameMenu);
sessionModal.addEventListener('cancel', (event) => {
  event.preventDefault();
  menuBack();
});

function handleMenuClick(event: Event): void {
  if (!(event.target instanceof Element)) return;
  const action = event.target.closest('button')?.dataset['menu'];
  switch (action) {
    case 'wasm':
      openConfig();
      break;
    case 'remote':
      openLobby();
      break;
    case 'recording':
      cfgRecording.click();
      break;
    case 'language':
      $('locale-btn').click();
      break;
    case 'return':
    case 'back':
      menuBack();
      break;
    case 'give-up-room':
    case 'return-room':
      returnToMultiplayerRoom();
      break;
    case 'leave':
      clientScreen = { phase: 'leave' };
      syncClientScreen();
      break;
    case 'quit':
      intentionalReturnToRoom = true;
      clearSession();
      inRoomMatch = false;
      lobby.disconnect();
      intentionalReturnToRoom = false;
      cfgSpectator.checked = false;
      showTitle();
      break;
  }
}

frontTitle.addEventListener('click', handleMenuClick);
gameMenu.addEventListener('click', handleMenuClick);

for (const input of [
  cfgMapSize,
  cfgStarDensity,
  cfgPlanetRarity,
  cfgYps,
  cfgResearchProgressMultiplier,
]) {
  input.addEventListener('input', updateConfigReadouts);
}

$('cfg-random-seed').addEventListener('click', () => {
  cfgSeed.value = String(generateRandomSeed());
});

$('cfg-reset').addEventListener('click', () => {
  populateConfigForm({
    ...DEFAULT_MATCH_CONFIG,
    seed: generateRandomSeed(),
    player_name: cfgName.value.trim() || DEFAULT_MATCH_CONFIG.player_name,
    player_color: cfgColor.value || DEFAULT_MATCH_CONFIG.player_color,
  });
});

cfgCancel.addEventListener('click', menuBack);

gameConfig.addEventListener('submit', (event) => {
  event.preventDefault();
  const cfg = sanitizeMatchConfig({
    seed: Number(cfgSeed.value),
    player_name: cfgName.value,
    player_color: cfgColor.value,
    ai_count: Number(cfgAi.value),
    map_half_size: Number(cfgMapSize.value),
    star_density: Number(cfgStarDensity.value),
    planet_rarity: Number(cfgPlanetRarity.value),
    pulsar_count: Number(cfgPulsars.value),
    gate_count: Number(cfgGates.value),
    wall_close_speed: Number(cfgWallSpeed.value),
    years_per_second: Number(cfgYps.value),
    research_progress_multiplier: cfgResearchProgressMultiplier.valueAsNumber,
  });
  void startSession(cfg, cfgSpectator.checked);
});

playAgainButton.addEventListener('click', () => {
  if (inRoomMatch) {
    returnToMultiplayerRoom();
    return;
  }
  if (finished) {
    if (lastKernelMode === 'remote') {
      clearSession();
      openLobby();
    } else openConfig();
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

// Canvas pointer interaction
const chartGestures = bindChartPointerGestures(canvas, {
  hasView: () => latestView !== null,
  isNearOwnShip: (x, y) =>
    Boolean(
      abilityTargetMode === 'none' &&
        latestView &&
        kernel?.inspectTarget === null &&
        chart.isNearOwnShip(x, y, latestView),
    ),
  isFollowingShip: () => chart.isFollowingShip(),
  onHover: (x, y) => {
    if (!latestView) return;
    if (abilityTargetMode !== 'none') {
      abilityCursorWorld = chart.screenToWorld(x, y);
      canvas.style.cursor = 'crosshair';
      chartDirty = true;
      return;
    }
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
    if (abilityCursorWorld !== null) {
      abilityCursorWorld = null;
      chartDirty = true;
    }
    if (hoverSelection.kind !== 'none') {
      hoverSelection = { kind: 'none' };
      chartDirty = true;
    }
  },
  onWaypointClick: (x, y) => {
    if (abilityTargetMode !== 'none') {
      executeTargetedAbility(chart.screenToWorld(x, y));
      return;
    }
    issueChartOrder(x, y, true);
  },
  onSelectTap: (x, y) => {
    if (!latestView) return;
    if (abilityTargetMode !== 'none') {
      executeTargetedAbility(chart.screenToWorld(x, y));
      return;
    }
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
    if (hit.kind !== 'none') setPanelsHidden(false);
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

// A touch hold also generates contextmenu on mobile. Dispatch orders only
// from pointer events so that a single gesture never replaces its own queue.
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('dblclick', (e) => {
  if (!latestView || abilityTargetMode !== 'none') return;
  const hit = chart.hitTest(e.clientX, e.clientY, latestView);
  if (hit.kind !== 'wormhole') return;
  const wormholes = latestView.wormholes ?? [];
  const wh = wormholes.find((item) => item.id === hit.wormholeId);
  const partner = wh ? wormholes.find((item) => item.id === wh.partner_id) : undefined;
  if (!partner) return;
  chart.focusWorldPoint(partner.pos.x, partner.pos.y);
  updateZoomButtons();
  selection = { kind: 'wormhole', wormholeId: partner.id };
  briefingOpen = false;
  chartDirty = true;
  refreshInspector(latestView);
});
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 2 || e.shiftKey) return;
  if (abilityTargetMode !== 'none') {
    setAbilityTargetMode('none');
    return;
  }
  issueChartOrder(e.clientX, e.clientY, false);
});

function issueChartOrder(x: number, y: number, append: boolean): void {
  if (!latestView) return;
  const hit = chart.hitTest(x, y, latestView);
  if (!append) {
    briefingOpen = false;
    selection = hit;
    chartDirty = true;
    refreshInspector(latestView);
  }
  if (kernel?.inspectTarget !== null) return;
  let stop: RouteStop;
  if (hit.kind === 'star') {
    const star = latestView.stars.find((item) => item.id === hit.starId);
    if (!star) return;
    stop = { kind: 'orbit_star', star_id: star.id, radius: Math.round(star.radius + 115), direction: 1 };
  } else if (hit.kind === 'planet') {
    const planet = latestView.planets.find((item) => item.id === hit.planetId);
    if (!planet) return;
    stop = {
      kind: 'orbit_planet', planet_id: planet.id,
      radius: Math.round(Math.max(46, planet.radius * 2.1 + 26)), direction: 1,
    };
  } else if (!append && hit.kind === 'gate') {
    stop = { kind: 'dock_gate', gate_id: hit.gateId };
  } else if (!append && hit.kind === 'contact') {
    sendCommand({ type: 'set_target_ship', target_id: hit.shipId });
    stop = { kind: 'follow_ship', target_id: hit.shipId, stand_off: 360 };
  } else if (!append && hit.kind === 'debris') {
    stop = { kind: 'loot_debris', debris_id: hit.debrisId };
  } else if (hit.kind === 'wormhole') {
    const whIdx = catalog?.techs.findIndex((item) => item.id === 'wormhole_stabilization') ?? -1;
    const stabilized = whIdx >= 0 && (latestView.self_ship.completed_tech_mask & (1 << whIdx)) !== 0;
    if (stabilized) {
      stop = { kind: 'enter_wormhole', wormhole_id: hit.wormholeId };
    } else {
      const point = chart.screenToWorld(x, y);
      stop = { kind: 'waypoint', x: point.x, y: point.y };
    }
  } else {
    const point = chart.screenToWorld(x, y);
    stop = { kind: 'waypoint', x: point.x, y: point.y };
  }
  sendCommand(append ? { type: 'push_route_stop', stop } : { type: 'set_route', stops: [stop] });
}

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

function executePrimarySelectionOrder(): void {
  if (!latestView || kernel?.inspectTarget !== null) return;
  const sel = selection;
  switch (sel.kind) {
    case 'star': {
      const s = latestView.stars.find((st) => st.id === sel.starId);
      if (s) {
        sendCommand({
          type: 'set_route',
          stops: [{ kind: 'orbit_star', star_id: s.id, radius: Math.round(s.radius + 115), direction: 1 }],
        });
      }
      break;
    }
    case 'planet': {
      const p = latestView.planets.find((pl) => pl.id === sel.planetId);
      if (p) {
        sendCommand({
          type: 'set_route',
          stops: [{ kind: 'orbit_planet', planet_id: p.id, radius: Math.round(Math.max(46, p.radius * 2.1 + 26)), direction: 1 }],
        });
      }
      break;
    }
    case 'gate':
      sendCommand({ type: 'set_route', stops: [{ kind: 'dock_gate', gate_id: sel.gateId }] });
      break;
    case 'debris':
      sendCommand({ type: 'set_route', stops: [{ kind: 'loot_debris', debris_id: sel.debrisId }] });
      break;
    case 'contact':
      sendCommand({
        type: 'set_route',
        stops: [{ kind: 'follow_ship', target_id: sel.shipId, stand_off: 360 }],
      });
      break;
    case 'wormhole': {
      const whIdx = catalog?.techs.findIndex((item) => item.id === 'wormhole_stabilization') ?? -1;
      const stabilized = whIdx >= 0 && (latestView.self_ship.completed_tech_mask & (1 << whIdx)) !== 0;
      if (stabilized) {
        sendCommand({ type: 'set_route', stops: [{ kind: 'enter_wormhole', wormhole_id: sel.wormholeId }] });
      }
      break;
    }
  }
}

function triggerTargetLockHotkey(): void {
  if (!latestView || kernel?.inspectTarget !== null) return;
  if (selection.kind === 'contact') {
    const next = latestView.self_ship.target_ship === selection.shipId ? null : selection.shipId;
    sendCommand({ type: 'set_target_ship', target_id: next });
    return;
  }
  const shipPos = latestView.self_ship.pos;
  let nearestId: number | null = null;
  let bestD = Infinity;
  for (const c of latestView.contacts) {
    const d = Math.hypot(c.pos.x - shipPos.x, c.pos.y - shipPos.y);
    if (d < bestD) {
      bestD = d;
      nearestId = c.id;
    }
  }
  if (nearestId !== null) {
    sendCommand({ type: 'set_target_ship', target_id: nearestId });
  }
}

function triggerSpecialProjectHotkey(): void {
  if (!latestView || kernel?.inspectTarget !== null) return;
  const sps = latestView.special_projects;
  const sel = selection;
  let targetSp =
    sel.kind === 'star'
      ? sps.find((p) => p.host.kind === 'star' && p.host.star_id === sel.starId)
      : sel.kind === 'planet'
        ? sps.find((p) => p.host.kind === 'planet' && p.host.planet_id === sel.planetId)
        : undefined;
  if (!targetSp) {
    targetSp = sps.find((p) => p.active) ?? sps.find((p) => p.can_work);
  }
  if (!targetSp) return;
  if (targetSp.active) {
    sendCommand({ type: 'cancel_special_project' });
  } else if (targetSp.can_work) {
    sendCommand({ type: 'start_special_project', project_id: targetSp.id });
  }
}

// Keyboard flight, camera, ability, and dock window shortcuts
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
    document.activeElement instanceof HTMLSelectElement ||
    document.activeElement instanceof HTMLTextAreaElement
  ) {
    return;
  }
  if (clientScreen.phase === 'title' || clientScreen.phase === 'config' || clientScreen.phase === 'lobby') {
    if (e.key === 'Escape' && clientScreen.phase !== 'title') {
      e.preventDefault();
      menuBack();
    }
    return;
  }

  if (e.key === 'Escape') {
    if (abilityTargetMode !== 'none') {
      setAbilityTargetMode('none');
      return;
    }
    if (clientScreen.phase === 'help') {
      dismissHelpModal();
      return;
    }
    if (spPopup.isOpen()) {
      spPopup.dismiss();
      return;
    }
    if (windowLayer.hidden) {
      panelsButton.click();
      return;
    }
    if (selection.kind !== 'none' || briefingOpen) {
      briefingOpen = false;
      selection = { kind: 'none' };
      contextInspector.hidden = true;
      chartDirty = true;
      return;
    }
    if (!e.repeat && !winMgr.closeTopmost()) {
      e.preventDefault();
      showInGameMenu();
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
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.code === 'KeyP' && !e.repeat) {
    panelsButton.click();
    return;
  }
  if (e.key === ']') {
    cycleSimSpeed(1);
    return;
  }
  if (e.key === '[') {
    cycleSimSpeed(-1);
    return;
  }
  if (e.code === 'KeyF' && !e.repeat) {
    cycleSimSpeed(1, true);
    return;
  }
  if (e.key >= '1' && e.key <= '5') {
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
  if (e.code === 'KeyQ' && !e.repeat) {
    triggerAbility('teleport');
    return;
  }
  if (e.code === 'KeyE' && !e.repeat) {
    triggerAbility('blackhole');
    return;
  }
  if (e.code === 'KeyM' && !e.repeat) {
    triggerAbility('mine');
    return;
  }
  if (e.code === 'KeyO' && !e.repeat) {
    executePrimarySelectionOrder();
    return;
  }
  if (e.code === 'KeyL' && !e.repeat) {
    triggerTargetLockHotkey();
    return;
  }
  if (e.code === 'KeyJ' && !e.repeat) {
    triggerSpecialProjectHotkey();
    return;
  }
  if (e.code === 'KeyN' && !e.repeat && latestView) {
    sendCommand({ type: 'set_auto_engage', enabled: !latestView.self_ship.auto_engage });
    return;
  }
  if (e.code === 'KeyK' && !e.repeat) {
    sendCommand({ type: 'clear_route' });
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
  if (document.body.dataset['screen'] === 'front') return;
  chart.resize();
  updateZoomButtons();
  if (latestView) positionContextInspector(latestView);
});
resizeObserver.observe(canvas);

// Main animation loop
let lastFrameMs = performance.now();
let simAccum = 0;

function frame(now: number): void {
  const dt = Math.min(0.08, Math.max(0.001, (now - lastFrameMs) / 1000));
  lastFrameMs = now;
  if (document.body.dataset['screen'] === 'front') {
    requestAnimationFrame(frame);
    return;
  }
  if (sessionModal.open && kernel?.mode !== 'remote') {
    requestAnimationFrame(frame);
    return;
  }
  const activeSpeed = currentGameSpeed();
  const isPaused = replay ? !replay.playing : finished || latestView?.match_state.phase === 'paused';

  if (kernel && kernel.mode === 'wasm') {
    if (replay && replay.seeking !== null) {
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
      const chartView =
        kernel?.mode === 'remote' ? (kernel.sampleChartView(now) ?? latestView) : latestView;
      const visualDt = isPaused ? 0 : dt * activeSpeed;
      chart.draw(chartView, selection, showVectors, visualDt, {
        catalog,
        hover: hoverSelection,
        showWeaponRanges: !windowLayer.hidden && winMgr.isOpen('combat'),
        showTraces,
        revealMap: kernel?.inspectTarget === 'map',
        abilityTarget: currentAbilityOverlay(chartView, catalog),
      });
      if (!windowLayer.hidden && !contextInspector.hidden && !briefingOpen && selection.kind !== 'none') {
        positionContextInspector(chartView);
      }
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
      latestView !== lastPanelView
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
showTitle();
requestAnimationFrame(frame);
