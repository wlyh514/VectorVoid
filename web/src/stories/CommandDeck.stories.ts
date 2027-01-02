import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { Command, PlayerView } from '../protocol.ts';
import { ti } from '../ui/icons.ts';
import {
  bindPanelActions,
  renderDrawerPanel,
  type BlueprintFilter,
  type PanelUiState,
  type WindowId,
} from '../ui/panels.ts';
import type { ProjectionHorizon, ResourceFocus } from '../ui/resourceCharts.ts';
import { WINDOW_META, WINDOW_ORDER } from '../ui/windowManager.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

interface WindowStoryArgs {
  windowId: WindowId;
  openingResearch?: boolean;
  specialResearch: boolean;
  resourceFocus: ResourceFocus;
  resourceHorizon: ProjectionHorizon;
  biomassDepleted: boolean;
  lowFuel: boolean;
  pulsarBoost: boolean;
  researchProgressMultiplier: number;
  navMode: PlayerView['self_ship']['nav_mode'];
  clusteredStops?: boolean;
  repairBay: boolean;
  autoEquip: boolean;
}

function recomputeMockTargets(
  slots: PlayerView['self_ship']['slots'],
  budget: number,
): { slots: PlayerView['self_ship']['slots']; targetActive: number } {
  const caps = slots.map((sl) =>
    sl.state === 'active'
      ? (MOCK_CATALOG.blueprints.find((b) => b.id === sl.module.blueprint)?.workstations ?? 5)
      : 0,
  );
  const targets = slots.map(() => 0);
  const fill = (wantMode: 'prioritized' | 'normal', rem: number): number => {
    let left = rem;
    for (let iter = 0; iter < slots.length && left > 1e-9; iter++) {
      const idxs = slots
        .map((sl, i) => (sl.state === 'active' && sl.mode === wantMode && targets[i]! + 1e-9 < caps[i]! ? i : -1))
        .filter((i) => i >= 0);
      if (idxs.length === 0) break;
      const share = left / idxs.length;
      for (const i of idxs) {
        const give = Math.min(caps[i]! - targets[i]!, share);
        targets[i] = targets[i]! + give;
        left -= give;
      }
    }
    return left;
  };
  const rem = fill('prioritized', budget);
  fill('normal', rem);
  const nextSlots = slots.map((sl, i) =>
    sl.state === 'active' ? { ...sl, target_workers: targets[i]! } : sl,
  );
  const targetActive = Math.max(0, budget);
  return { slots: nextSlots, targetActive };
}

