import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { ChartSelection } from '../protocol.ts';
import { createAlertTray } from '../ui/alerts.ts';
import { ti } from '../ui/icons.ts';
import { formatSigned, renderContextInspector } from '../ui/panels.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

const meta: Meta = {
  title: 'UI/HUD & Overlays',
};

export default meta;

export const TopRibbonStates: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

      const variants = [
      {
        critical: false,
        phase: 'running',
        clock: '03:08',
        wall: '1840 km',
        alert: false,
        civs: '5/6',
      },
      {
        critical: true,
        phase: 'paused',
        clock: '05:42',
        wall: '210 km',
        alert: true,
        civs: '3/6',
      },
    ];

    for (const v of variants) {
      const view = createMockPlayerView({ criticalHull: v.critical, lowFuel: v.critical });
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
              <span class="res-chip-val">${Math.round(s.rates.active_population)}</span>
              <span class="res-chip-cap">/${Math.round(s.population)}</span>
              <span class="res-chip-bar"><span style="width:${Math.round((s.population / s.max_population) * 100)}%"></span></span>
            </button>
            <button class="res-chip res-sci" type="button">
              ${ti('microscope', { size: 14 })}
              <span class="res-chip-val">+${s.rates.research_rate.toFixed(1)}/s</span>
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
              <button class="clock-pause-btn" type="button">
                ${ti(v.phase === 'paused' ? 'player-play' : 'player-pause', { size: 13 })}
              </button>
            </div>
            <button class="pill-button icon-pill-btn" type="button">${ti('server', { size: 14 })}<span class="pill-btn-text">${t('kernel.local')}</span></button>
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

    const base = createMockPlayerView({ lowFuel: true, criticalHull: true, pulsarBoost: true });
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
    const view = createMockPlayerView();
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const grid = document.createElement('div');
    grid.className = 'sb-grid';

    const selections: ChartSelection[] = [
      { kind: 'star', starId: 0 },
      { kind: 'star', starId: 1 },
      { kind: 'planet', planetId: 0 },
      { kind: 'gate', gateId: 0 },
      { kind: 'gate', gateId: 1 },
      { kind: 'gate', gateId: 2 },
      { kind: 'contact', shipId: 1 },
      { kind: 'debris', debrisId: 300 },
    ];

    for (const sel of selections) {
      const wrap = document.createElement('div');
      wrap.className = 'sb-inspector-wrap';
      const el = document.createElement('aside');
      el.className = 'context-inspector';
      renderContextInspector(el, sel, view);
      wrap.appendChild(el);
      grid.appendChild(wrap);
    }

    stage.appendChild(grid);
    return stage;
  },
};

export const SessionSetupModal: StoryObj = {
  render: () => {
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
            <input type="text" value="ws://localhost:8787/ws" />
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
              <input type="number" min="1" max="7" value="5" />
            </label>
            <label class="field">
              <span>${t('kernel.seed')}</span>
              <input type="number" min="1" max="999999" value="42071" />
            </label>
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn-secondary" type="button">${t('kernel.cancel')}</button>
          <button class="btn-primary" type="button">${t('kernel.launch')}</button>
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
      <div class="modal-card">
        <h2>${t('end.victory_title')}</h2>
        <p>${t('end.victory_detail', { name: 'Vanguard', time: '06:14' })}</p>
        <button class="btn-primary" type="button">${t('end.play_again')}</button>
      </div>
      <div class="modal-card" style="border-top-color: var(--danger)">
        <h2>${t('end.defeat_title')}</h2>
        <p>${t('end.defeat_wall')}</p>
        <button class="btn-primary" type="button">${t('end.play_again')}</button>
      </div>
    `;
    return stage;
  },
};
