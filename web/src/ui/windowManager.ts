import { t, type MessageKey } from '../i18n/index.ts';
import type { PlayerView, StaticCatalog } from '../protocol.ts';
import { ti, type TablerIconName } from './icons.ts';
import {
  bindPanelActions,
  renderDrawerPanel,
  setPanelReadOnly,
  type PanelCallbacks,
  type PanelUiState,
  type WindowId,
} from './panels.ts';

export interface WindowMeta {
  readonly id: WindowId;
  readonly shortKey: MessageKey;
  readonly titleKey: MessageKey;
  readonly hotkey: string;
  readonly defaultWidth: number;
  readonly icon: TablerIconName;
  readonly color: string;
}

export const WINDOW_ORDER: readonly WindowId[] = [
  'resources',
  'ship',
  'factory',
  'tech',
  'nav',
  'combat',
];

export const DESKTOP_HOTKEY_ORDER: readonly WindowId[] = [
  'resources',
  'ship',
  'tech',
  'nav',
  'combat',
];

export const WINDOW_META: Record<WindowId, WindowMeta> = {
  resources: {
    id: 'resources',
    shortKey: 'tab.resources',
    titleKey: 'dock.resources',
    hotkey: '1',
    defaultWidth: 560,
    icon: 'chart-pie',
    color: '#e6b85c',
  },
  ship: {
    id: 'ship',
    shortKey: 'tab.ship',
    titleKey: 'dock.ship',
    hotkey: '2',
    defaultWidth: 720,
    icon: 'engine',
    color: '#4fd1c5',
  },
  factory: {
    id: 'factory',
    shortKey: 'tab.factory',
    titleKey: 'dock.factory',
    hotkey: '',
    defaultWidth: 400,
    icon: 'tool',
    color: '#df9b74',
  },
  tech: {
    id: 'tech',
    shortKey: 'tab.tech',
    titleKey: 'dock.tech',
    hotkey: '3',
    defaultWidth: 480,
    icon: 'microscope',
    color: '#b38cf7',
  },
  nav: {
    id: 'nav',
    shortKey: 'tab.nav',
    titleKey: 'dock.nav',
    hotkey: '4',
    defaultWidth: 400,
    icon: 'compass',
    color: '#60b8ff',
  },
  combat: {
    id: 'combat',
    shortKey: 'tab.combat',
    titleKey: 'dock.combat',
    hotkey: '5',
    defaultWidth: 410,
    icon: 'target',
    color: '#ef6c72',
  },
};

interface ManagedWindow {
  readonly id: WindowId;
  readonly el: HTMLElement;
  readonly titleEl: HTMLElement;
  readonly pinBtn: HTMLButtonElement;
  readonly bodyEl: HTMLElement;
  readonly readonlyBadgeEl: HTMLElement;
  readonly readonlyLabelEl: HTMLElement;
  open: boolean;
  pinned: boolean;
  zIndex: number;
  x: number | null;
  y: number | null;
}

export interface WindowManagerOptions {
  readonly dockEl: HTMLElement;
  readonly layerEl: HTMLElement;
  readonly getView: () => PlayerView | null;
  readonly callbacks: PanelCallbacks;
  readonly onPointerActive?: (active: boolean) => void;
  readonly onLayoutChange?: () => void;
}

export interface WindowManager {
  open(id: WindowId, opts?: { toggle?: boolean; keepOpen?: boolean }): void;
  close(id: WindowId): void;
  closeTopmost(): boolean;
  isOpen(id: WindowId): boolean;
  getOpenIds(): WindowId[];
  renderOpenWindows(view: PlayerView, catalog: StaticCatalog, uiState: PanelUiState): void;
  syncDockBadges(view: PlayerView): void;
  refreshLabels(): void;
}

const MOBILE_BREAKPOINT = 720;

