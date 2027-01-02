import type { Meta, StoryObj } from '@storybook/html-vite';
import type { AbilityTargetMode, ActiveAbilityKind, ActiveAbilityState } from '../abilities.ts';
import { DEFAULT_MATCH_CONFIG, DEFAULT_SESSION_SETTINGS } from '../configStorage.ts';
import { t } from '../i18n/index.ts';
import type { LobbyState } from '../kernel/lobbyClient.ts';
import type { ChartSelection } from '../protocol.ts';
import { renderAbilityControls } from '../ui/abilityBar.ts';
import { createAlertTray } from '../ui/alerts.ts';
import { ti } from '../ui/icons.ts';
import { gameMenuHtml, type MenuState } from '../ui/gameMenu.ts';
import { createInspectionControls } from '../ui/inspectionControls.ts';
import { createLobbyPanel } from '../ui/lobbyPanel.ts';
import {
  bindPanelActions,
  formatSigned,
  renderContextInspector,
  renderGuideResourcesHtml,
  setPanelReadOnly,
} from '../ui/panels.ts';
import {
  createSpecialProjectPopup,
  renderSpecialProjectPopupHtml,
} from '../ui/specialProjectPopup.ts';
import type { SpecialProjectCompletedEvent } from '../ui/specialProjectQueue.ts';
import {
  createFinalStandings,
  createGateApproach,
  createMockPlayerView,
  createSupplyRun,
  MOCK_CATALOG,
  MOCK_REMOTE_SESSION,
  LOBBY_STATES,
  MENU_STATES,
} from './fixtures.ts';

const meta: Meta = {
  title: 'UI/HUD & Overlays',
};

export default meta;

/** Multiplayer hosts fly ship 0; any other remote ship id is a guest (host-only controls disabled). */
const REMOTE_HOST_SHIP_ID = 0;

