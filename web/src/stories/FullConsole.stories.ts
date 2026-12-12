import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { ChartSelection } from '../protocol.ts';
import { createStarChart } from '../render/chart.ts';
import {
  bindPanelActions,
  formatSigned,
  renderContextInspector,
  renderDrawerPanel,
  type DrawerTab,
} from '../ui/panels.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

interface ConsoleStoryArgs {
  initialTab: DrawerTab;
  galaxyOverview: boolean;
  showVectors: boolean;
  mobileDrawerOpen: boolean;
}

const meta: Meta<ConsoleStoryArgs> = {
  title: 'Screens/Full Console',
  argTypes: {
    initialTab: { control: 'select', options: ['ship', 'tech', 'nav', 'combat', 'log'] },
    galaxyOverview: { control: 'boolean' },
    showVectors: { control: 'boolean' },
    mobileDrawerOpen: { control: 'boolean' },
  },
  args: {
    initialTab: 'ship',
    galaxyOverview: false,
    showVectors: false,
    mobileDrawerOpen: false,
  },
  render: (args) => {
    const view = createMockPlayerView();
    const s = view.self_ship;
    let activeTab: DrawerTab = args.initialTab;
    let selectedSlot: number | null = null;
    let selection: ChartSelection = { kind: 'gate', gateId: 0 };

    const root = document.createElement('div');
    root.className = 'sb-full-console';

    root.innerHTML = `
      <header class="masthead">
        <div class="brand">
          <img src="./vector-void.svg" alt="" width="34" height="34" />
          <h1>${t('app.title')}</h1>
          <span class="brand-context">${t('app.subtitle')}</span>
        </div>
        <div class="masthead-meta">
          <div class="status-pill" data-phase="running"><span class="status-lamp"></span><span>${t('status.running')}</span></div>
          <span class="meta-readout">03:08</span>
          <span class="meta-readout wall-pill">${t('status.wall_closing')} (2340 km)</span>
          <span class="meta-readout">${t('status.civs_alive', { alive: 5, total: 6 })}</span>
        </div>
        <div class="masthead-actions">
          <button class="pill-button" type="button">${t('kernel.local')}</button>
          <button class="pill-button" type="button">EN</button>
          <button class="icon-button" type="button"><svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" /></svg></button>
          <button class="icon-button drawer-toggle-btn" type="button" data-role="toggle-drawer"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg></button>
        </div>
      </header>

      <main class="workspace">
        <section class="viewport">
          <canvas id="chart"></canvas>
          <div class="chart-frame"></div>
          <div class="chart-top-left">
            <div class="system-badge">
              <span class="system-dot" style="background:#b794ff"></span>
              <div>
                <div class="system-name">Vela-X Pulsar (840 km)</div>
                <div class="system-sub">${t('tech.pulsar_boost', { pct: 140 })} · Solis Opal</div>
              </div>
            </div>
          </div>
          <div class="chart-tools">
            <button class="icon-button" type="button" aria-pressed="${args.showVectors}" data-role="vectors"><svg viewBox="0 0 24 24"><path d="M5 18h14m-4-4 4 4-4 4M5 18l9-12m-5 1 5-1 1 5" /></svg></button>
            <button class="icon-button" type="button" data-role="snap"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" /><path d="M12 2v4m0 12v4M2 12h4m12 0h4" /></svg></button>
            <button class="icon-button" type="button" data-role="galaxy"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2" /><circle cx="9" cy="10" r="1.5" /><circle cx="15" cy="14" r="1.5" /><circle cx="15" cy="8" r="1" /></svg></button>
            <div class="zoom-group">
              <button class="icon-button" type="button" data-role="zin"><svg viewBox="0 0 24 24"><path d="M6 12h12m-6-6v12" /></svg></button>
              <button class="icon-button" type="button" data-role="zout"><svg viewBox="0 0 24 24"><path d="M6 12h12" /></svg></button>
            </div>
          </div>
          <aside class="context-inspector" data-role="inspector"></aside>
          <div class="chart-footer">
            <span class="chart-hint">${t('chart.hint')}</span>
            <span class="coords">+1840 / -1120</span>
          </div>
        </section>

        <aside class="command-drawer ${args.mobileDrawerOpen ? 'is-open' : ''}" data-role="drawer">
          <nav class="drawer-tabs">
            ${(['ship', 'tech', 'nav', 'combat', 'log'] as const)
              .map(
                (tb) =>
                  `<button type="button" class="tab-btn ${tb === activeTab ? 'is-active' : ''}" data-tab="${tb}">${t(`tab.${tb}`)}</button>`,
              )
              .join('')}
          </nav>
          <div class="drawer-body" data-role="drawer-body"></div>
        </aside>
      </main>

      <footer class="telemetry">
        <div class="tel-item">
          <div class="tel-label">${t('telemetry.hull')}</div>
          <div class="tel-val"><span>${s.hp}</span><span class="tel-sub">/${s.max_hp}</span></div>
          <div class="tel-bar hull"><span style="width:${Math.round((s.hp / s.max_hp) * 100)}%"></span></div>
        </div>
        <div class="tel-item">
          <div class="tel-label">${t('telemetry.speed')}</div>
          <div class="tel-val"><span>77</span><span class="tel-sub">km/s</span></div>
          <div class="tel-bar cyan"><span style="width:72%"></span></div>
        </div>
        <div class="tel-item">
          <div class="tel-label"><span>${t('telemetry.fuel')}</span><span class="rate-num pos">${formatSigned(s.rates.fuel_net)}/s</span></div>
          <div class="tel-val"><span>${s.resources.fuel}</span><span class="tel-sub">/${s.caps.fuel}</span></div>
          <div class="tel-bar amber"><span style="width:66%"></span></div>
        </div>
        <div class="tel-item">
          <div class="tel-label"><span>${t('telemetry.biomass')}</span><span class="rate-num pos">${formatSigned(s.rates.biomass_net)}/s</span></div>
          <div class="tel-val"><span>${s.resources.biomass}</span><span class="tel-sub">/${s.caps.biomass}</span></div>
          <div class="tel-bar bio"><span style="width:55%"></span></div>
        </div>
        <div class="tel-item">
          <div class="tel-label"><span>${t('telemetry.mineral')}</span><span class="rate-num pos">${formatSigned(s.rates.mineral_net)}/s</span></div>
          <div class="tel-val"><span>${s.resources.mineral}</span><span class="tel-sub">/${s.caps.mineral}</span></div>
          <div class="tel-bar min"><span style="width:48%"></span></div>
        </div>
        <div class="tel-item">
          <div class="tel-label">${t('telemetry.pop')}</div>
          <div class="tel-val"><span>46</span><span class="tel-sub">/54</span></div>
          <div class="tel-bar pop"><span style="width:47%"></span></div>
        </div>
        <div class="tel-actions">
          <button class="cut-btn" type="button"><kbd>X</kbd><span>${t('action.cut_thrust')}</span></button>
        </div>
      </footer>
    `;

    const drawer = root.querySelector<HTMLElement>('[data-role="drawer"]')!;
    const drawerBody = root.querySelector<HTMLElement>('[data-role="drawer-body"]')!;
    const inspector = root.querySelector<HTMLElement>('[data-role="inspector"]')!;
    const canvas = root.querySelector<HTMLCanvasElement>('#chart')!;

    const rerenderDrawer = () => {
      renderDrawerPanel(drawerBody, activeTab, view, MOCK_CATALOG, selectedSlot);
    };

    root.querySelector<HTMLButtonElement>('[data-role="toggle-drawer"]')?.addEventListener('click', () => {
      drawer.classList.toggle('is-open');
    });

    root.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = (btn.dataset['tab'] as DrawerTab) ?? 'ship';
        root.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
        rerenderDrawer();
      });
    });

    bindPanelActions(drawerBody, () => view, {
      send() {},
      selectSlot(i) {
        selectedSlot = i;
        rerenderDrawer();
      },
      getSelectedSlot: () => selectedSlot,
      clearSelection() {},
    });

    bindPanelActions(inspector, () => view, {
      send() {},
      selectSlot() {},
      getSelectedSlot: () => selectedSlot,
      clearSelection() {
        selection = { kind: 'none' };
        renderContextInspector(inspector, selection, view);
      },
    });

    rerenderDrawer();
    renderContextInspector(inspector, selection, view);

    requestAnimationFrame(() => {
      const chart = createStarChart(canvas);
      const ro = new ResizeObserver(() => chart.resize());
      ro.observe(canvas);
      chart.resize();
      if (args.galaxyOverview) chart.setGalaxyOverview(MOCK_CATALOG.map_half_size);
      else chart.centerOnShip();

      let showVec = args.showVectors;
      root.querySelector('[data-role="vectors"]')?.addEventListener('click', (e) => {
        showVec = !showVec;
        (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(showVec));
      });
      root.querySelector('[data-role="snap"]')?.addEventListener('click', () => chart.centerOnShip());
      root.querySelector('[data-role="galaxy"]')?.addEventListener('click', () =>
        chart.setGalaxyOverview(MOCK_CATALOG.map_half_size),
      );
      root.querySelector('[data-role="zin"]')?.addEventListener('click', () => chart.zoomBy(1.35));
      root.querySelector('[data-role="zout"]')?.addEventListener('click', () => chart.zoomBy(1 / 1.35));

      let rafId = 0;
      const tick = () => {
        if (!canvas.isConnected) {
          ro.disconnect();
          cancelAnimationFrame(rafId);
          return;
        }
        chart.draw(view, selection, showVec, 1 / 60);
        rafId = requestAnimationFrame(tick);
      };
      tick();
    });

    return root;
  },
};

export default meta;
type Story = StoryObj<ConsoleStoryArgs>;

export const DesktopConsole: Story = {
  args: { initialTab: 'ship', galaxyOverview: false, showVectors: false },
};

export const GalaxyOverviewMode: Story = {
  args: { initialTab: 'nav', galaxyOverview: true, showVectors: false },
};

export const CombatConsole: Story = {
  args: { initialTab: 'combat', galaxyOverview: false, showVectors: true },
};
