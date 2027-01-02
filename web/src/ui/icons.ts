import alertTriangleSvg from '@tabler/icons/filled/alert-triangle.svg?raw';
import apertureSvg from '@tabler/icons/filled/aperture.svg?raw';
import arrowGuideSvg from '@tabler/icons/filled/arrow-guide.svg?raw';
import atom2Svg from '@tabler/icons/filled/atom-2.svg?raw';
import barrierBlockSvg from '@tabler/icons/filled/barrier-block.svg?raw';
import boltSvg from '@tabler/icons/filled/bolt.svg?raw';
import boxSvg from '@tabler/icons/filled/box.svg?raw';
import chartPieSvg from '@tabler/icons/filled/chart-pie.svg?raw';
import circleCheckSvg from '@tabler/icons/filled/circle-check.svg?raw';
import circleMinusSvg from '@tabler/icons/filled/circle-minus.svg?raw';
import circlePlusSvg from '@tabler/icons/filled/circle-plus.svg?raw';
import circleXSvg from '@tabler/icons/filled/circle-x.svg?raw';
import clockSvg from '@tabler/icons/filled/clock.svg?raw';
import compassSvg from '@tabler/icons/filled/compass.svg?raw';
import diamondSvg from '@tabler/icons/filled/diamond.svg?raw';
import directionArrowsSvg from '@tabler/icons/filled/direction-arrows.svg?raw';
import engineSvg from '@tabler/icons/filled/engine.svg?raw';
import eyeSvg from '@tabler/icons/filled/eye.svg?raw';
import flagSvg from '@tabler/icons/filled/flag.svg?raw';
import flameSvg from '@tabler/icons/filled/flame.svg?raw';
import flask2Svg from '@tabler/icons/filled/flask-2.svg?raw';
import gaugeSvg from '@tabler/icons/filled/gauge.svg?raw';
import helpCircleSvg from '@tabler/icons/filled/help-circle.svg?raw';
import home2Svg from '@tabler/icons/filled/home-2.svg?raw';
import leafSvg from '@tabler/icons/filled/leaf.svg?raw';
import lockSvg from '@tabler/icons/filled/lock.svg?raw';
import mapPinSvg from '@tabler/icons/filled/map-pin.svg?raw';
import mapSvg from '@tabler/icons/filled/map.svg?raw';
import messageLanguageSvg from '@tabler/icons/filled/message-language.svg?raw';
import microscopeSvg from '@tabler/icons/filled/microscope.svg?raw';
import navigationSvg from '@tabler/icons/filled/navigation.svg?raw';
import packageSvg from '@tabler/icons/filled/package.svg?raw';
import pinSvg from '@tabler/icons/filled/pin.svg?raw';
import pinnedSvg from '@tabler/icons/filled/pinned.svg?raw';
import playerEjectSvg from '@tabler/icons/filled/player-eject.svg?raw';
import playerPauseSvg from '@tabler/icons/filled/player-pause.svg?raw';
import playerPlaySvg from '@tabler/icons/filled/player-play.svg?raw';
import playerStopSvg from '@tabler/icons/filled/player-stop.svg?raw';
import radarSvg from '@tabler/icons/filled/radar.svg?raw';
import serverSvg from '@tabler/icons/filled/server.svg?raw';
import shieldHalfSvg from '@tabler/icons/filled/shield-half.svg?raw';
import skullSvg from '@tabler/icons/filled/skull.svg?raw';
import sparklesSvg from '@tabler/icons/filled/sparkles.svg?raw';
import sunSvg from '@tabler/icons/filled/sun.svg?raw';
import targetSvg from '@tabler/icons/filled/target.svg?raw';
import toggleLeftSvg from '@tabler/icons/filled/toggle-left.svg?raw';
import toggleRightSvg from '@tabler/icons/filled/toggle-right.svg?raw';
import toolSvg from '@tabler/icons/filled/tool.svg?raw';
import trashSvg from '@tabler/icons/filled/trash.svg?raw';
import userSvg from '@tabler/icons/filled/user.svg?raw';
import worldSvg from '@tabler/icons/filled/world.svg?raw';
import arrowBarToDownSvg from '@tabler/icons/outline/arrow-bar-to-down.svg?raw';
import arrowBarToUpSvg from '@tabler/icons/outline/arrow-bar-to-up.svg?raw';
import gripVerticalSvg from '@tabler/icons/outline/grip-vertical.svg?raw';
import recycleSvg from '@tabler/icons/outline/recycle.svg?raw';
import rocketSvg from '@tabler/icons/outline/rocket.svg?raw';

import type { FacilityKind, GameEvent, RouteStop, TechCategory } from '../protocol.ts';