export const TopRibbonStates: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

      const variants = [
      {
        critical: false,
        phase: 'running',
        clock: '188.0 yr',
        wall: '1840 km',
        alert: false,
        civs: '5/6',
        remoteShipId: null,
      },
      {
        critical: true,
        phase: 'paused',
        clock: '342.5 yr',
        wall: '210 km',
        alert: true,
        civs: '3/6',
        remoteShipId: MOCK_REMOTE_SESSION.guestShipId,
      },
    ];

    for (const v of variants) {
      const view = createMockPlayerView({ criticalHull: v.critical, lowFuel: v.critical });
      const guest = v.remoteShipId !== null && v.remoteShipId !== REMOTE_HOST_SHIP_ID;
      const s = view.self_ship;
      const hullPct = Math.round((s.hp / s.max_hp) * 100);
      const wrap = document.createElement('div');
      wrap.className = 'sb-wide-frame';
      wrap.innerHTML = `
        <header class="top-ribbon">
          <div class="ribbon-brand">
            <img src="./vector-void.svg" alt="" width="26" height="26" />
            <h1>${t('app.title')}</h1>
          </div>
          <div class="resource-strip">
            <button class="res-chip res-fuel" type="button">
              ${ti('flame', { size: 14 })}
              <span class="res-chip-val">${s.resources.fuel}</span>
              <span class="res-chip-cap">/${s.caps.fuel}</span>
              <span class="rate-num ${s.rates.fuel_net >= 0 ? 'pos' : 'neg'}">${formatSigned(s.rates.fuel_net)}</span>
              <span class="res-chip-bar"><span style="width:${Math.round((s.resources.fuel / s.caps.fuel) * 100)}%"></span></span>
            </button>
            <button class="res-chip res-bio" type="button">
              ${ti('leaf', { size: 14 })}
              <span class="res-chip-val">${s.resources.biomass}</span>
              <span class="res-chip-cap">/${s.caps.biomass}</span>
              <span class="rate-num pos">${formatSigned(s.rates.biomass_net)}</span>
              <span class="res-chip-bar"><span style="width:${Math.round((s.resources.biomass / s.caps.biomass) * 100)}%"></span></span>
            </button>
            <button class="res-chip res-min" type="button">
              ${ti('diamond', { size: 14 })}
              <span class="res-chip-val">${s.resources.mineral}</span>
              <span class="res-chip-cap">/${s.caps.mineral}</span>
              <span class="rate-num pos">${formatSigned(s.rates.mineral_net)}</span>
              <span class="res-chip-bar"><span style="width:${Math.round((s.resources.mineral / s.caps.mineral) * 100)}%"></span></span>
            </button>
            <button class="res-chip res-pop" type="button">
              ${ti('user', { size: 14 })}
              <span class="res-chip-val">${Math.round(s.population)}</span>
              <span class="res-chip-cap">/${Math.round(s.max_population)}</span>
              <span class="res-chip-bar"><span style="width:${Math.round((s.population / s.max_population) * 100)}%"></span></span>
            </button>
            <button class="res-chip res-sci" type="button">
              ${ti('microscope', { size: 14 })}
              <span class="res-chip-val">+${s.rates.research_rate.toFixed(1)}${t('time.per_year')}</span>
            </button>
          </div>
          <div class="ribbon-right">
            <div class="hull-chip">
              ${ti('shield-half', { size: 14, color: hullPct < 35 ? '#ef6c72' : '#5ce0a0' })}
              <span class="hull-chip-val">${Math.round(s.hp)}<span class="res-chip-cap">/${s.max_hp}</span></span>
              <span class="hull-chip-bar ${hullPct < 35 ? 'is-low' : ''}"><span style="width:${hullPct}%"></span></span>
            </div>
            <span class="meta-readout wall-pill ${v.alert ? 'is-alert' : ''}">${ti('barrier-block', { size: 13, color: v.alert ? '#ef6c72' : '#f2b66d' })}<span>${v.wall}</span></span>
            <span class="meta-readout civs-pill">${ti('flag', { size: 13 })}<span>${v.civs}</span></span>
            <div class="clock-cluster" data-phase="${v.phase}">
              <span class="status-lamp"></span>
              <span class="clock-text">${v.clock}</span>
              <button aria-keyshortcuts="F" class="clock-speed-btn ${v.critical ? 'is-slow' : ''}" type="button" ${guest ? `disabled title="${t('kernel.host_only')}"` : ''}>${v.critical ? '0.5×' : '1×'}</button>
              <button aria-keyshortcuts="Space" class="clock-pause-btn" type="button" ${guest ? `disabled title="${t('kernel.host_only')}"` : ''}>
                ${ti(v.phase === 'paused' ? 'player-play' : 'player-pause', { size: 13 })}
              </button>
            </div>
            <button aria-keyshortcuts="H" class="pill-button icon-pill-btn guide-btn" type="button" title="${t('guide.button')}">${ti('help-circle', { size: 14 })}</button>
            <button class="pill-button icon-pill-btn" type="button">${ti('server', { size: 14 })}<span class="pill-btn-text">${t(guest ? 'kernel.remote' : 'kernel.local')}</span></button>
            <button class="pill-button icon-pill-btn" type="button">${ti('message-language', { size: 14 })}<span>EN</span></button>
          </div>
        </header>
      `;
      stage.appendChild(wrap);
    }

    return stage;
  },
};

export const AlertNotificationBubbles: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const base = createMockPlayerView({ lowFuel: true, criticalHull: true, pulsarBoost: true, incomingAttack: true });
    // Also trigger idle research & idle factory so all Stellaris alert tones appear together!
    const view = {
      ...base,
      self_ship: {
        ...base.self_ship,
        active_projects: [],
        factory_queue: [],
      },
    };

    const trayWrap = document.createElement('div');
    trayWrap.style.position = 'relative';
    trayWrap.style.width = '100%';
    trayWrap.style.minHeight = '160px';
    trayWrap.style.border = '1px solid var(--line)';
    trayWrap.style.borderRadius = '4px';
    trayWrap.style.background = 'var(--deck)';
    trayWrap.style.padding = '16px';

    const tray = document.createElement('div');
    tray.className = 'alert-tray';
    trayWrap.appendChild(tray);

    const ctrl = createAlertTray(tray, () => {});
    ctrl.update(view, MOCK_CATALOG);
    stage.appendChild(trayWrap);
    return stage;
  },
};

