import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { ChartSelection } from '../protocol.ts';
import { formatSigned, renderContextInspector } from '../ui/panels.ts';
import { createMockPlayerView } from './fixtures.ts';

const meta: Meta = {
  title: 'UI/HUD & Overlays',
};

export default meta;

export const MastheadStates: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    const variants = [
      { phase: 'running', status: t('status.running'), clock: '03:08', wall: `${t('status.wall_closing')} (1840 km)`, alert: false, civs: t('status.civs_alive', { alive: 5, total: 6 }) },
      { phase: 'paused', status: t('status.paused'), clock: '05:42', wall: `${t('status.wall_closing')} (210 km)`, alert: true, civs: t('status.civs_alive', { alive: 3, total: 6 }) },
    ];

    for (const v of variants) {
      const wrap = document.createElement('div');
      wrap.className = 'sb-wide-frame';
      wrap.innerHTML = `
        <header class="masthead">
          <div class="brand">
            <img src="./vector-void.svg" alt="" width="34" height="34" />
            <h1>${t('app.title')}</h1>
            <span class="brand-context">${t('app.subtitle')}</span>
          </div>
          <div class="masthead-meta">
            <div class="status-pill" data-phase="${v.phase}">
              <span class="status-lamp"></span><span>${v.status}</span>
            </div>
            <span class="meta-readout">${v.clock}</span>
            <span class="meta-readout wall-pill ${v.alert ? 'is-alert' : ''}">${v.wall}</span>
            <span class="meta-readout">${v.civs}</span>
          </div>
          <div class="masthead-actions">
            <button class="pill-button" type="button">${t('kernel.local')}</button>
            <button class="pill-button" type="button">EN</button>
            <button class="icon-button" type="button">
              <svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" /></svg>
            </button>
          </div>
        </header>
      `;
      stage.appendChild(wrap);
    }

    return stage;
  },
};

export const TelemetryBar: StoryObj = {
  render: () => {
    const stage = document.createElement('div');
    stage.className = 'sb-stage';

    for (const critical of [false, true]) {
      const view = createMockPlayerView({ criticalHull: critical, lowFuel: critical });
      const s = view.self_ship;
      const hullPct = Math.round((s.hp / s.max_hp) * 100);
      const wrap = document.createElement('div');
      wrap.className = 'sb-wide-frame';
      wrap.innerHTML = `
        <footer class="telemetry">
          <div class="tel-item">
            <div class="tel-label">${t('telemetry.hull')}</div>
            <div class="tel-val"><span>${Math.round(s.hp)}</span><span class="tel-sub">/${s.max_hp}</span></div>
            <div class="tel-bar hull ${hullPct < 35 ? 'is-low' : ''}"><span style="width:${hullPct}%"></span></div>
          </div>
          <div class="tel-item">
            <div class="tel-label">${t('telemetry.speed')}</div>
            <div class="tel-val"><span>${Math.round(Math.hypot(s.vel.x, s.vel.y))}</span><span class="tel-sub">km/s</span></div>
            <div class="tel-bar cyan"><span style="width:${Math.round(s.engine_power * 100)}%"></span></div>
          </div>
          <div class="tel-item">
            <div class="tel-label"><span>${t('telemetry.fuel')}</span><span class="rate-num ${s.rates.fuel_net >= 0 ? 'pos' : 'neg'}">${formatSigned(s.rates.fuel_net)}/s</span></div>
            <div class="tel-val"><span>${s.resources.fuel}</span><span class="tel-sub">/${s.caps.fuel}</span></div>
            <div class="tel-bar amber"><span style="width:${Math.round((s.resources.fuel / s.caps.fuel) * 100)}%"></span></div>
          </div>
          <div class="tel-item">
            <div class="tel-label"><span>${t('telemetry.biomass')}</span><span class="rate-num ${s.rates.biomass_net >= 0 ? 'pos' : 'neg'}">${formatSigned(s.rates.biomass_net)}/s</span></div>
            <div class="tel-val"><span>${s.resources.biomass}</span><span class="tel-sub">/${s.caps.biomass}</span></div>
            <div class="tel-bar bio"><span style="width:${Math.round((s.resources.biomass / s.caps.biomass) * 100)}%"></span></div>
          </div>
          <div class="tel-item">
            <div class="tel-label"><span>${t('telemetry.mineral')}</span><span class="rate-num pos">${formatSigned(s.rates.mineral_net)}/s</span></div>
            <div class="tel-val"><span>${s.resources.mineral}</span><span class="tel-sub">/${s.caps.mineral}</span></div>
            <div class="tel-bar min"><span style="width:${Math.round((s.resources.mineral / s.caps.mineral) * 100)}%"></span></div>
          </div>
          <div class="tel-item">
            <div class="tel-label">${t('telemetry.pop')}</div>
            <div class="tel-val"><span>${Math.round(s.rates.active_population)}</span><span class="tel-sub">/${Math.round(s.population)}</span></div>
            <div class="tel-bar pop"><span style="width:${Math.round((s.population / s.max_population) * 100)}%"></span></div>
          </div>
          <div class="tel-actions">
            <button class="cut-btn" type="button"><kbd>X</kbd><span>${t('action.cut_thrust')}</span></button>
          </div>
        </footer>
      `;
      stage.appendChild(wrap);
    }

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
