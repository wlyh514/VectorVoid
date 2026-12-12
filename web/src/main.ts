import {
  getLocale,
  onLocaleChange,
  setLocale,
  t,
  tDeathReason,
  type MessageKey,
} from './i18n/index.ts';
import { RemoteWsKernel } from './kernel/remoteKernel.ts';
import type { GameKernel, KernelMode } from './kernel/types.ts';
import { WasmKernel } from './kernel/wasmKernel.ts';
import type {
  ChartSelection,
  Command,
  MatchConfig,
  PlayerView,
  StaticCatalog,
} from './protocol.ts';
import { createStarChart } from './render/chart.ts';
import {
  bindPanelActions,
  formatSigned,
  formatTime,
  renderContextInspector,
  renderDrawerPanel,
  type DrawerTab,
} from './ui/panels.ts';

const SIM_HZ = 60;
const SIM_DT = 1 / SIM_HZ;
const PANEL_REFRESH_MS = 180;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>('chart');
const chart = createStarChart(canvas);

const drawer = $<HTMLElement>('command-drawer');
const drawerBody = $<HTMLElement>('drawer-body');
const drawerToggleBtn = $<HTMLButtonElement>('drawer-toggle-btn');
const contextInspector = $<HTMLElement>('context-inspector');
const vectorLegend = $<HTMLElement>('vector-legend');
const endOverlay = $<HTMLElement>('end-overlay');
const sessionModal = $<HTMLElement>('session-modal');

const cfgMode = $<HTMLSelectElement>('cfg-mode');
const cfgUrlRow = $<HTMLElement>('cfg-url-row');
const cfgUrl = $<HTMLInputElement>('cfg-url');
const cfgName = $<HTMLInputElement>('cfg-name');
const cfgColor = $<HTMLInputElement>('cfg-color');
const cfgAi = $<HTMLInputElement>('cfg-ai');
const cfgSeed = $<HTMLInputElement>('cfg-seed');
const cfgError = $<HTMLElement>('cfg-error');

let kernel: GameKernel | null = null;
let catalog: StaticCatalog | null = null;
let latestView: PlayerView | null = null;
let unsubSnapshot: (() => void) | null = null;

let activeTab: DrawerTab = 'ship';
let selectedSlot: number | null = null;
let selection: ChartSelection = { kind: 'none' };
let showVectors = false;
let activePanelPointer = false;
let refreshOnNextSnapshot = false;
let lastPanelRenderAt = 0;

let lastConfig: MatchConfig = {
  seed: 42071,
  player_name: 'Vanguard',
  player_color: '#74e2f2',
  ai_count: 5,
};
let lastKernelMode: KernelMode = 'wasm';
let lastRemoteUrl = 'ws://localhost:8787/ws';

function applyStaticTranslations(): void {
  document.title = t('app.title');
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset['i18n'] as MessageKey | undefined;
    if (key) el.textContent = t(key);
  });
  $('locale-btn').textContent = getLocale() === 'en' ? 'EN' : '中文';
  $('kernel-btn').textContent =
    lastKernelMode === 'wasm' ? t('kernel.local') : t('kernel.remote');
}

function sendCommand(cmd: Command): void {
  const prevNavMode = latestView?.self_ship.nav_mode;
  kernel?.sendCommand(cmd);
  if (cmd.type === 'set_manual_thrust') {
    if (kernel?.mode === 'remote') {
      if (prevNavMode === 'autopilot') refreshOnNextSnapshot = true;
    } else if (latestView && latestView.self_ship.nav_mode !== prevNavMode) {
      forceRefreshPanels();
    }
    return;
  }
  if (kernel?.mode === 'remote') {
    refreshOnNextSnapshot = true;
    return;
  }
  forceRefreshPanels();
}

function forceRefreshPanels(): void {
  if (!latestView || !catalog) return;
  renderDrawerPanel(drawerBody, activeTab, latestView, catalog, selectedSlot);
  renderContextInspector(contextInspector, selection, latestView);
  updateHud(latestView);
  lastPanelRenderAt = performance.now();
}