export const ContextInspectors: StoryObj = {
  render: () => {
    const view = createSupplyRun();
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const grid = document.createElement('div');
    grid.className = 'sb-grid';

    const selections: ChartSelection[] = [
      // Keep mixed research, cyan Gate Cipher, guardian entity, and gate cards side by side.
      { kind: 'star', starId: 6 },
      { kind: 'star', starId: 1 },
      { kind: 'planet', planetId: 0 },
      { kind: 'entity', entityId: 501 },
      { kind: 'star', starId: 0 },
      { kind: 'gate', gateId: 0 },
      { kind: 'gate', gateId: 1 },
      { kind: 'gate', gateId: 2 },
      { kind: 'gate', gateId: 3 },
      { kind: 'wormhole', wormholeId: 0 },
      { kind: 'contact', shipId: 1 },
      { kind: 'debris', debrisId: 300 },
    ];

    let currentView = view;
    for (const sel of selections) {
      const wrap = document.createElement('div');
      wrap.className = 'sb-inspector-wrap';
      const el = document.createElement('aside');
      el.className = 'context-inspector';
      renderContextInspector(el, sel, currentView, MOCK_CATALOG);
      if (sel.kind === 'debris') {
        bindPanelActions(el, () => currentView, {
          send: (cmd) => {
            if (cmd.type === 'set_debris_salvage_order') {
              currentView = {
                ...currentView,
                debris: currentView.debris.map((d) =>
                  d.id === cmd.debris_id
                    ? {
                        ...d,
                        items: cmd.order
                          .map((id) => d.items.find((item) => item.salvage_id === id))
                          .filter((item): item is NonNullable<typeof item> => item !== undefined),
                      }
                    : d,
                ),
              };
              renderContextInspector(el, sel, currentView, MOCK_CATALOG);
            }
          },
          clearSelection: () => {},
        });
      }
      wrap.appendChild(el);
      grid.appendChild(wrap);
    }

    stage.appendChild(grid);
    return stage;
  },
};

export const GateClosingSoon: StoryObj = {
  render: () => {
    const view = createSupplyRun();
    const wrap = document.createElement('div');
    wrap.className = 'sb-inspector-wrap';
    const inspector = document.createElement('aside');
    inspector.className = 'context-inspector';
    renderContextInspector(inspector, { kind: 'gate', gateId: 2 }, {
      ...view,
      gates: view.gates.map((gate) => gate.id === 2
        ? { ...gate, status: { state: 'active', closes_at_tick: view.tick + 30 } }
        : gate),
    }, MOCK_CATALOG);
    wrap.appendChild(inspector);
    return wrap;
  },
};

export const DockedGateActivation: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const grid = document.createElement('div');
    grid.className = 'sb-grid';
    for (const crewReady of [true, false]) {
      const wrap = document.createElement('div');
      wrap.className = 'sb-inspector-wrap';
      const inspector = document.createElement('aside');
      inspector.className = 'context-inspector';
      renderContextInspector(inspector, { kind: 'gate', gateId: 0 }, createGateApproach(crewReady), MOCK_CATALOG);
      wrap.appendChild(inspector);
      grid.appendChild(wrap);
    }
    stage.appendChild(grid);
    return stage;
  },
};

export const GameMenu: StoryObj<{ state: MenuState }> = {
  args: { state: 'title' },
  argTypes: { state: { control: 'radio', options: [...MENU_STATES] } },
  render: ({ state }) => gameMenuHtml(state),
};

