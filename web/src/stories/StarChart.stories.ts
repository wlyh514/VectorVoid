import type { Meta, StoryObj } from '@storybook/html-vite';
import type { ChartSelection } from '../protocol.ts';
import { createStarChart } from '../render/chart.ts';
import { bindPanelActions, renderContextInspector } from '../ui/panels.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

interface ChartStoryArgs {
  overview: boolean;
  zoomScale: number;
  showVectors: boolean;
  showTraces: boolean;
  selectedKind: ChartSelection['kind'];
}

function renderChartStory(args: ChartStoryArgs): HTMLElement {
  let view = createMockPlayerView({ incomingAttack: args.selectedKind === 'contact' });
  const stage = document.createElement('div');
  stage.className = 'sb-stage';

  const frame = document.createElement('div');
  frame.className = 'sb-canvas-frame viewport';

  const canvas = document.createElement('canvas');
  canvas.id = 'chart';
  const chrome = document.createElement('div');
  chrome.className = 'chart-frame';
  const inspector = document.createElement('aside');
  inspector.className = 'context-inspector';
  inspector.hidden = true;

  frame.append(canvas, chrome, inspector);
  stage.appendChild(frame);

  let selection: ChartSelection =
    args.selectedKind === 'star'
      ? { kind: 'star', starId: 0 }
      : args.selectedKind === 'planet'
        ? { kind: 'planet', planetId: 1 }
        : args.selectedKind === 'gate'
          ? { kind: 'gate', gateId: 0 }
          : args.selectedKind === 'wormhole'
            ? { kind: 'wormhole', wormholeId: 0 }
            : args.selectedKind === 'contact'
              ? { kind: 'contact', shipId: 1 }
              : args.selectedKind === 'debris'
                ? { kind: 'debris', debrisId: 300 }
                : { kind: 'none' };

  requestAnimationFrame(() => {
    const chart = createStarChart(canvas);
    chart.resize();
    // Seed realistic historical traces (own flight path, visible rivals, and a previously observed rival now in fog).
    const traces = chart.getTraceMemory();
    traces.sync(view);
    traces.seedTrace(
      0,
      view.self_ship.name,
      view.self_ship.color,
      true,
      [[
        { x: 2420, y: -1460, time: 140 },
        { x: 2320, y: -1380, time: 150 },
        { x: 2190, y: -1310, time: 160 },
        { x: 2040, y: -1240, time: 170 },
        { x: 1930, y: -1175, time: 180 },
        { x: 1840, y: -1120, time: 188 },
      ]],
      view.tick,
    );
    traces.seedTrace(
      1,
      'Khorne Vector',
      '#f47272',
      false,
      [[
        { x: 1120, y: -1240, time: 156 },
        { x: 1240, y: -1120, time: 166 },
        { x: 1360, y: -1010, time: 178 },
        { x: 1480, y: -920, time: 188 },
      ]],
      view.tick,
    );
    traces.seedTrace(
      2,
      'Lyra Archive',
      '#b794ff',
      false,
      [[
        { x: 1420, y: -220, time: 158 },
        { x: 1340, y: -310, time: 168 },
        { x: 1260, y: -390, time: 178 },
        { x: 1190, y: -460, time: 188 },
      ]],
      view.tick,
    );
    traces.seedTrace(
      3,
      'Bastion Prime',
      '#f7be7c',
      false,
      [[
        { x: 1480, y: -560, time: 120 },
        { x: 1320, y: -510, time: 132 },
        { x: 1140, y: -460, time: 144 },
        { x: 990, y: -425, time: 156 },
      ]],
      view.tick - 1800,
    );

    if (args.overview) {
      chart.setGalaxyOverview(MOCK_CATALOG.map_half_size);
    } else {
      chart.centerOnShip();
      chart.zoomBy(args.zoomScale);
    }

    const syncInspector = () => {
      renderContextInspector(inspector, selection, view, MOCK_CATALOG);
      if (selection.kind !== 'none' && frame.clientWidth > 720) {
        const anchor = chart.getSelectionScreenAnchor(selection, view);
        if (anchor) {
          inspector.classList.add('is-anchored');
          const boxW = inspector.offsetWidth || 320;
          const boxH = inspector.offsetHeight || 160;
          const left = Math.max(14, Math.min(frame.clientWidth - boxW - 14, anchor.x - boxW / 2));
          const top = Math.max(14, Math.min(frame.clientHeight - boxH - 14, anchor.y + anchor.radius + 16));
          inspector.style.left = `${Math.round(left)}px`;
          inspector.style.top = `${Math.round(top)}px`;
          inspector.style.setProperty('--caret-x', `${Math.round(Math.max(20, Math.min(boxW - 20, anchor.x - left)))}px`);
          return;
        }
      }
      inspector.classList.remove('is-anchored');
      inspector.style.left = '';
      inspector.style.top = '';
    };

    syncInspector();

    bindPanelActions(inspector, () => view, {
      send: (cmd) => {
        if (cmd.type === 'set_debris_salvage_order') {
          view = {
            ...view,
            debris: view.debris.map((d) =>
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
          syncInspector();
        }
      },
      clearSelection: () => {
        selection = { kind: 'none' };
        syncInspector();
      },
    });

    canvas.addEventListener('click', (e) => {
      selection = chart.hitTest(e.clientX, e.clientY, view);
      syncInspector();
    });
    canvas.addEventListener('dblclick', (e) => {
      const hit = chart.hitTest(e.clientX, e.clientY, view);
      if (hit.kind !== 'wormhole') return;
      const wh = view.wormholes.find((item) => item.id === hit.wormholeId);
      const partner = wh ? view.wormholes.find((item) => item.id === wh.partner_id) : undefined;
      if (!partner) return;
      chart.focusWorldPoint(partner.pos.x, partner.pos.y);
      selection = { kind: 'wormhole', wormholeId: partner.id };
      syncInspector();
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        chart.zoomBy(Math.exp(-e.deltaY * 0.0014), e.clientX, e.clientY);
      },
      { passive: false },
    );

    let rafId = 0;
    const tick = () => {
      if (!canvas.isConnected) {
        cancelAnimationFrame(rafId);
        return;
      }
      chart.draw(view, selection, args.showVectors, 1 / 60, {
        catalog: MOCK_CATALOG,
        showTraces: args.showTraces,
      });
      if (selection.kind !== 'none' && frame.clientWidth > 720) {
        const anchor = chart.getSelectionScreenAnchor(selection, view);
        if (anchor) {
          const boxW = inspector.offsetWidth || 320;
          const boxH = inspector.offsetHeight || 160;
          const left = Math.max(14, Math.min(frame.clientWidth - boxW - 14, anchor.x - boxW / 2));
          const top = Math.max(14, Math.min(frame.clientHeight - boxH - 14, anchor.y + anchor.radius + 16));
          inspector.style.left = `${Math.round(left)}px`;
          inspector.style.top = `${Math.round(top)}px`;
          inspector.style.setProperty('--caret-x', `${Math.round(Math.max(20, Math.min(boxW - 20, anchor.x - left)))}px`);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    tick();
  });

  return stage;
}

const meta: Meta<ChartStoryArgs> = {
  title: 'Canvas/Star Chart',
  argTypes: {
    overview: { control: 'boolean' },
    zoomScale: { control: { type: 'range', min: 0.15, max: 2.0, step: 0.05 } },
    showVectors: { control: 'boolean' },
    showTraces: { control: 'boolean' },
    selectedKind: {
      control: 'select',
      options: ['none', 'star', 'planet', 'gate', 'wormhole', 'contact', 'debris'],
    },
  },
  args: {
    overview: false,
    zoomScale: 0.95,
    showVectors: false,
    showTraces: false,
    selectedKind: 'contact',
  },
  render: (args) => renderChartStory(args),
};

export default meta;
type Story = StoryObj<ChartStoryArgs>;

export const TacticalCombatAndPulsar: Story = {
  args: { overview: false, zoomScale: 0.95, showVectors: false, selectedKind: 'contact' },
};

export const CompactPlanetResourceIcons: Story = {
  args: { overview: false, zoomScale: 0.38, showVectors: false, selectedKind: 'planet' },
};

export const AccelerationVectorsOverlay: Story = {
  args: { overview: false, zoomScale: 0.95, showVectors: true, selectedKind: 'none' },
};

export const FullGalaxyOverview: Story = {
  args: { overview: true, zoomScale: 0.95, showVectors: false, selectedKind: 'gate' },
};

export const FogOfWarZones: Story = {
  args: { overview: false, zoomScale: 0.28, showVectors: false, showTraces: false, selectedKind: 'none' },
};

export const MovementTracesOverlay: Story = {
  args: { overview: false, zoomScale: 0.85, showVectors: false, showTraces: true, selectedKind: 'none' },
};

export const SpecialProjectAndSingularity: Story = {
  args: { overview: false, zoomScale: 0.72, showVectors: false, showTraces: false, selectedKind: 'planet' },
};

export const HarvestEfficiencyGauge: Story = {
  args: { overview: false, zoomScale: 0.85, showVectors: false, showTraces: false, selectedKind: 'planet' },
};

export const StarHarvestEfficiencyGauge: Story = {
  args: { overview: false, zoomScale: 0.85, showVectors: false, showTraces: false, selectedKind: 'star' },
};
