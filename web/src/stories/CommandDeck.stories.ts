import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { Command, PlayerView } from '../protocol.ts';
import { ti } from '../ui/icons.ts';
import {
  bindPanelActions,
  renderDrawerPanel,
  type BlueprintFilter,
  type PanelUiState,
  type ShipSubTab,
  type TechSubTab,
  type WindowId,
} from '../ui/panels.ts';
import type { ProjectionHorizon, ResourceFocus } from '../ui/resourceCharts.ts';
import { WINDOW_META, WINDOW_ORDER } from '../ui/windowManager.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

interface WindowStoryArgs {
  windowId: WindowId;
  shipSubTab: ShipSubTab;
  techSubTab: TechSubTab;
  resourceFocus: ResourceFocus;
  resourceHorizon: ProjectionHorizon;
  biomassDepleted: boolean;
  lowFuel: boolean;
  pulsarBoost: boolean;
  navMode: PlayerView['self_ship']['nav_mode'];
}

function applyMockCommand(view: PlayerView, cmd: Command): PlayerView {
  const s = view.self_ship;
  if (cmd.type === 'set_active_pop_ratio') {
    const activePop = s.population * cmd.ratio;
    const activeSlots = s.slots.filter((sl) => sl.state === 'active' && sl.enabled).length || 1;
    const bioOut = activePop * 0.042;
    return {
      ...view,
      self_ship: {
        ...s,
        active_ratio: cmd.ratio,
        biomass_depleted: cmd.ratio === 0 && s.resources.biomass <= 0,
        rates: {
          ...s.rates,
          active_population: activePop,
          workers_per_slot: activePop / activeSlots,
          biomass_net: s.rates.flows.biomass_in_planet - bioOut,
          flows: { ...s.rates.flows, biomass_out_crew: bioOut },
        },
      },
    };
  }
  if (cmd.type === 'toggle_slot') {
    const nextSlots = s.slots.map((sl, i) =>
      i === cmd.slot_index && sl.state === 'active' ? { ...sl, enabled: cmd.enabled } : sl,
    );
    return { ...view, self_ship: { ...s, slots: nextSlots } };
  }
  if (cmd.type === 'set_cruise_speed') {
    return { ...view, self_ship: { ...s, cruise_speed: cmd.speed } };
  }
  if (cmd.type === 'set_research_projects') {
    return { ...view, self_ship: { ...s, active_projects: cmd.projects } };
  }
  if (cmd.type === 'set_target_ship') {
    return { ...view, self_ship: { ...s, target_ship: cmd.target_id } };
  }
  if (cmd.type === 'set_auto_engage') {
    return { ...view, self_ship: { ...s, auto_engage: cmd.enabled } };
  }
  if (cmd.type === 'clear_route') {
    return { ...view, self_ship: { ...s, route: [], nav_mode: 'manual' } };
  }
  return view;
}