export const MultiplayerLobby: StoryObj<{ screen: keyof typeof LOBBY_STATES }> = {
  args: { screen: 'browse' },
  argTypes: { screen: { control: 'radio', options: Object.keys(LOBBY_STATES) } },
  render: ({ screen }) => {
    const stage = document.createElement('div');
    stage.id = 'front-shell';
    const container = document.createElement('div');
    container.id = 'game-lobby';
    let state: LobbyState = LOBBY_STATES[screen];
    const panel = createLobbyPanel({
      connect() {
        state = LOBBY_STATES.browse;
        panel.render(state);
      },
      create(roomName, player) {
        const { room } = LOBBY_STATES.host;
        state = {
          ...LOBBY_STATES.host,
          room: {
            ...room,
            name: roomName || room.name,
            members: [
              { id: room.host, name: player, ready: true, spectator: false, in_game: false },
            ],
          },
        };
        panel.render(state);
      },
      join(id, player, spectator) {
        const summary = state.rooms.find((room) => room.id === id);
        if (!summary) return;
        const { room } = spectator ? LOBBY_STATES.spectator : LOBBY_STATES.pilot;
        state = {
          ...state,
          room: {
            ...room,
            id,
            name: summary.name,
            started: summary.started,
            members: room.members.map((member) =>
              member.id === room.self ? { ...member, name: player } : member,
            ),
          },
        };
        panel.render(state, false);
      },
      updateConfig(config) {
        if (!state.room) return;
        state = {
          ...state,
          room: { ...state.room, config, capacity: config.ai_count + 1 },
        };
        panel.render(state);
      },
      setRole(spectator) {
        if (!state.room) return;
        state = {
          ...state,
          room: {
            ...state.room,
            members: state.room.members.map((member) =>
              member.id === state.room!.self ? { ...member, spectator, ready: false } : member,
            ),
          },
        };
        panel.render(state);
      },
      ready(ready) {
        const room = state.room;
        if (!room) return;
        state = {
          ...state,
          room: {
            ...room,
            members: room.members.map((member) =>
              member.id === room.self ? { ...member, ready } : member,
            ),
          },
        };
        panel.render(state);
      },
      start() {
        if (!state.room) return;
        state = {
          ...state,
          room: {
            ...state.room,
            started: true,
            members: state.room.members.map((m) => ({ ...m, in_game: true })),
          },
        };
        panel.render(state, false);
      },
      spectateMatch() {
        panel.render(state, true);
      },
      leave() {
        state = LOBBY_STATES.browse;
        panel.render(state);
      },
      back() {
        state = LOBBY_STATES.offline;
        panel.render({ ...state, error: null });
      },
    });
    panel.address.value = DEFAULT_SESSION_SETTINGS.remoteUrl;
    panel.player.value = 'Vanguard';
    panel.render(state);
    container.append(panel.element);
    stage.append(container);
    return stage;
  },
};

