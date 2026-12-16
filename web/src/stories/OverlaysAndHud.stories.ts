import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { ChartSelection } from '../protocol.ts';
import { createAlertTray } from '../ui/alerts.ts';
import { ti } from '../ui/icons.ts';
import { createInspectionControls } from '../ui/inspectionControls.ts';
import {
  formatSigned,
  renderContextInspector,
  renderGuideResourcesHtml,
  renderMissionBriefing,
  setPanelReadOnly,
} from '../ui/panels.ts';
import {
  createFinalStandings,
  createGateApproach,
  createMockPlayerView,
  createSupplyRun,
  MOCK_CATALOG,
  MOCK_REMOTE_SESSION,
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
              <button class="clock-speed-btn ${v.critical ? 'is-slow' : ''}" type="button" ${guest ? `disabled title="${t('kernel.host_only')}"` : ''}>${v.critical ? '0.5×' : '1×'}</button>
              <button class="clock-pause-btn" type="button" ${guest ? `disabled title="${t('kernel.host_only')}"` : ''}>
                ${ti(v.phase === 'paused' ? 'player-play' : 'player-pause', { size: 13 })}
              </button>
            </div>
            <button class="pill-button icon-pill-btn guide-btn" type="button" title="${t('guide.button')}">${ti('help-circle', { size: 14 })}</button>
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
      { kind: 'none' },
      { kind: 'star', starId: 0 },
      { kind: 'star', starId: 1 },
      { kind: 'planet', planetId: 0 },
      { kind: 'gate', gateId: 0 },
      { kind: 'gate', gateId: 1 },
      { kind: 'gate', gateId: 2 },
      { kind: 'gate', gateId: 3 },
      { kind: 'contact', shipId: 1 },
      { kind: 'debris', debrisId: 300 },
    ];

    for (const sel of selections) {
      const wrap = document.createElement('div');
      wrap.className = 'sb-inspector-wrap';
      const el = document.createElement('aside');
      el.className = 'context-inspector';
      if (sel.kind === 'none') renderMissionBriefing(el, view);
      else renderContextInspector(el, sel, view, MOCK_CATALOG);
      wrap.appendChild(el);
      grid.appendChild(wrap);
    }

    stage.appendChild(grid);
    return stage;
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

export const SessionSetupModal: StoryObj<{ status: 'ready' | 'disconnected' | 'retryFailed' }> = {
  args: { status: 'ready' },
  argTypes: { status: { control: 'radio', options: ['ready', 'disconnected', 'retryFailed'] } },
  render: ({ status }) => {
    const retry = status !== 'ready';
    const stage = document.createElement('div');
    stage.className = 'sb-modal-stage';
    stage.innerHTML = `
      <div class="modal-card session-card">
        <h2>${t('kernel.connect_title')}</h2>
        <div class="form-grid">
          <label class="field">
            <span>${t('kernel.mode_local')}</span>
            <select>
              <option value="wasm">${t('kernel.mode_local')}</option>
              <option value="remote" selected>${t('kernel.mode_remote')}</option>
            </select>
          </label>
          <label class="field">
            <span>${t('kernel.server_url')}</span>
            <input type="text" value="${MOCK_REMOTE_SESSION.url}" />
          </label>
          <div class="form-section-head">${t('kernel.section_role')}</div>
          <label class="field field-check">
            <input type="checkbox" />
            <span class="check-copy">
              <span class="check-title">${t('kernel.spectator')}</span>
              <small>${t('kernel.spectator_hint')}</small>
            </span>
          </label>
          <label class="field">
            <span>${t('kernel.open_recording')}</span>
            <input type="file" accept=".vvrec,.json,application/json" />
            <small class="field-hint">${t('kernel.recording_hint')}</small>
          </label>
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
              <span>${t('kernel.ai_count')}</span>
              <input type="number" min="1" max="30" value="12" />
            </label>
            <label class="field">
              <span>${t('kernel.seed')}</span>
              <input type="number" min="1" max="9999999" value="42071" />
            </label>
          </div>
          <div class="form-section-head">${t('kernel.section_galaxy')}</div>
          <div class="field-row-2">
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.map_size')}</span>
                <strong class="mono-val">5600 km</strong>
              </span>
              <input class="range-input" type="range" min="3200" max="12000" step="400" value="5600" />
            </label>
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.years_per_sec')}</span>
                <strong class="mono-val">0.5 yr/s</strong>
              </span>
              <input type="number" min="0.1" max="8" step="0.1" value="0.5" />
            </label>
          </div>
          <div class="field-row-2">
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.star_density')}</span>
                <strong class="mono-val">1.0×</strong>
              </span>
              <input class="range-input" type="range" min="0.4" max="2.5" step="0.1" value="1.0" />
            </label>
            <label class="field">
              <span class="field-head">
                <span>${t('kernel.planet_rarity')}</span>
                <strong class="mono-val">1.0× (${t('kernel.rarity_normal')})</strong>
              </span>
              <input class="range-input" type="range" min="0.4" max="2.5" step="0.1" value="1.0" />
            </label>
          </div>
          <div class="field-row-3">
            <label class="field">
              <span>${t('kernel.pulsar_count')}</span>
              <input type="number" min="0" max="8" value="3" />
            </label>
            <label class="field">
              <span>${t('kernel.gate_count')}</span>
              <input type="number" min="1" max="8" value="1" />
            </label>
            <label class="field">
              <span>${t('kernel.wall_speed')}</span>
              <input type="number" min="0" max="30" step="0.5" value="8.5" />
            </label>
          </div>
          ${retry ? `<p class="form-error" role="alert">${t(status === 'disconnected' ? 'kernel.disconnected' : 'kernel.remote_error')} ${t('kernel.rejoin_note')}</p>` : ''}
        </div>
        <div class="modal-actions modal-actions-split">
          <button class="btn-secondary" type="button">${t('kernel.reset_defaults')}</button>
          <div class="modal-actions-right">
            <button class="btn-secondary" type="button">${t('kernel.cancel')}</button>
            <button class="btn-primary" type="button">${t(retry ? 'kernel.retry_join' : 'kernel.join')}</button>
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