function createWindowStory(args: WindowStoryArgs): HTMLElement {
  let state = createMockPlayerView({
    biomassDepleted: args.biomassDepleted,
    lowFuel: args.lowFuel,
    pulsarBoost: args.pulsarBoost,
    navMode: args.navMode,
  });
  let currentWindow: WindowId = args.windowId;
  let uiState: PanelUiState = {
    selectedSlot: null,
    resourceFocus: args.resourceFocus,
    resourceHorizon: args.resourceHorizon,
    shipSubTab: args.shipSubTab,
    blueprintFilter: 'all',
    techSubTab: args.techSubTab,
  };

  const stage = document.createElement('div');
  stage.className = 'sb-stage';

  const row = document.createElement('div');
  row.className = 'sb-dock-preview';

  const dock = document.createElement('aside');
  dock.className = 'command-dock sb-static-dock';
  const dockNav = document.createElement('nav');
  dockNav.className = 'dock-nav';
  dock.appendChild(dockNav);

  const winFrame = document.createElement('section');
  winFrame.className = 'cmd-window sb-window-frame';

  const header = document.createElement('header');
  header.className = 'win-header';
  const body = document.createElement('div');
  body.className = 'win-body';
  winFrame.append(header, body);

  const syncHeader = () => {
    const meta = WINDOW_META[currentWindow];
    winFrame.className = `cmd-window cmd-window-${currentWindow} sb-window-frame is-focused`;
    winFrame.style.width = `min(${meta.defaultWidth}px, 100%)`;
    winFrame.style.setProperty('--win-accent', meta.color);
    header.innerHTML = `
      <div class="win-title-group">
        ${ti(meta.icon, { size: 17, color: meta.color, className: 'win-ti' })}
        <h2 class="win-title">${t(meta.titleKey)}</h2>
      </div>
    `;
  };

  const dockBtns = new Map<WindowId, HTMLButtonElement>();
  for (const id of WINDOW_ORDER) {
    const meta = WINDOW_META[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dock-btn ${id === currentWindow ? 'is-active is-focused' : ''}`;
    btn.title = `${t(meta.titleKey)} (${meta.hotkey})`;
    btn.style.setProperty('--dock-accent', meta.color);
    btn.innerHTML = `
      <span class="dock-indicator"></span>
      ${ti(meta.icon, { size: 22, color: meta.color, className: 'dock-ti' })}
      <span class="dock-hotkey">${meta.hotkey}</span>
    `;
    btn.addEventListener('click', () => {
      currentWindow = id;
      for (const [k, b] of dockBtns) {
        b.classList.toggle('is-active', k === currentWindow);
        b.classList.toggle('is-focused', k === currentWindow);
      }
      syncHeader();
      rerender();
    });
    dockBtns.set(id, btn);
    dockNav.appendChild(btn);
  }

  row.append(dock, winFrame);
  stage.appendChild(row);

  const rerender = () => {
    renderDrawerPanel(body, currentWindow, state, MOCK_CATALOG, uiState);
  };

  bindPanelActions(body, () => state, {
    send(cmd) {
      state = applyMockCommand(state, cmd);
      rerender();
    },
    selectSlot(idx) {
      uiState = { ...uiState, selectedSlot: idx };
      rerender();
    },
    getSelectedSlot: () => uiState.selectedSlot,
    clearSelection() {},
    setResourceFocus(focus) {
      uiState = { ...uiState, resourceFocus: focus };
      rerender();
    },
    setResourceHorizon(horizon) {
      uiState = { ...uiState, resourceHorizon: horizon };
      rerender();
    },
    setShipSubTab(subTab: ShipSubTab) {
      uiState = { ...uiState, shipSubTab: subTab };
      rerender();
    },
    setBlueprintFilter(filter: BlueprintFilter) {
      uiState = { ...uiState, blueprintFilter: filter };
      rerender();
    },
    setTechSubTab(subTab: TechSubTab) {
      uiState = { ...uiState, techSubTab: subTab };
      rerender();
    },
  });

  syncHeader();
  rerender();
  return stage;
}

const meta: Meta<WindowStoryArgs> = {
  title: 'UI/Command Windows',
  argTypes: {
    windowId: { control: 'select', options: ['resources', 'ship', 'tech', 'nav', 'combat', 'log'] },
    shipSubTab: { control: 'select', options: ['modules', 'factory'] },
    techSubTab: { control: 'select', options: ['research', 'completed'] },
    resourceFocus: { control: 'select', options: ['all', 'fuel', 'biomass', 'mineral', 'population'] },
    resourceHorizon: { control: 'select', options: [60, 120, 300] },
    biomassDepleted: { control: 'boolean' },
    lowFuel: { control: 'boolean' },
    pulsarBoost: { control: 'boolean' },
    navMode: { control: 'select', options: ['manual', 'autopilot', 'orbiting', 'following'] },
  },
  args: {
    windowId: 'resources',
    shipSubTab: 'modules',
    techSubTab: 'research',
    resourceFocus: 'all',
    resourceHorizon: 120,
    biomassDepleted: false,
    lowFuel: false,
    pulsarBoost: true,
    navMode: 'autopilot',
  },
  render: (args) => createWindowStory(args),
};

export default meta;
type Story = StoryObj<WindowStoryArgs>;

export const ResourcesOverview: Story = { args: { windowId: 'resources', resourceFocus: 'all' } };
export const ResourcesFuelDeficit: Story = {
  args: { windowId: 'resources', resourceFocus: 'fuel', lowFuel: true, resourceHorizon: 60 },
};
export const ResourcesBiomassFocus: Story = {
  args: { windowId: 'resources', resourceFocus: 'biomass', resourceHorizon: 120 },
};
export const ShipWindow: Story = { args: { windowId: 'ship', shipSubTab: 'modules' } };
export const ShipBuildQueue: Story = { args: { windowId: 'ship', shipSubTab: 'factory' } };
export const ShipBiomassDepleted: Story = { args: { windowId: 'ship', shipSubTab: 'modules', biomassDepleted: true } };
export const TechWindow: Story = { args: { windowId: 'tech', techSubTab: 'research', pulsarBoost: true } };
export const TechCompletedTab: Story = { args: { windowId: 'tech', techSubTab: 'completed', pulsarBoost: false } };
export const NavWindow: Story = { args: { windowId: 'nav' } };
export const NavOrbitLocked: Story = { args: { windowId: 'nav', navMode: 'orbiting' } };
export const NavLowFuelWarning: Story = { args: { windowId: 'nav', lowFuel: true } };
export const CombatWindow: Story = { args: { windowId: 'combat' } };
export const LogWindow: Story = { args: { windowId: 'log' } };