export const SessionSetupModal: StoryObj<{ mode: 'local' | 'create' }> = {
  args: { mode: 'local' },
  argTypes: { mode: { control: 'radio', options: ['local', 'create'] } },
  render: ({ mode }) => {
    const creating = mode === 'create';
    const stage = document.createElement('div');
    stage.className = 'sb-modal-stage';
    stage.innerHTML = `
      <div class="modal-card session-card">
        <h2>${t(creating ? 'lobby.create' : 'kernel.mode_local')}</h2>
        <div class="form-grid">
          ${creating ? `<label class="field">
            <span>${t('lobby.room_name')}</span>
            <input type="text" value="Outer Reach" maxlength="80" />
          </label>` : `<label class="field field-check">
            <input type="checkbox" />
            <span class="check-copy">
              <span class="check-title">${t('kernel.spectator')}</span>
              <small>${t('kernel.spectator_hint')}</small>
            </span>
          </label>`}
          <label class="field">
            <span>${t('kernel.civ_name')}</span>
            <input type="text" value="Vanguard" />
          </label>
          <div class="field-row">
            <label class="field">
              <span>${t('kernel.civ_color')}</span>
              <input type="color" value="#74e2f2" />
            </label>
            <label class="field">
              <span>${t(creating ? 'lobby.capacity' : 'kernel.ai_count')}</span>
              <input type="number" min="${creating ? 2 : 1}" max="${creating ? 41 : 40}" value="${creating ? 13 : 12}" />
            </label>
            <label class="field">
              <span>${t('kernel.seed')}</span>
              <input type="number" min="1" max="9999999" value="42071" />
            </label>
          </div>
          ${creating ? `<p>${t('lobby.capacity_hint')}</p>` : ''}
          <div class="form-section-head">${t('kernel.section_galaxy')}</div>
          <div class="field-row-2">
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.map_size')}</span>
                <strong class="mono-val">5600 km</strong>
              </span>
              <input class="range-input" type="range" min="3200" max="24000" step="400" value="5600" />
            </label>
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.years_per_sec')}</span>
                <strong class="mono-val">0.5 yr/s</strong>
              </span>
              <input type="number" min="0.1" max="12" step="0.05" value="0.5" />
            </label>
          </div>
          <div class="field-row-2">
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.star_density')}</span>
                <strong class="mono-val">1.0×</strong>
              </span>
              <input class="range-input" type="range" min="0.25" max="2.5" step="0.05" value="1.0" />
            </label>
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.planet_rarity')}</span>
                <strong class="mono-val">1.0× (${t('kernel.rarity_normal')})</strong>
              </span>
              <input class="range-input" type="range" min="0.4" max="3.0" step="0.1" value="1.0" />
            </label>
          </div>
          <div class="field-row-3">
            <label class="field">
              <span>${t('kernel.pulsar_count')}</span>
              <input type="number" min="0" max="16" value="3" />
            </label>
            <label class="field">
              <span>${t('kernel.gate_count')}</span>
              <input type="number" min="1" max="12" value="1" />
            </label>
            <label class="field">
              <span>${t('kernel.wall_speed')}</span>
              <input type="number" min="0" max="50" step="0.5" value="8.5" />
            </label>
          </div>
          <label class="field">
            <span class="field-head">
              <span>${t('kernel.research_progress_multiplier')}</span>
              <strong class="mono-val">${DEFAULT_MATCH_CONFIG.research_progress_multiplier.toFixed(1)}×</strong>
            </span>
            <input class="range-input" type="range" min="0.1" max="10" step="0.1" value="${DEFAULT_MATCH_CONFIG.research_progress_multiplier}" />
          </label>
        </div>
        <div class="modal-actions modal-actions-split">
          <button class="btn-secondary" type="button">${t('kernel.reset_defaults')}</button>
          <div class="modal-actions-right">
            <button class="btn-secondary" type="button">${t('kernel.cancel')}</button>
            <button class="btn-primary" type="button">${t(creating ? 'lobby.create' : 'kernel.launch')}</button>
          </div>
        </div>
      </div>
    `;
    return stage;
  },
};

export const FieldGuideModal: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-modal-stage';
    stage.innerHTML = `
      <div class="modal-card guide-card">
        <div class="guide-head">
          <h2>${t('guide.title')}</h2>
          <button class="win-ctrl-btn" type="button" title="${t('window.close')}">
            ${ti('circle-x', { size: 16, color: '#9ab0c9' })}
          </button>
        </div>
        <div class="guide-sections">
          <section class="guide-section">
            <h3 class="row-title-with-icon">${ti('aperture', { size: 14, color: '#e6b85c' })}<span>${t('guide.goal_title')}</span></h3>
            <p>${t('guide.goal_body')}</p>
          </section>
          <section class="guide-section">
            <h3 class="row-title-with-icon">${ti('sparkles', { size: 14, color: '#b38cf7' })}<span>${t('guide.resources_title')}</span></h3>
            <p>${renderGuideResourcesHtml()}</p>
          </section>
          <section class="guide-section">
            <h3 class="row-title-with-icon">${ti('compass', { size: 14, color: '#4fd1c5' })}<span>${t('guide.controls_title')}</span></h3>
            <p>${t('guide.controls_body')}</p>
          </section>
        </div>
        <div class="modal-actions">
          <button class="btn-primary" type="button">${t('guide.dismiss')}</button>
        </div>
      </div>
    `;
    return stage;
  },
};