function updateHud(view: PlayerView): void {
  const s = view.self_ship;

  // Masthead status
  const statusPill = $('match-status-pill');
  statusPill.dataset['phase'] = view.match_state.phase;
  const statusText =
    view.match_state.phase === 'running'
      ? t('status.running')
      : view.match_state.phase === 'paused'
        ? t('status.paused')
        : view.match_state.phase === 'extracted'
          ? t('status.extracted')
          : t('status.defeated');
  $('match-status-text').textContent = statusText;
  $('match-clock').textContent = formatTime(view.time);

  const wallEl = $('wall-readout');
  const wallDist = Math.min(
    s.pos.x - view.walls.min_x,
    view.walls.max_x - s.pos.x,
    s.pos.y - view.walls.min_y,
    view.walls.max_y - s.pos.y,
  );
  wallEl.textContent = view.walls.active
    ? `${t('status.wall_closing')} (${Math.round(wallDist)} km)`
    : t('status.wall_grace');
  wallEl.classList.toggle('is-alert', s.taking_wall_damage || wallDist < 420);

  const aliveCount = view.civs.filter((c) => c.alive && !c.extracted).length;
  $('civs-readout').textContent = t('status.civs_alive', {
    alive: aliveCount,
    total: view.civs.length,
  });

  // Pause icon
  $('pause-icon').setAttribute(
    'd',
    view.match_state.phase === 'paused' ? 'M8 5.5 19 12 8 18.5Z' : 'M8 5v14M16 5v14',
  );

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
    $('nearest-star-dot').style.background = nearestStar.is_pulsar ? '#b794ff' : '#f7be7c';
  }
  const activityParts: string[] = [];
  if (s.rates.refueling_star !== null) activityParts.push(`${t('telemetry.fuel')} +`);
  if (s.rates.pulsar_bonus > 0.05) {
    activityParts.push(t('tech.pulsar_boost', { pct: Math.round(s.rates.pulsar_bonus * 100) }));
  }
  if (s.rates.extracting_planet !== null) {
    const p = view.planets.find((pl) => pl.id === s.rates.extracting_planet);
    if (p) activityParts.push(p.name);
  }
  if (s.rates.looting_debris !== null) activityParts.push(t('nav.stop_loot'));
  if (s.rates.docking_gate !== null) activityParts.push('Warp Gate');
  $('status-activity').textContent = activityParts.join(' · ');

  // Coordinates
  const fx = `${s.pos.x >= 0 ? '+' : '-'}${String(Math.round(Math.abs(s.pos.x))).padStart(4, '0')}`;
  const fy = `${s.pos.y >= 0 ? '+' : '-'}${String(Math.round(Math.abs(s.pos.y))).padStart(4, '0')}`;
  $('coords').textContent = `${fx} / ${fy}`;

  // Telemetry readouts
  const speed = Math.hypot(s.vel.x, s.vel.y);
  $('tel-hull').textContent = String(Math.ceil(s.hp));
  $('tel-hull-max').textContent = `/${Math.round(s.max_hp)}`;
  const hullPct = Math.max(0, Math.min(100, (s.hp / Math.max(1, s.max_hp)) * 100));
  $('bar-hull').style.width = `${hullPct}%`;
  $('bar-hull').parentElement?.classList.toggle('is-low', hullPct < 35);

  $('tel-speed').textContent = speed.toFixed(0);
  $('bar-power').style.width = `${Math.round(s.engine_power * 100)}%`;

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

  $('tel-pop').textContent = s.rates.active_population.toFixed(0);
  $('tel-pop-cap').textContent = `/${s.population.toFixed(0)}`;
  $('bar-pop').style.width = `${Math.min(100, (s.population / Math.max(1, s.max_population)) * 100)}%`;

  // End-of-match overlay
  const ms = view.match_state;
  if (ms.phase === 'extracted') {
    endOverlay.hidden = false;
    const winner = view.civs.find((c) => c.id === ms.winner_id);
    if (ms.winner_id === s.id) {
      $('end-title').textContent = t('end.victory_title');
      $('end-detail').textContent = t('end.victory_detail', {
        name: s.name,
        time: formatTime(view.time),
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

function setRate(el: HTMLElement, value: number): void {
  el.textContent = `${formatSigned(value)}/s`;
  el.classList.toggle('pos', value > 0.05);
  el.classList.toggle('neg', value < -0.05);
}

async function startSession(mode: KernelMode, config: MatchConfig, remoteUrl: string): Promise<void> {
  cfgError.hidden = true;
  unsubSnapshot?.();
  kernel?.disconnect();

  const nextKernel: GameKernel =
    mode === 'wasm' ? new WasmKernel('./vv_wasm.wasm') : new RemoteWsKernel(remoteUrl);
  const res = await nextKernel.connect(config);

  kernel = nextKernel;
  catalog = res.catalog;
  lastKernelMode = mode;
  lastConfig = config;
  lastRemoteUrl = remoteUrl;
  selection = { kind: 'none' };
  selectedSlot = null;
  activePanelPointer = false;
  refreshOnNextSnapshot = false;

  unsubSnapshot = kernel.onSnapshot((view) => {
    latestView = view;
    if (refreshOnNextSnapshot && !activePanelPointer) {
      refreshOnNextSnapshot = false;
      forceRefreshPanels();
    }
  });
  latestView = kernel.getLatestView();
  chart.centerOnShip();
  applyStaticTranslations();
  forceRefreshPanels();
}

// Wire panel & context inspector interactions
const panelCallbacks = {
  send: sendCommand,
  selectSlot(idx: number | null) {
    selectedSlot = idx;
    forceRefreshPanels();
  },
  getSelectedSlot: () => selectedSlot,
  clearSelection() {
    selection = { kind: 'none' };
    renderContextInspector(contextInspector, selection, latestView!);
  },
};

bindPanelActions(drawerBody, () => latestView, panelCallbacks);
bindPanelActions(contextInspector, () => latestView, panelCallbacks);

const markPanelPointerDown = () => {
  activePanelPointer = true;
};
const clearPanelPointerDown = () => {
  activePanelPointer = false;
};
drawerBody.addEventListener('pointerdown', markPanelPointerDown);
contextInspector.addEventListener('pointerdown', markPanelPointerDown);
window.addEventListener('pointerup', clearPanelPointerDown);
window.addEventListener('pointercancel', clearPanelPointerDown);
window.addEventListener('blur', () => {
  activePanelPointer = false;
  heldKeys.clear();
});

// Tab switching
document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset['tab'] as DrawerTab | undefined;
    if (!tab) return;
    activeTab = tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    forceRefreshPanels();
  });
});