const RAW_ICONS = {
  'alert-triangle': alertTriangleSvg,
  aperture: apertureSvg,
  'arrow-bar-to-down': arrowBarToDownSvg,
  'arrow-bar-to-up': arrowBarToUpSvg,
  'arrow-guide': arrowGuideSvg,
  'atom-2': atom2Svg,
  'barrier-block': barrierBlockSvg,
  bolt: boltSvg,
  box: boxSvg,
  'chart-pie': chartPieSvg,
  'circle-check': circleCheckSvg,
  'circle-minus': circleMinusSvg,
  'circle-plus': circlePlusSvg,
  'circle-x': circleXSvg,
  clock: clockSvg,
  compass: compassSvg,
  diamond: diamondSvg,
  'direction-arrows': directionArrowsSvg,
  engine: engineSvg,
  eye: eyeSvg,
  flag: flagSvg,
  flame: flameSvg,
  'flask-2': flask2Svg,
  gauge: gaugeSvg,
  'grip-vertical': gripVerticalSvg,
  'help-circle': helpCircleSvg,
  'home-2': home2Svg,
  leaf: leafSvg,
  lock: lockSvg,
  map: mapSvg,
  'map-pin': mapPinSvg,
  'message-language': messageLanguageSvg,
  microscope: microscopeSvg,
  navigation: navigationSvg,
  package: packageSvg,
  pin: pinSvg,
  pinned: pinnedSvg,
  'player-eject': playerEjectSvg,
  'player-pause': playerPauseSvg,
  'player-play': playerPlaySvg,
  'player-stop': playerStopSvg,
  radar: radarSvg,
  recycle: recycleSvg,
  rocket: rocketSvg,
  server: serverSvg,
  'shield-half': shieldHalfSvg,
  skull: skullSvg,
  sparkles: sparklesSvg,
  sun: sunSvg,
  target: targetSvg,
  'toggle-left': toggleLeftSvg,
  'toggle-right': toggleRightSvg,
  tool: toolSvg,
  trash: trashSvg,
  user: userSvg,
  world: worldSvg,
} as const;

export type TablerIconName = keyof typeof RAW_ICONS;

export const ICON_COLORS: Record<TablerIconName, string> = {
  'alert-triangle': '#ef6c72',
  aperture: '#c8a25a',
  'arrow-bar-to-down': '#8fb7db',
  'arrow-bar-to-up': '#8fb7db',
  'arrow-guide': '#4fd1c5',
  'atom-2': '#b38cf7',
  'barrier-block': '#f2b66d',
  bolt: '#ef6c72',
  box: '#c8a25a',
  'chart-pie': '#e6b85c',
  'circle-check': '#5ce0a0',
  'circle-minus': '#8fb7db',
  'circle-plus': '#8fb7db',
  'circle-x': '#ef6c72',
  clock: '#849bb5',
  compass: '#60b8ff',
  diamond: '#df9b74',
  'direction-arrows': '#b38cf7',
  engine: '#4fd1c5',
  eye: '#60b8ff',
  flag: '#4fd1c5',
  flame: '#f2b66d',
  'flask-2': '#4fd1c5',
  gauge: '#4fd1c5',
  'grip-vertical': '#849bb5',
  'help-circle': '#8fb7db',
  'home-2': '#5ce0a0',
  leaf: '#5ce0a0',
  lock: '#f2b66d',
  map: '#c8a25a',
  'map-pin': '#60b8ff',
  'message-language': '#c8a25a',
  microscope: '#4fd1c5',
  navigation: '#4fd1c5',
  package: '#df9b74',
  pin: '#849bb5',
  pinned: '#4fd1c5',
  'player-eject': '#f2b66d',
  'player-pause': '#e6b85c',
  'player-play': '#5ce0a0',
  'player-stop': '#ef6c72',
  radar: '#4fd1c5',
  recycle: '#f2b66d',
  rocket: '#f28c6d',
  server: '#4fd1c5',
  'shield-half': '#5ce0a0',
  skull: '#ef6c72',
  sparkles: '#b38cf7',
  sun: '#f2b66d',
  target: '#ef6c72',
  'toggle-left': '#68809b',
  'toggle-right': '#5ce0a0',
  tool: '#df9b74',
  trash: '#ef6c72',
  user: '#b38cf7',
  world: '#f2b66d',
};

const cleanedCache = new Map<TablerIconName, string>();
const pathStringsCache = new Map<TablerIconName, readonly string[]>();

/** Extracts fillable SVG path `d` strings (in 24x24 viewBox coordinates) for Canvas 2D rendering. */
export function getIconPathStrings(name: TablerIconName): readonly string[] {
  let cached = pathStringsCache.get(name);
  if (cached !== undefined) return cached;
  const raw = RAW_ICONS[name];
  const paths: string[] = [];
  const tagRe = /<path\b([^>]*)\/>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(raw)) !== null) {
    const attrs = match[1] ?? '';
    if (/fill\s*=\s*"none"/i.test(attrs)) continue;
    const dMatch = /\bd\s*=\s*"([^"]+)"/.exec(attrs);
    if (dMatch?.[1]) paths.push(dMatch[1]);
  }
  cached = paths;
  pathStringsCache.set(name, cached);
  return cached;
}