export const MatchEndModals: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-modal-stage';
    stage.style.display = 'flex';
    stage.style.flexWrap = 'wrap';
    stage.style.gap = '20px';
    stage.style.justifyContent = 'center';
    stage.innerHTML = `
      <div class="modal-card end-card">
        <h2>${t('end.victory_title')}</h2>
        <p>${t('end.victory_detail', { name: 'Vanguard', time: '374.0 yr' })}</p>
        <div class="modal-actions end-actions">
          <button class="btn-secondary" type="button">${t('end.play_again')}</button>
        </div>
      </div>
      <div class="modal-card end-card" style="border-top-color: var(--danger)">
        <h2>${t('end.defeat_title')}</h2>
        <p>${t('end.defeat_wall')}</p>
        <div class="modal-actions end-actions">
          <button class="btn-secondary" type="button" disabled title="${t('kernel.host_only')}">${t('end.play_again')}</button>
        </div>
      </div>
      <div class="modal-card end-card" style="border-top-color: var(--danger)">
        <h2>${t('end.defeat_title')}</h2>
        <p>${t('end.defeat_hull')}</p>
        <div class="modal-actions end-actions">
          <button class="btn-secondary" type="button">${t('end.spectate')}</button>
          <button class="btn-secondary" type="button">${t('end.play_again')}</button>
        </div>
      </div>
      <div class="modal-card end-card" style="border-top-color: var(--brass)">
        <h2>${t('end.match_finished')}</h2>
        <p>${t('end.match_finished_detail')}</p>
        <div class="modal-actions end-actions">
          <button class="btn-secondary btn-quiet" type="button">${t('end.save_recording')}</button>
          <button class="btn-secondary" type="button">${t('end.play_again')}</button>
          <button class="btn-primary" type="button">${t('end.watch_replay')}</button>
        </div>
      </div>
    `;
    return stage;
  },
};

type StripMode = 'liveCiv' | 'liveMap' | 'replayPaused' | 'replayPlaying' | 'replaySeeking';

export const InspectionStrip: StoryObj<{ mode: StripMode }> = {
  args: { mode: 'replayPaused' },
  argTypes: {
    mode: { control: 'select', options: ['liveCiv', 'liveMap', 'replayPaused', 'replayPlaying', 'replaySeeking'] },
  },
  render: ({ mode }) => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const frame = document.createElement('div');
    frame.className = 'viewport';
    frame.style.height = '300px';
    frame.style.width = '100%';
    frame.style.border = '1px solid var(--line)';
    frame.style.borderRadius = '8px';

    const mount = document.createElement('div');
    mount.hidden = true;
    frame.appendChild(mount);
    stage.appendChild(frame);

    const log = document.createElement('p');
    log.className = 'inspect-desc';
    log.textContent = 'Interact with the strip — callbacks log here.';
    stage.appendChild(log);

    const controls = createInspectionControls(
      (target) => {
        log.textContent = `onTarget(${typeof target === 'number' ? target : `'${target}'`})`;
      },
      (tick) => {
        log.textContent = `onSeek(${tick})`;
      },
      () => {
        log.textContent = 'onToggle()';
      },
      mount,
    );

    const live = createMockPlayerView();
    const finished = createFinalStandings();
    switch (mode) {
      case 'liveCiv':
        controls.update(live, 1, null);
        break;
      case 'liveMap':
        controls.update(live, 'map', null);
        break;
      case 'replayPaused':
        controls.update(finished, 'map', { end: finished.tick, playing: false });
        break;
      case 'replayPlaying':
        controls.update(finished, 'map', { end: finished.tick, playing: true });
        break;
      case 'replaySeeking':
        // Thumb parked at the requested tick while the elapsed readout lags behind
        controls.update(
          { ...finished, tick: 11280, time: 188, time_years: 188 },
          'map',
          { end: finished.tick, playing: false, seeking: 20000 },
        );
        break;
    }
    return stage;
  },
};