// Mobile drawer toggle
drawerToggleBtn.addEventListener('click', () => {
  const open = drawer.classList.toggle('is-open');
  drawerToggleBtn.setAttribute('aria-expanded', String(open));
});

// Masthead controls
$('locale-btn').addEventListener('click', () => {
  setLocale(getLocale() === 'en' ? 'zh-CN' : 'en');
});
onLocaleChange(() => {
  applyStaticTranslations();
  forceRefreshPanels();
});

$('pause-btn').addEventListener('click', () => {
  if (!latestView) return;
  const paused = latestView.match_state.phase !== 'paused';
  sendCommand({ type: 'set_paused', paused });
});

$('kernel-btn').addEventListener('click', () => {
  cfgMode.value = lastKernelMode;
  cfgUrlRow.hidden = lastKernelMode !== 'remote';
  cfgUrl.value = lastRemoteUrl;
  cfgName.value = lastConfig.player_name;
  cfgColor.value = lastConfig.player_color;
  cfgAi.value = String(lastConfig.ai_count);
  cfgSeed.value = String(lastConfig.seed);
  cfgError.hidden = true;
  sessionModal.hidden = false;
});

cfgMode.addEventListener('change', () => {
  cfgUrlRow.hidden = cfgMode.value !== 'remote';
});

$('cfg-cancel').addEventListener('click', () => {
  sessionModal.hidden = true;
});

$('cfg-launch').addEventListener('click', async () => {
  const mode = cfgMode.value === 'remote' ? 'remote' : 'wasm';
  const cfg: MatchConfig = {
    seed: Math.max(1, Number(cfgSeed.value) || 42071),
    player_name: cfgName.value.trim() || 'Vanguard',
    player_color: cfgColor.value || '#74e2f2',
    ai_count: Math.max(1, Math.min(7, Number(cfgAi.value) || 5)),
  };
  const btn = $<HTMLButtonElement>('cfg-launch');
  btn.disabled = true;
  btn.textContent = t('kernel.connecting');
  try {
    await startSession(mode, cfg, cfgUrl.value.trim() || 'ws://localhost:8787/ws');
    sessionModal.hidden = true;
  } catch (err) {
    cfgError.textContent = t('kernel.error', {
      msg: err instanceof Error ? err.message : String(err),
    });
    cfgError.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = t('kernel.launch');
  }
});

$('play-again-btn').addEventListener('click', () => {
  const nextCfg: MatchConfig = {
    ...lastConfig,
    seed: Math.floor(Math.random() * 900000) + 10000,
  };
  lastConfig = nextCfg;
  kernel?.resetMatch(nextCfg);
  selection = { kind: 'none' };
  chart.centerOnShip();
  forceRefreshPanels();
});

// Chart toolbar controls
$('vectors-btn').addEventListener('click', () => {
  showVectors = !showVectors;
  $('vectors-btn').setAttribute('aria-pressed', String(showVectors));
  vectorLegend.hidden = !showVectors;
});
$('snap-btn').addEventListener('click', () => chart.centerOnShip());
$('galaxy-btn').addEventListener('click', () => {
  chart.setGalaxyOverview(catalog?.map_half_size ?? 5600);
});
$('zoom-in-btn').addEventListener('click', () => chart.zoomBy(1.38));
$('zoom-out-btn').addEventListener('click', () => chart.zoomBy(1 / 1.38));
$('cut-btn').addEventListener('click', () => sendCommand({ type: 'cut_thrust' }));