function getCleanSvg(name: TablerIconName): string {
  let cached = cleanedCache.get(name);
  if (cached !== undefined) return cached;
  cached = RAW_ICONS[name]
    .replace(/\s+width="24"/g, '')
    .replace(/\s+height="24"/g, '')
    .replace(/\s+class="[^"]*"/g, ' class="ti-svg"')
    .trim();
  cleanedCache.set(name, cached);
  return cached;
}

export interface IconOptions {
  readonly size?: number;
  readonly color?: string;
  readonly className?: string;
  readonly title?: string;
}

/**
 * Renders a colored Tabler icon wrapped in an inline `<span class="ti">`.
 */
export function ti(name: TablerIconName, opts?: IconOptions): string {
  const size = opts?.size ?? 16;
  const color = opts?.color ?? ICON_COLORS[name];
  const cls = opts?.className ? `ti ${opts.className}` : 'ti';
  const titleAttr = opts?.title
    ? ` title="${opts.title.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`
    : '';
  const aria = opts?.title ? '' : ' aria-hidden="true"';
  return `<span class="${cls}" style="width:${size}px;height:${size}px;color:${color}"${titleAttr}${aria}>${getCleanSvg(name)}</span>`;
}

/** Hydrates all `[data-ti]` placeholder slots inside a container (e.g. static HTML chrome). */
export function hydrateTablerIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-ti]').forEach((el) => {
    const name = el.dataset['ti'] as TablerIconName | undefined;
    if (!name || !(name in RAW_ICONS)) return;
    const size = Number(el.dataset['tiSize']) || 16;
    const color = el.dataset['tiColor'] || ICON_COLORS[name];
    el.classList.add('ti');
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    el.style.color = color;
    el.innerHTML = getCleanSvg(name);
  });
}

export function setIconSlot(el: HTMLElement, name: TablerIconName, size = 16, color?: string): void {
  const resolvedColor = color ?? ICON_COLORS[name];
  if (
    el.dataset['tiCur'] === name &&
    el.dataset['tiCurColor'] === resolvedColor &&
    el.dataset['tiCurSize'] === String(size)
  ) {
    return;
  }
  el.dataset['tiCur'] = name;
  el.dataset['tiCurColor'] = resolvedColor;
  el.dataset['tiCurSize'] = String(size);
  el.classList.add('ti');
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.color = resolvedColor;
  el.innerHTML = getCleanSvg(name);
}

export function facilityIconName(kind: FacilityKind): TablerIconName {
  switch (kind) {
    case 'research':
      return 'microscope';
    case 'artillery':
      return 'bolt';
    case 'drones':
      return 'radar';
    case 'torpedo_launcher':
      return 'rocket';
    case 'repair':
      return 'shield-half';
    case 'teleporter':
      return 'sparkles';
    case 'blackhole_generator':
      return 'atom-2';
  }
}

export function routeStopIconName(kind: RouteStop['kind']): TablerIconName {
  switch (kind) {
    case 'waypoint':
      return 'map-pin';
    case 'orbit_star':
      return 'sun';
    case 'orbit_planet':
      return 'world';
    case 'dock_gate':
      return 'aperture';
    case 'follow_ship':
      return 'target';
    case 'loot_debris':
      return 'package';
    case 'enter_wormhole':
      return 'sparkles';
  }
}

export function techCategoryIconName(cat: TechCategory): TablerIconName {
  switch (cat) {
    case 'theoretical_physics':
      return 'atom-2';
    case 'surveillance':
      return 'radar';
    case 'efficiency':
      return 'gauge';
    case 'blueprints':
      return 'tool';
    case 'extraction':
      return 'aperture';
  }
}

export function eventIconName(kind: GameEvent['kind']): TablerIconName {
  switch (kind) {
    case 'tech_completed':
      return 'microscope';
    case 'module_built':
      return 'tool';
    case 'biomass_depleted':
      return 'alert-triangle';
    case 'gate_activated':
      return 'aperture';
    case 'ship_destroyed':
      return 'skull';
    case 'ship_extracted':
      return 'sparkles';
    case 'loot_salvaged':
      return 'package';
    case 'tech_salvaged':
      return 'microscope';
    case 'module_dismantled':
      return 'recycle';
    case 'under_attack':
      return 'bolt';
    case 'wall_warning':
      return 'barrier-block';
    case 'special_project_completed':
      return 'flask-2';
  }
}