export const ReadOnlyContextInspector: StoryObj = {
  render: () => {
    const view = createSupplyRun();
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const grid = document.createElement('div');
    grid.className = 'sb-grid';
    for (const readOnly of [false, true]) {
      const wrap = document.createElement('div');
      wrap.className = 'sb-inspector-wrap';
      const el = document.createElement('aside');
      el.className = 'context-inspector';
      renderContextInspector(el, { kind: 'contact', shipId: 1 }, view, MOCK_CATALOG);
      setPanelReadOnly(el, readOnly);
      const caption = document.createElement('p');
      caption.className = 'inspect-desc';
      caption.textContent = readOnly
        ? `${t('window.readonly_badge')} — ${t('kernel.spectator')}`
        : t('kernel.mode_local');
      wrap.append(el, caption);
      grid.appendChild(wrap);
    }

    stage.appendChild(grid);
    return stage;
  },
};

const SAMPLE_SP_COMPLETIONS: readonly SpecialProjectCompletedEvent[] = [
  {
    kind: 'special_project_completed',
    time: 142.5,
    project_kind: 'ancient_data_vault',
    reward: { kind: 'complete_tech', preferred: 'phase_folding' },
  },
  {
    kind: 'special_project_completed',
    time: 168.0,
    project_kind: 'precursor_relic',
    reward: { kind: 'grant_module', blueprint: 'phase_teleporter' },
  },
  {
    kind: 'special_project_completed',
    time: 196.2,
    project_kind: 'bio_sanctuary',
    reward: { kind: 'resources', fuel: 20, biomass: 95, mineral: 20, pop: 18 },
  },
  {
    kind: 'special_project_completed',
    time: 224.8,
    project_kind: 'solar_anomaly',
    reward: { kind: 'combo_resources_and_research', fuel: 100, biomass: 0, mineral: 25, research: 60 },
  },
  {
    kind: 'special_project_completed',
    time: 248.4,
    project_kind: 'derelict_shipyard',
    reward: { kind: 'research_progress', amount: 80 },
  },
];

export const SpecialProjectRewardPopups: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const controlsBar = document.createElement('div');
    controlsBar.style.display = 'flex';
    controlsBar.style.flexWrap = 'wrap';
    controlsBar.style.gap = '8px';
    controlsBar.style.marginBottom = '10px';

    const log = document.createElement('p');
    log.className = 'inspect-desc';
    log.textContent = 'Trigger a completion reward or drag the popup header on desktop.';

    const frame = document.createElement('div');
    frame.className = 'viewport';
    frame.style.position = 'relative';
    frame.style.height = '480px';
    frame.style.width = '100%';
    frame.style.border = '1px solid var(--line)';
    frame.style.borderRadius = '8px';
    frame.style.background = 'radial-gradient(circle at 50% 45%, #0d1d34, #050a12)';
    frame.style.overflow = 'hidden';

    const popupEl = document.createElement('section');
    popupEl.className = 'cmd-window sp-reward-popup';
    popupEl.setAttribute('role', 'dialog');
    popupEl.hidden = true;
    frame.appendChild(popupEl);

    const popup = createSpecialProjectPopup(popupEl, {
      onOpenWindow(id) {
        log.textContent = `onOpenWindow('${id}')`;
      },
    });

    const labels = ['Complete Tech', 'Grant Module', 'Resources', 'Combo', 'Research Burst'];
    SAMPLE_SP_COMPLETIONS.forEach((ev, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-secondary';
      btn.textContent = labels[idx] ?? ev.project_kind;
      btn.addEventListener('click', () => {
        popup.dismissAll();
        popup.show(ev, MOCK_CATALOG);
      });
      controlsBar.appendChild(btn);
    });

    const queueBtn = document.createElement('button');
    queueBtn.type = 'button';
    queueBtn.className = 'btn-secondary';
    queueBtn.textContent = 'Queue 2';
    queueBtn.addEventListener('click', () => {
      popup.dismissAll();
      popup.show(SAMPLE_SP_COMPLETIONS[1]!, MOCK_CATALOG);
      popup.show(SAMPLE_SP_COMPLETIONS[0]!, MOCK_CATALOG);
    });
    controlsBar.appendChild(queueBtn);

    popup.show(SAMPLE_SP_COMPLETIONS[0]!, MOCK_CATALOG);

    const gallery = document.createElement('div');
    gallery.style.display = 'flex';
    gallery.style.flexWrap = 'wrap';
    gallery.style.gap = '18px';
    gallery.style.marginTop = '18px';
    gallery.style.alignItems = 'flex-start';

    for (const [idx, ev] of SAMPLE_SP_COMPLETIONS.entries()) {
      const spec = MOCK_CATALOG.special_projects.find((item) => item.id === ev.project_kind);
      const accent = spec?.queue === 'manufacture' ? '#f2b66d' : '#c084fc';
      const card = document.createElement('section');
      card.className = 'cmd-window sp-reward-popup is-static';
      card.style.setProperty('--win-accent', accent);
      card.innerHTML = renderSpecialProjectPopupHtml(ev, MOCK_CATALOG, idx === 0 ? 1 : 0);
      gallery.appendChild(card);
    }

    stage.append(controlsBar, frame, log, gallery);
    return stage;
  },
};