export function createWindowManager(options: WindowManagerOptions): WindowManager {
  const { dockEl, layerEl, getView, callbacks, onPointerActive, onLayoutChange } = options;
  const windows = new Map<WindowId, ManagedWindow>();
  const dockButtons = new Map<WindowId, HTMLButtonElement>();
  let zCounter = 30;
  let focusedId: WindowId | null = null;

  const isCompactViewport = () => window.innerWidth <= MOBILE_BREAKPOINT;

  function setFocused(id: WindowId | null): void {
    focusedId = id;
    for (const [wid, win] of windows) {
      win.el.classList.toggle('is-focused', win.open && wid === focusedId);
    }
  }

  function raiseWindow(win: ManagedWindow): void {
    zCounter += 1;
    win.zIndex = zCounter;
    win.el.style.zIndex = String(win.zIndex);
    setFocused(win.id);
  }

  function focusNextTopmost(): void {
    const openWins = Array.from(windows.values()).filter((w) => w.open);
    if (openWins.length === 0) {
      setFocused(null);
      return;
    }
    openWins.sort((a, b) => b.zIndex - a.zIndex);
    setFocused(openWins[0]?.id ?? null);
  }

  // Build icon-first Stellaris dock buttons with filled colored Tabler icons
  for (const id of WINDOW_ORDER) {
    const meta = WINDOW_META[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dock-btn';
    btn.dataset['window'] = id;
    btn.setAttribute('aria-pressed', 'false');
    const btnLabel = meta.hotkey ? `${t(meta.titleKey)} (${meta.hotkey})` : t(meta.titleKey);
    btn.setAttribute('aria-label', btnLabel);
    btn.title = btnLabel;
    btn.style.setProperty('--dock-accent', meta.color);
    btn.innerHTML = `
      <span class="dock-indicator" aria-hidden="true"></span>
      ${ti(meta.icon, { size: 22, color: meta.color, className: 'dock-ti' })}
      ${meta.hotkey ? `<span class="dock-hotkey" aria-hidden="true">${meta.hotkey}</span>` : ''}
      <span class="dock-pip" hidden></span>
    `;
    btn.addEventListener('click', () => {
      api.open(id, { toggle: true });
    });
    dockButtons.set(id, btn);
    dockEl.appendChild(btn);
  }

  // Create floating window DOM shells (multiple can remain open simultaneously on desktop)
  for (const id of WINDOW_ORDER) {
    const meta = WINDOW_META[id];
    const winEl = document.createElement('section');
    winEl.className = `cmd-window cmd-window-${id}`;
    winEl.dataset['window'] = id;
    winEl.hidden = true;
    winEl.style.width = `${meta.defaultWidth}px`;
    winEl.style.setProperty('--win-accent', meta.color);
    winEl.setAttribute('role', 'dialog');
    winEl.setAttribute('aria-label', t(meta.titleKey));

    winEl.innerHTML = `
      <header class="win-header" data-drag-handle="1">
        <div class="win-title-group">
          ${ti(meta.icon, { size: 17, color: meta.color, className: 'win-ti' })}
          <h2 class="win-title">${t(meta.titleKey)}</h2>
          <span class="win-readonly-badge" data-role="readonly-badge" title="${t('kernel.spectator_hint')}" hidden>
            ${ti('eye', { size: 12, color: '#c8a25a' })}
            <span data-role="readonly-label">${t('window.readonly_badge')}</span>
          </span>
        </div>
        <div class="win-controls">
          <button type="button" class="win-ctrl-btn win-pin-btn" data-role="pin" title="${t('window.pin')}" aria-label="${t('window.pin')}" aria-pressed="false">
            ${ti('pin', { size: 14, color: '#849bb5' })}
          </button>
          <button type="button" class="win-ctrl-btn win-close-btn" data-role="close" title="${t('window.close')}" aria-label="${t('window.close')}">
            ${ti('circle-x', { size: 15, color: '#9ab0c9' })}
          </button>
        </div>
      </header>
      <div class="win-body" data-role="body"></div>
    `;

    const titleEl = winEl.querySelector<HTMLElement>('.win-title')!;
    const pinBtn = winEl.querySelector<HTMLButtonElement>('[data-role="pin"]')!;
    const closeBtn = winEl.querySelector<HTMLButtonElement>('[data-role="close"]')!;
    const bodyEl = winEl.querySelector<HTMLElement>('[data-role="body"]')!;
    const headerEl = winEl.querySelector<HTMLElement>('.win-header')!;
    const readonlyBadgeEl = winEl.querySelector<HTMLElement>('[data-role="readonly-badge"]')!;
    const readonlyLabelEl = winEl.querySelector<HTMLElement>('[data-role="readonly-label"]')!;

    const managed: ManagedWindow = {
      id,
      el: winEl,
      titleEl,
      pinBtn,
      bodyEl,
      readonlyBadgeEl,
      readonlyLabelEl,
      open: false,
      pinned: false,
      zIndex: zCounter,
      x: null,
      y: null,
    };

    const syncPinVisual = () => {
      pinBtn.classList.toggle('is-pinned', managed.pinned);
      pinBtn.setAttribute('aria-pressed', String(managed.pinned));
      const label = managed.pinned ? t('window.unpin') : t('window.pin');
      pinBtn.title = label;
      pinBtn.setAttribute('aria-label', label);
      pinBtn.innerHTML = ti(managed.pinned ? 'pinned' : 'pin', {
        size: 14,
        color: managed.pinned ? '#4fd1c5' : '#849bb5',
      });
    };

    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      managed.pinned = !managed.pinned;
      syncPinVisual();
    });

    winEl.addEventListener('pointerdown', () => {
      raiseWindow(managed);
      onPointerActive?.(true);
    });

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.close(id);
    });

    // Dragging by header on desktop viewports
    let dragging = false;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    headerEl.addEventListener('pointerdown', (e) => {
      if (isCompactViewport()) return;
      if ((e.target as Element).closest('button')) return;
      if (e.button !== 0) return;
      dragging = true;
      raiseWindow(managed);
      headerEl.setPointerCapture(e.pointerId);
      const rect = winEl.getBoundingClientRect();
      const layerRect = layerEl.getBoundingClientRect();
      dragOffsetX = e.clientX - rect.left;
      dragOffsetY = e.clientY - rect.top;
      managed.x = rect.left - layerRect.left;
      managed.y = rect.top - layerRect.top;
      winEl.classList.add('is-dragging');
    });

    headerEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const layerRect = layerEl.getBoundingClientRect();
      const winW = winEl.offsetWidth || meta.defaultWidth;
      const winH = Math.min(winEl.offsetHeight || 240, layerRect.height);
      const nextX = Math.max(8, Math.min(layerRect.width - Math.min(winW, 180), e.clientX - layerRect.left - dragOffsetX));
      const nextY = Math.max(8, Math.min(layerRect.height - Math.min(winH, 96), e.clientY - layerRect.top - dragOffsetY));
      managed.x = nextX;
      managed.y = nextY;
      winEl.style.left = `${nextX}px`;
      winEl.style.top = `${nextY}px`;
      // Dragging a window to a custom position pins it so switching tabs won't dismiss it
      if (!managed.pinned) {
        managed.pinned = true;
        syncPinVisual();
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (headerEl.hasPointerCapture(e.pointerId)) {
        headerEl.releasePointerCapture(e.pointerId);
      }
      winEl.classList.remove('is-dragging');
    };
    headerEl.addEventListener('pointerup', endDrag);
    headerEl.addEventListener('pointercancel', endDrag);

    bindPanelActions(bodyEl, getView, callbacks);
    layerEl.appendChild(winEl);
    windows.set(id, managed);
  }

  function syncDockState(): void {
    for (const [id, win] of windows) {
      const btn = dockButtons.get(id);
      if (!btn) continue;
      btn.classList.toggle('is-active', win.open);
      btn.classList.toggle('is-focused', win.open && id === focusedId);
      btn.setAttribute('aria-pressed', String(win.open));
    }
  }

  function positionWindow(win: ManagedWindow): void {
    if (isCompactViewport()) {
      win.el.style.left = '';
      win.el.style.top = '';
      return;
    }
    const layerWidth = layerEl.clientWidth || window.innerWidth - 52;
    const layerHeight = layerEl.clientHeight || window.innerHeight - 46;
    const myW = WINDOW_META[win.id].defaultWidth;

    if (win.x !== null && win.y !== null) {
      const clampedX = Math.max(8, Math.min(layerWidth - Math.min(myW, 180), win.x));
      const clampedY = Math.max(8, Math.min(layerHeight - 120, win.y));
      win.x = clampedX;
      win.y = clampedY;
      win.el.style.left = `${clampedX}px`;
      win.el.style.top = `${clampedY}px`;
      return;
    }

    // Tile side-by-side beside already open windows below the Stellaris alert ribbon
    const others = Array.from(windows.values()).filter((w) => w.open && w.id !== win.id);
    const defaultTop = 54;
    let left = 12;
    let top = defaultTop;

    if (others.length > 0) {
      const rightMost = Math.max(
        ...others.map((w) => (w.x ?? 12) + (w.el.offsetWidth || WINDOW_META[w.id].defaultWidth) + 12),
      );
      if (rightMost + myW <= layerWidth - 68) {
        left = rightMost;
        top = defaultTop;
      } else {
        const step = 30;
        const idx = others.length;
        left = Math.min(Math.max(12, layerWidth - myW - 68), 12 + idx * step);
        top = Math.min(Math.max(defaultTop, layerHeight - 280), defaultTop + idx * step);
      }
    }

    win.x = left;
    win.y = top;
    win.el.style.left = `${left}px`;
    win.el.style.top = `${top}px`;
  }

  const api: WindowManager = {
    open(id, opts) {
      const compact = isCompactViewport();
      const resolvedId: WindowId = id === 'factory' && !compact ? 'ship' : id;
      const target = windows.get(resolvedId);
      if (!target) return;

      if (!layerEl.hidden && target.open && opts?.toggle) {
        // If buried behind another open window on desktop, bring to front first; if already focused, close it
        if (!compact && focusedId !== resolvedId) {
          raiseWindow(target);
          syncDockState();
          return;
        }
        api.close(resolvedId);
        return;
      }

      layerEl.hidden = false;
      // On compact screens keep single sheet; on desktop replace unpinned windows cleanly
      // so routine dock tab switching never piles overlapping windows across the star chart.
      if (compact) {
        for (const other of windows.values()) {
          if (other.id !== resolvedId) {
            other.open = false;
            other.el.hidden = true;
          }
        }
      } else if (!opts?.keepOpen) {
        for (const other of windows.values()) {
          if (other.id !== resolvedId && other.open && !other.pinned) {
            other.open = false;
            other.el.hidden = true;
            other.el.classList.remove('is-focused');
          }
        }
      }

      const wasOpen = target.open;
      target.open = true;
      target.el.hidden = false;
      if (!wasOpen) {
        if (!target.pinned) {
          target.x = null;
          target.y = null;
        }
        positionWindow(target);
      }
      raiseWindow(target);
      syncDockState();
      onLayoutChange?.();
    },

    close(id) {
      const target = windows.get(id);
      if (!target || !target.open) return;
      target.open = false;
      target.el.hidden = true;
      target.el.classList.remove('is-focused');
      focusNextTopmost();
      syncDockState();
      onLayoutChange?.();
    },

    closeTopmost() {
      const openWins = Array.from(windows.values()).filter((w) => w.open);
      if (openWins.length === 0) return false;
      openWins.sort((a, b) => b.zIndex - a.zIndex);
      const top = openWins[0];
      if (!top) return false;
      api.close(top.id);
      return true;
    },

    isOpen(id) {
      return windows.get(id)?.open ?? false;
    },

    getOpenIds() {
      return Array.from(windows.values())
        .filter((w) => w.open)
        .map((w) => w.id);
    },

    renderOpenWindows(view, catalog, uiState) {
      if (layerEl.hidden) return;
      const readOnly = uiState.readOnly === true;
      for (const win of windows.values()) {
        if (!win.open) continue;
        renderDrawerPanel(win.bodyEl, win.id, view, catalog, uiState);
        // Re-applied every render: patchHtml strips imperative disabled flags,
        // and viewing panels must stay navigable while gameplay controls are dead.
        setPanelReadOnly(win.bodyEl, readOnly);
        win.el.classList.toggle('is-readonly', readOnly);
        win.readonlyBadgeEl.hidden = !readOnly;
      }
    },

    syncDockBadges(view) {
      const s = view.self_ship;
      const setPip = (id: WindowId, text: string | null, tone: 'alert' | 'info' | 'pulsar' = 'info') => {
        const btn = dockButtons.get(id);
        const pip = btn?.querySelector<HTMLElement>('.dock-pip');
        if (!pip) return;
        if (pip.hidden !== !text) pip.hidden = !text;
        if (text && pip.textContent !== text) pip.textContent = text;
        if (text && pip.dataset['tone'] !== tone) pip.dataset['tone'] = tone;
      };

      if (s.biomass_depleted || s.resources.fuel < s.caps.fuel * 0.16) {
        setPip('resources', '!', 'alert');
      } else {
        setPip('resources', null);
      }

      if (s.inventory.length > 0) {
        setPip('ship', String(s.inventory.length), 'info');
      } else {
        setPip('ship', null);
      }

      setPip('factory', s.factory_queue.length > 0 ? String(s.factory_queue.length) : null, 'info');

      if (s.rates.pulsar_bonus > 0.05) {
        setPip('tech', '★', 'pulsar');
      } else if (s.active_projects.length < s.max_research_projects) {
        setPip('tech', '!', 'alert');
      } else {
        setPip('tech', null);
      }

      setPip('nav', s.route.length > 0 ? String(s.route.length) : null, 'info');
      setPip('combat', view.contacts.length > 0 ? String(view.contacts.length) : null, 'alert');
    },

    refreshLabels() {
      for (const id of WINDOW_ORDER) {
        const meta = WINDOW_META[id];
        const btn = dockButtons.get(id);
        if (btn) {
          const label = meta.hotkey ? `${t(meta.titleKey)} (${meta.hotkey})` : t(meta.titleKey);
          btn.title = label;
          btn.setAttribute('aria-label', label);
        }
        const win = windows.get(id);
        if (win) {
          win.titleEl.textContent = t(meta.titleKey);
          win.el.setAttribute('aria-label', t(meta.titleKey));
          win.readonlyLabelEl.textContent = t('window.readonly_badge');
          win.readonlyBadgeEl.title = t('kernel.spectator_hint');
          const closeBtn = win.el.querySelector<HTMLButtonElement>('[data-role="close"]');
          if (closeBtn) closeBtn.title = t('window.close');
        }
      }
    },
  };

  return api;
}
