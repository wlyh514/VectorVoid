import type { Meta, StoryObj } from '@storybook/html-vite';
import type { ChartSelection } from '../protocol.ts';
import { createStarChart } from '../render/chart.ts';
import { renderContextInspector } from '../ui/panels.ts';
import { createMockPlayerView, MOCK_CATALOG } from './fixtures.ts';

interface ChartStoryArgs {
  overview: boolean;
  zoomScale: number;
  showVectors: boolean;
  selectedKind: ChartSelection['kind'];
}

function renderChartStory(args: ChartStoryArgs): HTMLElement {
  const view = createMockPlayerView({ incomingAttack: args.selectedKind === 'contact' });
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
      ? { kind: 'star', starId: 1 }
      : args.selectedKind === 'planet'
        ? { kind: 'planet', planetId: 0 }
        : args.selectedKind === 'gate'
          ? { kind: 'gate', gateId: 0 }
          : args.selectedKind === 'contact'
            ? { kind: 'contact', shipId: 1 }
            : args.selectedKind === 'debris'
              ? { kind: 'debris', debrisId: 300 }
              : { kind: 'none' };

  requestAnimationFrame(() => {
    const chart = createStarChart(canvas);
    chart.resize();
    if (args.overview) {
      chart.setGalaxyOverview(MOCK_CATALOG.map_half_size);
    } else {
      chart.centerOnShip();
      chart.zoomBy(args.zoomScale);
    }

    renderContextInspector(inspector, selection, view, MOCK_CATALOG);

    canvas.addEventListener('click', (e) => {
      selection = chart.hitTest(e.clientX, e.clientY, view);
      renderContextInspector(inspector, selection, view, MOCK_CATALOG);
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
      chart.draw(view, selection, args.showVectors, 1 / 60, { catalog: MOCK_CATALOG });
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
    selectedKind: {
      control: 'select',
      options: ['none', 'star', 'planet', 'gate', 'contact', 'debris'],
    },
  },
  args: {
    overview: false,
    zoomScale: 0.95,
    showVectors: false,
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
  args: { overview: false, zoomScale: 0.28, showVectors: false, selectedKind: 'none' },
};