export const ActiveAbilityBar: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const makeFrame = (
      id: string,
      abilities: readonly ActiveAbilityState[],
      initialMode: AbilityTargetMode,
    ): HTMLElement => {
      const frame = document.createElement('div');
      frame.style.position = 'relative';
      frame.style.width = '100%';
      frame.style.height = '260px';
      frame.style.border = '1px solid var(--line)';
      frame.style.borderRadius = '4px';
      frame.style.background = 'radial-gradient(circle at 50% 35%, #0c1b30, #050a12)';
      frame.style.setProperty('--dock-w', '0px');

      const banner = document.createElement('div');
      banner.className = 'ability-target-banner';
      banner.hidden = true;

      const bar = document.createElement('div');
      bar.className = 'ability-bar';
      bar.id = id;
      bar.setAttribute('role', 'toolbar');

      let mode: AbilityTargetMode = initialMode;
      const sync = () => renderAbilityControls(bar, banner, abilities, mode);
      bar.addEventListener('click', (event) => {
        const btn = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-ability]');
        if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
        const kind = btn.dataset['ability'] as ActiveAbilityKind | undefined;
        if (!kind) return;
        mode = mode === kind ? 'none' : kind;
        sync();
      });

      sync();
      frame.append(banner, bar);
      return frame;
    };

    const combatReady: readonly ActiveAbilityState[] = [
      { kind: 'teleport', hotkey: 'Q', status: 'ready', range: 1350, fuelCost: 14, cooldownRemaining: 0, cooldownTotal: 12, duration: 0 },
      { kind: 'blackhole', hotkey: 'E', status: 'cooldown', range: 640, fuelCost: 28, cooldownRemaining: 7.4, cooldownTotal: 22, duration: 4 },
      { kind: 'torpedo', hotkey: 'M', status: 'ready', range: 240, fuelCost: 2, cooldownRemaining: 0, cooldownTotal: 9, duration: 0 },
    ];

    const blockedStates: readonly ActiveAbilityState[] = [
      { kind: 'teleport', hotkey: 'Q', status: 'no_fuel', range: 1350, fuelCost: 14, cooldownRemaining: 0, cooldownTotal: 12, duration: 0 },
      { kind: 'blackhole', hotkey: 'E', status: 'staffing', range: 640, fuelCost: 28, cooldownRemaining: 0, cooldownTotal: 22, duration: 4 },
      { kind: 'torpedo', hotkey: 'M', status: 'disabled', range: 240, fuelCost: 2, cooldownRemaining: 0, cooldownTotal: 9, duration: 0 },
    ];

    stage.append(
      makeFrame('sb-ab-live', combatReady, 'none'),
      makeFrame('sb-ab-blocked', blockedStates, 'none'),
    );
    return stage;
  },
};