// Canvas pointer interaction: drag ship -> manual thrust, drag map -> pan, click -> select, Shift+Click -> waypoint
type DragMode = 'none' | 'thrust' | 'pan';
let dragMode: DragMode = 'none';
let pointerDownPos = { x: 0, y: 0 };
let lastPointerPos = { x: 0, y: 0 };
let pointerMoved = false;

canvas.addEventListener('pointerdown', (e) => {
  if (!latestView || e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  pointerDownPos = { x: e.clientX, y: e.clientY };
  lastPointerPos = { x: e.clientX, y: e.clientY };
  pointerMoved = false;

  if (e.shiftKey) {
    const worldPt = chart.screenToWorld(e.clientX, e.clientY);
    sendCommand({
      type: 'push_route_stop',
      stop: { kind: 'waypoint', x: worldPt.x, y: worldPt.y },
    });
    dragMode = 'none';
    return;
  }

  if (chart.isNearOwnShip(e.clientX, e.clientY, latestView)) {
    dragMode = 'thrust';
  } else {
    dragMode = 'pan';
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!latestView || dragMode === 'none') return;
  const dx = e.clientX - lastPointerPos.x;
  const dy = e.clientY - lastPointerPos.y;
  lastPointerPos = { x: e.clientX, y: e.clientY };

  if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) {
    pointerMoved = true;
  }

  if (dragMode === 'thrust') {
    const thr = chart.computeThrustFromDrag(e.clientX, e.clientY, latestView);
    sendCommand({ type: 'set_manual_thrust', x: thr.x, y: thr.y });
  } else if (dragMode === 'pan' && pointerMoved) {
    chart.panBy(dx, dy);
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (canvas.hasPointerCapture(e.pointerId)) {
    canvas.releasePointerCapture(e.pointerId);
  }
  if (!pointerMoved && latestView && !e.shiftKey) {
    selection = chart.hitTest(e.clientX, e.clientY, latestView);
    renderContextInspector(contextInspector, selection, latestView);
  }
  dragMode = 'none';
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0014);
    chart.zoomBy(factor, e.clientX, e.clientY);
  },
  { passive: false },
);

// Keyboard flight & camera shortcuts
const heldKeys = new Set<string>();
function updateKeyboardThrust(): void {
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
  if (
    document.activeElement instanceof HTMLInputElement ||
    document.activeElement instanceof HTMLSelectElement
  ) {
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    if (latestView) {
      sendCommand({ type: 'set_paused', paused: latestView.match_state.phase !== 'paused' });
    }
    return;
  }
  if (e.code === 'KeyX') {
    sendCommand({ type: 'cut_thrust' });
    return;
  }
  if (e.code === 'KeyC') {
    chart.centerOnShip();
    return;
  }
  if (e.code === 'KeyG') {
    chart.setGalaxyOverview(catalog?.map_half_size ?? 5600);
    return;
  }
  if (e.code === 'KeyV') {
    $('vectors-btn').click();
    return;
  }
  if (e.key === '+' || e.key === '=') {
    chart.zoomBy(1.3);
    return;
  }
  if (e.key === '-') {
    chart.zoomBy(1 / 1.3);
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

const resizeObserver = new ResizeObserver(() => chart.resize());
resizeObserver.observe(canvas);

// Main animation loop (60Hz fixed-step local WASM + smooth 60fps Canvas rendering)
let lastFrameMs = performance.now();
let simAccum = 0;

function frame(now: number): void {
  const dt = Math.min(0.08, Math.max(0.001, (now - lastFrameMs) / 1000));
  lastFrameMs = now;

  if (kernel && kernel.mode === 'wasm') {
    simAccum += dt;
    const ticks = Math.min(5, Math.floor(simAccum / SIM_DT));
    if (ticks > 0) {
      simAccum -= ticks * SIM_DT;
      kernel.step(ticks);
    }
  }

  if (latestView) {
    chart.draw(latestView, selection, showVectors, dt);
    updateHud(latestView);
    if (catalog && !activePanelPointer && now - lastPanelRenderAt >= PANEL_REFRESH_MS) {
      renderDrawerPanel(drawerBody, activeTab, latestView, catalog, selectedSlot);
      if (selection.kind !== 'none') {
        renderContextInspector(contextInspector, selection, latestView);
      }
      lastPanelRenderAt = now;
    }
  }

  requestAnimationFrame(frame);
}

// Boot immediately into single-player Local WASM match!
applyStaticTranslations();
if (import.meta.env.DEV) {
  void import('./dev/agentation.ts').then(({ mountAgentation }) => mountAgentation());
}
startSession('wasm', lastConfig, lastRemoteUrl)
  .then(() => {
    requestAnimationFrame(frame);
  })
  .catch((err) => {
    cfgError.textContent = String(err);
    cfgError.hidden = false;
    sessionModal.hidden = false;
  });
