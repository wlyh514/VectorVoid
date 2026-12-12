import type { Meta, StoryObj } from '@storybook/html-vite';
import { t } from '../i18n/index.ts';
import type { Command, PlayerView } from '../protocol.ts';
import { bindPanelActions, renderDrawerPanel, type DrawerTab } from '../ui/panels.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

interface DrawerStoryArgs {
  tab: DrawerTab;
  biomassDepleted: boolean;
  lowFuel: boolean;
  pulsarBoost: boolean;
}

function applyMockCommand(view: PlayerView, cmd: Command): PlayerView {
  const s = view.self_ship;
  if (cmd.type === 'set_active_pop_ratio') {
    const activePop = s.population * cmd.ratio;
    const activeSlots = s.slots.filter((sl) => sl.state === 'active' && sl.enabled).length || 1;
    return {
      ...view,
      self_ship: {
        ...s,
        active_ratio: cmd.ratio,
        biomass_depleted: cmd.ratio === 0 && s.resources.biomass <= 0,
        rates: { ...s.rates, active_population: activePop, workers_per_slot: activePop / activeSlots },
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

function createDrawerStory(args: DrawerStoryArgs): HTMLElement {
  let state = createMockPlayerView({
    biomassDepleted: args.biomassDepleted,
    lowFuel: args.lowFuel,
    pulsarBoost: args.pulsarBoost,
  });
  let currentTab: DrawerTab = args.tab;
  let selectedSlot: number | null = 10;

  const stage = document.createElement('div');
  stage.className = 'sb-stage';

  const frame = document.createElement('aside');
  frame.className = 'sb-drawer-frame command-drawer';
  frame.style.position = 'static';
  frame.style.transform = 'none';

  const tabsNav = document.createElement('nav');
  tabsNav.className = 'drawer-tabs';
  const tabs: DrawerTab[] = ['ship', 'tech', 'nav', 'combat', 'log'];
  const tabBtns = new Map<DrawerTab, HTMLButtonElement>();

  for (const tb of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tab-btn ${tb === currentTab ? 'is-active' : ''}`;
    btn.dataset['tab'] = tb;
    btn.textContent = t(`tab.${tb}`);
    btn.addEventListener('click', () => {
      currentTab = tb;
      for (const [k, b] of tabBtns) b.classList.toggle('is-active', k === currentTab);
      rerender();
    });
    tabBtns.set(tb, btn);
    tabsNav.appendChild(btn);
  }

  const body = document.createElement('div');
  body.className = 'drawer-body';

  frame.append(tabsNav, body);
  stage.appendChild(frame);

  const rerender = () => {
    renderDrawerPanel(body, currentTab, state, MOCK_CATALOG, selectedSlot);
  };

  bindPanelActions(body, () => state, {
    send(cmd) {
      state = applyMockCommand(state, cmd);
      rerender();
    },
    selectSlot(idx) {
      selectedSlot = idx;
      rerender();
    },
    getSelectedSlot: () => selectedSlot,
    clearSelection() {},
  });

  rerender();
  return stage;
}

const meta: Meta<DrawerStoryArgs> = {
  title: 'UI/Command Deck',
  argTypes: {
    tab: { control: 'select', options: ['ship', 'tech', 'nav', 'combat', 'log'] },
    biomassDepleted: { control: 'boolean' },
    lowFuel: { control: 'boolean' },
    pulsarBoost: { control: 'boolean' },
  },
  args: {
    tab: 'ship',
    biomassDepleted: false,
    lowFuel: false,
    pulsarBoost: true,
  },
  render: (args) => createDrawerStory(args),
};

export default meta;
type Story = StoryObj<DrawerStoryArgs>;

export const ShipTab: Story = { args: { tab: 'ship' } };
export const ShipBiomassDepleted: Story = { args: { tab: 'ship', biomassDepleted: true } };
export const TechTab: Story = { args: { tab: 'tech', pulsarBoost: true } };
export const NavTab: Story = { args: { tab: 'nav' } };
export const NavLowFuelWarning: Story = { args: { tab: 'nav', lowFuel: true } };
export const CombatTab: Story = { args: { tab: 'combat' } };
export const LogTab: Story = { args: { tab: 'log' } };