function applyMockCommand(view: PlayerView, cmd: Command): PlayerView {
  const s = view.self_ship;
  if (cmd.type === 'set_active_pop_ratio') {
    const budget = s.population * cmd.ratio;
    const { slots, targetActive } = recomputeMockTargets(s.slots, budget);
    const bioOut = s.rates.active_population * 0.042;
    return {
      ...view,
      self_ship: {
        ...s,
        active_ratio: cmd.ratio,
        biomass_depleted: cmd.ratio === 0 && s.resources.biomass <= 0,
        slots,
        rates: {
          ...s.rates,
          target_active_population: targetActive,
          biomass_net: s.rates.flows.biomass_in_planet - bioOut,
          flows: { ...s.rates.flows, biomass_out_crew: bioOut },
        },
      },
    };
  }
  if (cmd.type === 'set_slot_mode') {
    const updated = s.slots.map((sl, i) =>
      i === cmd.slot_index && sl.state === 'active' ? { ...sl, mode: cmd.mode } : sl,
    );
    const { slots, targetActive } = recomputeMockTargets(updated, s.population * s.active_ratio);
    return {
      ...view,
      self_ship: {
        ...s,
        slots,
        rates: { ...s.rates, target_active_population: targetActive },
      },
    };
  }
  if (cmd.type === 'unequip_slot') {
    const cur = s.slots[cmd.slot_index];
    if (!cur || cur.state === 'empty' || cur.state === 'unequipping') return view;
    const spec = MOCK_CATALOG.blueprints.find((b) => b.id === cur.module.blueprint);
    const total = (spec?.equip_time ?? 6) * MOCK_CATALOG.unequip_time_ratio;
    const nextSlots = s.slots.map((sl, i) =>
      i === cmd.slot_index
        ? ({ state: 'unequipping', module: cur.module, remaining: total, total } as const)
        : sl,
    );
    return {
      ...view,
      self_ship: { ...s, slots: nextSlots },
    };
  }
  if (cmd.type === 'equip_module') {
    const item = s.inventory.find((m) => m.item_id === cmd.item_id);
    if (!item || cmd.slot_index < 0 || cmd.slot_index >= s.slots.length) return view;
    const prev = s.slots[cmd.slot_index];
    if (!prev || prev.state !== 'empty') return view;
    const spec = MOCK_CATALOG.blueprints.find((b) => b.id === item.blueprint);
    const equipTime = spec?.equip_time ?? 5;
    const nextInv = s.inventory.filter((m) => m.item_id !== cmd.item_id);
    const nextSlots = s.slots.map((sl, i) =>
      i === cmd.slot_index
        ? ({ state: 'equipping', module: item, remaining: equipTime, total: equipTime } as const)
        : sl,
    );
    return { ...view, self_ship: { ...s, slots: nextSlots, inventory: nextInv } };
  }
  if (cmd.type === 'set_auto_equip') {
    return { ...view, self_ship: { ...s, auto_equip: cmd.enabled } };
  }
  if (cmd.type === 'queue_factory') {
    if (s.factory_queue.length >= 8) return view;
    return {
      ...view,
      self_ship: { ...s, factory_queue: [...s.factory_queue, { kind: 'build', blueprint: cmd.blueprint }] },
    };
  }
  if (cmd.type === 'dismantle_module') {
    if (s.factory_queue.length >= 8) return view;
    const item = s.inventory.find((m) => m.item_id === cmd.item_id);
    if (!item) return view;
    return {
      ...view,
      self_ship: {
        ...s,
        inventory: s.inventory.filter((m) => m.item_id !== cmd.item_id),
        factory_queue: [
          ...s.factory_queue,
          { kind: 'dismantle', item_id: item.item_id, blueprint: item.blueprint },
        ],
      },
    };
  }
  if (cmd.type === 'cancel_factory_queue') {
    const removed = s.factory_queue[cmd.queue_index];
    const nextQueue = s.factory_queue.filter((_, idx) => idx !== cmd.queue_index);
    const nextInv =
      removed && removed.kind === 'dismantle'
        ? [...s.inventory, { item_id: removed.item_id, blueprint: removed.blueprint }]
        : s.inventory;
    return {
      ...view,
      self_ship: {
        ...s,
        inventory: nextInv,
        factory_queue: nextQueue,
        factory_progress: cmd.queue_index === 0 ? 0 : s.factory_progress,
      },
    };
  }
  if (cmd.type === 'set_cruise_speed') {
    return { ...view, self_ship: { ...s, cruise_speed: cmd.speed } };
  }
  if (cmd.type === 'cancel_special_project') {
    return {
      ...view,
      self_ship: { ...s, active_special_project: null, max_research_projects: 1 },
      special_projects: view.special_projects.map((p) => p.active ? { ...p, active: false } : p),
    };
  }
  if (cmd.type === 'set_research_projects' && s.max_research_projects > 0) {
    return { ...view, self_ship: { ...s, active_projects: cmd.projects.slice(0, 1) } };
  }
  if (cmd.type === 'set_target_ship') {
    return { ...view, self_ship: { ...s, target_ship: cmd.target_id, target_entity: null } };
  }
  if (cmd.type === 'set_target_entity') {
    return { ...view, self_ship: { ...s, target_ship: null, target_entity: cmd.target_id } };
  }
  if (cmd.type === 'set_auto_engage') {
    return { ...view, self_ship: { ...s, auto_engage: cmd.enabled } };
  }
  if (cmd.type === 'set_route') {
    return { ...view, self_ship: { ...s, route: cmd.stops }, route_preview: { ...view.route_preview, samples: [] } };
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
    researchProgressMultiplier: args.researchProgressMultiplier,
    navMode: args.navMode,
    repairBay: args.repairBay,
    autoEquip: args.autoEquip,
  });
  if (args.clusteredStops) {
    const preview = state.route_preview;
    state = {
      ...state,
      route_preview: {
        ...preview,
        samples: preview.samples.map(s => s.stop === 1 ? { ...s, elapsed: 13 + (s.elapsed - 9) / 4 } : s),
      },
    };
  }
  if (args.openingResearch) {
    const completed: Record<string, true> = { classical_mechanics: true, ion_injectors: true, field_theory: true };
    state = {
      ...state,
      self_ship: {
        ...state.self_ship,
        completed_tech_mask: MOCK_CATALOG.techs.reduce(
          (mask, tech, i) => completed[tech.id] ? mask | (1 << i) : mask, 0,
        ),
        tech_progress: MOCK_CATALOG.techs.map(() => 0),
        active_projects: ['quantum_theory'],
      },
    };
  }
  if (args.specialResearch) {
    state = {
      ...state,
      self_ship: { ...state.self_ship, active_projects: [], active_special_project: 400, max_research_projects: 0 },
      special_projects: state.special_projects.map((p) =>
        p.id === 400 ? { ...p, active: true, can_work: true } : p),
    };
  }
  let currentWindow: WindowId = args.windowId;
  let uiState: PanelUiState = {
    resourceFocus: args.resourceFocus,
    resourceHorizon: args.resourceHorizon,
    blueprintFilter: args.repairBay ? 'util' : 'all',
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
    btn.dataset['window'] = id;
    btn.className = `dock-btn ${id === currentWindow ? 'is-active is-focused' : ''}`;
    btn.title = meta.hotkey ? `${t(meta.titleKey)} (${meta.hotkey})` : t(meta.titleKey);
    btn.style.setProperty('--dock-accent', meta.color);
    btn.innerHTML = `
      <span class="dock-indicator"></span>
      ${ti(meta.icon, { size: 22, color: meta.color, className: 'dock-ti' })}
      ${meta.hotkey ? `<span class="dock-hotkey">${meta.hotkey}</span>` : ''}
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
    clearSelection() {},
    setResourceFocus(focus) {
      uiState = { ...uiState, resourceFocus: focus };
      rerender();
    },
    setResourceHorizon(horizon) {
      uiState = { ...uiState, resourceHorizon: horizon };
      rerender();
    },
    setBlueprintFilter(filter: BlueprintFilter) {
      uiState = { ...uiState, blueprintFilter: filter };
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
    windowId: { control: 'select', options: ['resources', 'ship', 'factory', 'tech', 'nav', 'combat'] },
    resourceFocus: { control: 'select', options: ['all', 'fuel', 'biomass', 'mineral', 'population'] },
    resourceHorizon: { control: 'select', options: [60, 120, 300] },
    biomassDepleted: { control: 'boolean' },
    lowFuel: { control: 'boolean' },
    pulsarBoost: { control: 'boolean' },
    researchProgressMultiplier: { control: { type: 'number', min: 0.1, max: 10, step: 0.1 } },
    navMode: { control: 'select', options: ['manual', 'autopilot', 'orbiting', 'following'] },
    repairBay: { control: 'boolean' },
    autoEquip: { control: 'boolean' },
  },
  args: {
    windowId: 'resources',
    specialResearch: false,
    resourceFocus: 'all',
    resourceHorizon: 120,
    biomassDepleted: false,
    lowFuel: false,
    pulsarBoost: true,
    researchProgressMultiplier: 1,
    navMode: 'autopilot',
    repairBay: false,
    autoEquip: true,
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
export const ShipWindow: Story = { args: { windowId: 'ship' } };
export const ShipRepairBay: Story = { args: { windowId: 'ship', repairBay: true } };
export const ResourcesRepairBayUpkeep: Story = {
  args: { windowId: 'resources', resourceFocus: 'fuel', repairBay: true },
};
export const FactoryRepairBay: Story = {
  args: { windowId: 'factory', repairBay: true },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
export const FactoryAfterCoreDrills: Story = { args: { windowId: 'factory' } };
export const FactoryManualEquip: Story = { args: { windowId: 'factory', autoEquip: false } };
export const FactoryMobilePanel: Story = {
  args: { windowId: 'factory' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
export const ShipBiomassDepleted: Story = { args: { windowId: 'ship', biomassDepleted: true } };
export const TechWindow: Story = { args: { windowId: 'tech', pulsarBoost: false } };
export const TechTreeOpening: Story = {
  args: { windowId: 'tech', openingResearch: true, pulsarBoost: false },
};
export const TechAcceleratedResearch: Story = {
  args: { windowId: 'tech', researchProgressMultiplier: 2, pulsarBoost: false },
};
export const TechTreeMobile: Story = {
  args: { windowId: 'tech', pulsarBoost: false },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
export const TechTreePaused: Story = { args: { windowId: 'tech', specialResearch: true } };
export const NavWindow: Story = { args: { windowId: 'nav' } };
export const NavRouteMobile: Story = {
  args: { windowId: 'nav' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
export const NavClusteredStops: Story = {
  args: { windowId: 'nav', clusteredStops: true },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
export const NavOrbitLocked: Story = { args: { windowId: 'nav', navMode: 'orbiting' } };
export const NavLowFuelWarning: Story = { args: { windowId: 'nav', lowFuel: true } };
export const CombatWindow: Story = { args: { windowId: 'combat' } };
