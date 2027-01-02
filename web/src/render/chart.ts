import { aimVector, type ActiveAbilityKind } from '../abilities.ts';
import { gateActivationPercent } from '../gateActivation.ts';
import {
  BODY_LOOKS,
  makeGlow,
  makeSkyStars,
  paintCorona,
  paintPlasma,
  paintRings,
  paintSky,
  paintSphere,
  TAU,
  type SkyStar,
} from './art.ts';
import {
  canStepZoomLevel,
  computeGalaxyOverviewZoom,
  computeZoomSteps,
  DEFAULT_SYSTEM_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  stepZoomLevel,
} from './chartGestures.ts';
import {
  circleIntersectsViewport,
  createFogOfWarRenderer,
  DUST_LV1_MULT,
  wormholeVisionRadius,
  type FogState,
} from './fogOfWar.ts';
import { MovementTraceMemory, paintMovementTraces } from './movementTrace.ts';
import { ClippedPath } from './clippedPath.ts';
import { t } from '../i18n/index.ts';
import type {
  ChartSelection,
  ContactShipView,
  DustCloud,
  NonCivEntityView,
  PlanetKind,
  PlayerView,
  SpecialProjectView,
  StarStyle,
  StaticCatalog,
  Vec2,
  ViewHistory,
} from '../protocol.ts';
import { formatDurationYears, formatSpeedPerYear } from '../ui/timeFormat.ts';
import {
  getIconPathStrings,
  ICON_COLORS,
  type TablerIconName,
} from '../ui/icons.ts';

const THRUST_DRAG_RANGE = 110;
const PLANET_ICON_ZOOM_THRESHOLD = 0.22;

interface MapResourceIcon {
  readonly icon: TablerIconName;
  readonly color: string;
}

const STAR_FUEL_ICONS: readonly MapResourceIcon[] = [
  { icon: 'flame', color: ICON_COLORS.flame },
];
const STAR_PULSAR_ICONS: readonly MapResourceIcon[] = [
  { icon: 'microscope', color: ICON_COLORS.microscope },
  { icon: 'flame', color: ICON_COLORS.flame },
];
const SPECIAL_PROJECT_IDLE_ICON: MapResourceIcon = {
  icon: 'flask-2',
  color: '#f6d57a',
};
const SPECIAL_PROJECT_ACTIVE_ICON: MapResourceIcon = {
  icon: 'flask-2',
  color: '#5ce0a0',
};
const GATE_CIPHER_IDLE_ICON: MapResourceIcon = {
  icon: 'aperture',
  color: '#38e8ff',
};
const GATE_CIPHER_ACTIVE_ICON: MapResourceIcon = {
  icon: 'aperture',
  color: '#5ce0a0',
};

function specialProjectMapIcon(sp: SpecialProjectView): MapResourceIcon {
  if (sp.kind === 'gate_cipher') {
    return sp.active ? GATE_CIPHER_ACTIVE_ICON : GATE_CIPHER_IDLE_ICON;
  }
  return sp.active ? SPECIAL_PROJECT_ACTIVE_ICON : SPECIAL_PROJECT_IDLE_ICON;
}

function specialProjectBorderColor(sp: SpecialProjectView): string {
  if (sp.active) return '#5ce0a0cc';
  return sp.kind === 'gate_cipher' ? '#38e8ffdd' : '#f6d57acc';
}
const PLANET_RESOURCE_ICONS: Record<PlanetKind, readonly MapResourceIcon[]> = {
  habitable: [{ icon: 'leaf', color: ICON_COLORS.leaf }],
  rocky: [{ icon: 'diamond', color: ICON_COLORS.diamond }],
  ringed: [
    { icon: 'flame', color: ICON_COLORS.flame },
    { icon: 'diamond', color: ICON_COLORS.diamond },
  ],
};

const wrap = (n: number, len: number) => ((n % len) + len) % len;

export interface AbilityTargetingOverlay {
  readonly mode: ActiveAbilityKind;
  readonly range: number;
  readonly cursorClient: Vec2 | null;
}

export interface ChartDrawOptions {
  readonly catalog: StaticCatalog;
  readonly hover?: ChartSelection;
  readonly showWeaponRanges?: boolean;
  readonly showTraces?: boolean;
  readonly revealMap?: boolean;
  readonly abilityTarget?: AbilityTargetingOverlay | null;
}

export interface SelectionScreenAnchor {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface ChartController {
  resize(): void;
  resetFog(): void;
  hydrateHistory(view: PlayerView, history: ViewHistory, revealMap: boolean): void;
  syncTrace(view: PlayerView, revealMap?: boolean): void;
  getTraceMemory(): MovementTraceMemory;
  draw(
    view: PlayerView,
    selection: ChartSelection,
    showVectors: boolean,
    dt: number,
    opts: ChartDrawOptions,
  ): void;
  hitTest(clientX: number, clientY: number, view: PlayerView): ChartSelection;
  getSelectionScreenAnchor(selection: ChartSelection, view: PlayerView): SelectionScreenAnchor | null;
  screenToWorld(clientX: number, clientY: number): Vec2;
  worldToScreen(wx: number, wy: number): Vec2;
  isNearOwnShip(clientX: number, clientY: number, view: PlayerView): boolean;
  computeThrustFromDrag(clientX: number, clientY: number, view: PlayerView): Vec2;
  panBy(dxScreen: number, dyScreen: number): void;
  focusWorldPoint(wx: number, wy: number): void;
  zoomBy(factor: number, anchorClientX?: number, anchorClientY?: number): void;
  stepZoom(direction: 1 | -1, mapHalf?: number): number;
  canStepZoom(direction: 1 | -1, mapHalf?: number): boolean;
  setGalaxyOverview(mapHalf: number): void;
  centerOnShip(): void;
  isFollowingShip(): boolean;
  getZoom(): number;
}

export function createStarChart(canvas: HTMLCanvasElement): ChartController {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D context unavailable');
  const ctx = context;

  const sky = paintSky();
  const plasma = paintPlasma();
  const shipGlow = makeGlow('116,226,242', [
    [0, 0.42],
    [0.3, 0.16],
    [0.65, 0.05],
    [1, 0],
  ]);
  const gateGlow = makeGlow('116,226,242', [
    [0, 0.55],
    [0.55, 0.18],
    [1, 0],
  ]);
  const dustLobeWarm = makeGlow('196,138,94', [
    [0, 0.30],
    [0.45, 0.20],
    [0.78, 0.08],
    [1, 0],
  ]);
  const dustLobeCool = makeGlow('126,118,176', [
    [0, 0.26],
    [0.5, 0.17],
    [0.8, 0.06],
    [1, 0],
  ]);
  const blackholeGlow = makeGlow('176,118,255', [
    [0, 0.72],
    [0.32, 0.42],
    [0.65, 0.16],
    [1, 0],
  ]);
  const wormholeGlow = makeGlow('192,118,255', [
    [0, 0.62],
    [0.38, 0.28],
    [0.72, 0.09],
    [1, 0],
  ]);
  const pulsarBeam = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 8;
    const gctx = c.getContext('2d');
    if (gctx) {
      const grad = gctx.createLinearGradient(0, 0, 256, 0);
      grad.addColorStop(0, 'rgba(183,148,255,0)');
      grad.addColorStop(0.5, 'rgba(225,204,255,0.85)');
      grad.addColorStop(1, 'rgba(183,148,255,0)');
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, 256, 8);
    }
    return c;
  })();
  const backdropCanvas = document.createElement('canvas');
  const backdropCtx = backdropCanvas.getContext('2d', { alpha: false });
  const starSprites = new Map<string, HTMLCanvasElement>();
  const coronas = new Map<StarStyle, HTMLCanvasElement>();
  const iconPaths = new Map<TablerIconName, readonly Path2D[]>();
  const badgeSprites = new Map<
    string,
    { canvas: HTMLCanvasElement; w: number; h: number; pad: number }
  >();
  const skyStars: SkyStar[] = makeSkyStars(90210);
  // Pre-group background stars by (ink, quantizedAlpha) to minimize Canvas 2D state switches.
  interface StarBatch {
    readonly ink: string;
    readonly alpha: number;
    readonly stars: SkyStar[];
  }
  const skyStarBatches: StarBatch[] = (() => {
    const map = new Map<string, StarBatch>();
    for (const st of skyStars) {
      const qAlpha = Math.round(st.alpha * 10) / 10;
      const key = `${st.ink}|${qAlpha}`;
      let batch = map.get(key);
      if (!batch) {
        batch = { ink: st.ink, alpha: qAlpha, stars: [] };
        map.set(key, batch);
      }
      batch.stars.push(st);
    }
    return Array.from(map.values());
  })();
  const skyFlareStars: SkyStar[] = skyStars.filter((st) => st.flare);
  const fog = createFogOfWarRenderer();
  const traceMemory = new MovementTraceMemory();
  const routePath = new ClippedPath();

  function getCanvasIconPaths(name: TablerIconName): readonly Path2D[] {
    let cached = iconPaths.get(name);
    if (!cached) {
      cached = getIconPathStrings(name).map((d) => new Path2D(d));
      iconPaths.set(name, cached);
    }
    return cached;
  }

  function fillTextShadowed(
    text: string,
    x: number,
    y: number,
    fillStyle: string,
    shadowColor = '#050a14',
  ): void {
    ctx.fillStyle = shadowColor;
    ctx.fillText(text, x + 1, y + 1);
    ctx.fillStyle = fillStyle;
    ctx.fillText(text, x, y);
  }

  function tracePillPathOn(
    target: CanvasRenderingContext2D,
    px: number,
    py: number,
    w: number,
    h: number,
  ): void {
    const rad = h * 0.5;
    if (w <= h + 0.5) {
      target.beginPath();
      target.arc(px, py, rad, 0, TAU);
      return;
    }
    const halfStraight = (w - h) * 0.5;
    target.beginPath();
    target.arc(px - halfStraight, py, rad, Math.PI * 0.5, Math.PI * 1.5);
    target.arc(px + halfStraight, py, rad, -Math.PI * 0.5, Math.PI * 0.5);
    target.closePath();
  }

  function tracePillPath(px: number, py: number, w: number, h: number): void {
    tracePillPathOn(ctx, px, py, w, h);
  }

  function resourceBadgeSize(count: number, iconSize: number): { w: number; h: number } {
    const pad = Math.max(2.6, iconSize * 0.28);
    const gap = Math.max(2, iconSize * 0.22);
    const h = iconSize + pad * 2;
    const w = count <= 1 ? h : count * iconSize + (count - 1) * gap + pad * 2 + 2;
    return { w, h };
  }

  function getBadgeSprite(
    icons: readonly MapResourceIcon[],
    iconSize: number,
    selected: boolean,
    borderColor: string | undefined,
  ): { canvas: HTMLCanvasElement; w: number; h: number; pad: number } {
    const qSize = Math.round(iconSize * 2) / 2;
    const iconKey =
      icons.length === 1
        ? `${icons[0]!.icon}:${icons[0]!.color}`
        : icons.map((e) => `${e.icon}:${e.color}`).join('+');
    const stroke = selected
      ? '#ffcc9c'
      : borderColor ?? (icons.length === 1 ? `${icons[0]!.color}99` : 'rgba(226, 178, 122, 0.65)');
    const key = `${iconKey}|${qSize}|${selected ? 1 : 0}|${stroke}`;
    const existing = badgeSprites.get(key);
    if (existing) return existing;

    if (badgeSprites.size >= 64) {
      badgeSprites.clear();
    }

    const { w, h } = resourceBadgeSize(icons.length, qSize);
    const pad = 3;
    const sprScale = 2;
    const off = document.createElement('canvas');
    off.width = Math.ceil((w + pad * 2) * sprScale);
    off.height = Math.ceil((h + pad * 2) * sprScale);
    const bctx = off.getContext('2d');
    if (bctx) {
      bctx.scale(sprScale, sprScale);
      const bx = w * 0.5 + pad;
      const by = h * 0.5 + pad;
      tracePillPathOn(bctx, bx, by, w, h);
      bctx.fillStyle = 'rgba(7, 15, 27, 0.88)';
      bctx.fill();
      bctx.strokeStyle = stroke;
      bctx.lineWidth = selected ? 1.8 : 1.1;
      bctx.stroke();

      const gap = Math.max(2, qSize * 0.22);
      const totalIconsW = icons.length * qSize + (icons.length - 1) * gap;
      const startX = bx - totalIconsW * 0.5;
      const iconScale = qSize / 24;

      for (let i = 0; i < icons.length; i++) {
        const entry = icons[i]!;
        const ix = startX + i * (qSize + gap);
        const iy = by - qSize * 0.5;
        bctx.save();
        bctx.translate(ix, iy);
        bctx.scale(iconScale, iconScale);
        bctx.fillStyle = entry.color;
        for (const path of getCanvasIconPaths(entry.icon)) {
          bctx.fill(path);
        }
        bctx.restore();
      }
    }

    const entry = { canvas: off, w, h, pad };
    badgeSprites.set(key, entry);
    return entry;
  }

  function paintResourceBadge(
    px: number,
    py: number,
    icons: readonly MapResourceIcon[],
    opts: {
      readonly iconSize: number;
      readonly alpha?: number;
      readonly selected?: boolean;
      readonly borderColor?: string;
    },
  ): { w: number; h: number } {
    const { iconSize, alpha = 1, selected = false, borderColor } = opts;
    const spr = getBadgeSprite(icons, iconSize, selected, borderColor);
    const prevAlpha = ctx.globalAlpha;
    if (alpha !== prevAlpha) ctx.globalAlpha = alpha;
    const drawW = spr.w + spr.pad * 2;
    const drawH = spr.h + spr.pad * 2;
    ctx.drawImage(spr.canvas, px - drawW * 0.5, py - drawH * 0.5, drawW, drawH);
    if (alpha !== prevAlpha) ctx.globalAlpha = prevAlpha;
    return { w: spr.w, h: spr.h };
  }

  let width = 800;
  let height = 600;
  let cx = 400;
  let cy = 300;
  let zoom = DEFAULT_SYSTEM_ZOOM;
  let lastMapHalf = 5600;
  let cameraX = 0;
  let cameraY = 0;
  let followShip = true;
  let exhaustTime = 0;
  let dangerVignette: CanvasGradient;

  let lastShipId = -1;
  let lastTick = -1;

  // Client-side combat hit feedback (floating damage numbers + hit spark bursts + self-hit flash)
  interface DamageFloat {
    x: number;
    y: number;
    text: string;
    color: string;
    age: number;
    ttl: number;
  }
  interface HitSpark {
    x: number;
    y: number;
    vx: number;
    vy: number;
    color: string;
    age: number;
    ttl: number;
  }
  const damageFloats: DamageFloat[] = [];
  const hitSparks: HitSpark[] = [];
  const prevHpByShip = new Map<number, number>();
  const prevHpByEntity = new Map<number, number>();
  let selfHitFlash = 0;

  function spawnImpactFx(wx: number, wy: number, dmg: number, isSelf: boolean): void {
    const color = isSelf ? '#ff7b82' : '#ffcf7d';
    damageFloats.push({
      x: wx,
      y: wy,
      text: `-${Math.round(dmg)}`,
      color,
      age: 0,
      ttl: 1.05,
    });
    if (damageFloats.length > 24) damageFloats.shift();
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * TAU + (exhaustTime * 7.3) % TAU;
      const spd = 28 + (i % 3) * 20;
      hitSparks.push({
        x: wx,
        y: wy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color,
        age: 0,
        ttl: 0.42,
      });
    }
    if (hitSparks.length > 60) hitSparks.splice(0, hitSparks.length - 60);
    if (isSelf) {
      selfHitFlash = Math.min(1, selfHitFlash + 0.75);
    }
  }

  function resize(): void {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    cx = width / 2;
    cy = height / 2;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);

    // Scale the static sky once on resize, not on every pan.
    const bw = canvas.width;
    const bh = canvas.height;
    backdropCanvas.width = bw;
    backdropCanvas.height = bh;
    if (backdropCtx) {
      backdropCtx.drawImage(sky, 0, 0, bw, bh);
      const bcx = bw * 0.5;
      const bcy = bh * 0.5;
      const bSpread = Math.hypot(bcx, bcy);
      const vig = backdropCtx.createRadialGradient(bcx, bcy, bSpread * 0.24, bcx, bcy, bSpread);
      vig.addColorStop(0, '#070c1600');
      vig.addColorStop(0.7, '#070c161e');
      vig.addColorStop(1, '#070c1678');
      backdropCtx.fillStyle = vig;
      backdropCtx.fillRect(0, 0, bw, bh);
    }

    const spread = Math.hypot(cx, cy);
    dangerVignette = ctx.createRadialGradient(cx, cy, spread * 0.48, cx, cy, spread);
    dangerVignette.addColorStop(0, 'rgba(239, 68, 88, 0)');
    dangerVignette.addColorStop(1, 'rgba(239, 68, 88, 1)');
  }

  resize();

  const sx = (wx: number) => cx + (wx - cameraX) * zoom;
  const sy = (wy: number) => cy + (wy - cameraY) * zoom;

  function clientToLocal(clientX: number, clientY: number): Vec2 {
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  function screenToWorld(clientX: number, clientY: number): Vec2 {
    const pt = clientToLocal(clientX, clientY);
    return {
      x: cameraX + (pt.x - cx) / zoom,
      y: cameraY + (pt.y - cy) / zoom,
    };
  }

  function worldToScreen(wx: number, wy: number): Vec2 {
    return { x: sx(wx), y: sy(wy) };
  }

  function isNearOwnShip(clientX: number, clientY: number, view: PlayerView): boolean {
    const pt = clientToLocal(clientX, clientY);
    const px = sx(view.self_ship.pos.x);
    const py = sy(view.self_ship.pos.y);
    return Math.hypot(pt.x - px, pt.y - py) <= 44;
  }

  function computeThrustFromDrag(clientX: number, clientY: number, view: PlayerView): Vec2 {
    const pt = clientToLocal(clientX, clientY);
    const dx = pt.x - sx(view.self_ship.pos.x);
    const dy = pt.y - sy(view.self_ship.pos.y);
    const denom = Math.max(THRUST_DRAG_RANGE, Math.hypot(dx, dy));
    return { x: dx / denom, y: dy / denom };
  }

  function panBy(dxScreen: number, dyScreen: number): void {
    followShip = false;
    cameraX -= dxScreen / zoom;
    cameraY -= dyScreen / zoom;
  }

  function focusWorldPoint(wx: number, wy: number): void {
    followShip = false;
    cameraX = wx;
    cameraY = wy;
    if (zoom < 0.24) zoom = 0.36;
  }

  function zoomBy(factor: number, anchorClientX?: number, anchorClientY?: number): void {
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    if (anchorClientX !== undefined && anchorClientY !== undefined && !followShip) {
      const pt = clientToLocal(anchorClientX, anchorClientY);
      const wx = cameraX + (pt.x - cx) / zoom;
      const wy = cameraY + (pt.y - cy) / zoom;
      zoom = nextZoom;
      cameraX = wx - (pt.x - cx) / zoom;
      cameraY = wy - (pt.y - cy) / zoom;
    } else {
      zoom = nextZoom;
    }
  }

  function stepZoom(direction: 1 | -1, mapHalf?: number): number {
    if (mapHalf !== undefined) lastMapHalf = mapHalf;
    const steps = computeZoomSteps(width, height, lastMapHalf);
    zoom = stepZoomLevel(zoom, direction, steps);
    return zoom;
  }

  function canStepZoom(direction: 1 | -1, mapHalf?: number): boolean {
    const steps = computeZoomSteps(width, height, mapHalf ?? lastMapHalf);
    return canStepZoomLevel(zoom, direction, steps);
  }

  function setGalaxyOverview(mapHalf: number): void {
    lastMapHalf = mapHalf;
    followShip = false;
    cameraX = 0;
    cameraY = 0;
    zoom = computeGalaxyOverviewZoom(width, height, mapHalf);
  }

  function centerOnShip(): void {
    followShip = true;
    if (zoom < 0.25) zoom = DEFAULT_SYSTEM_ZOOM;
  }

  function hitTest(clientX: number, clientY: number, view: PlayerView): ChartSelection {
    const pt = clientToLocal(clientX, clientY);
    const hitR = 20;

    // 1. Contacts (ships)
    for (const c of view.contacts) {
      if (Math.hypot(pt.x - sx(c.pos.x), pt.y - sy(c.pos.y)) <= hitR) {
        return { kind: 'contact', shipId: c.id };
      }
    }
    // 1b. Non-civ entities (e.g. Gate Guardian drones)
    for (const e of view.entities ?? []) {
      if (Math.hypot(pt.x - sx(e.pos.x), pt.y - sy(e.pos.y)) <= hitR) {
        return { kind: 'entity', entityId: e.id };
      }
    }
    // 2. Debris
    for (const d of view.debris) {
      if (Math.hypot(pt.x - sx(d.pos.x), pt.y - sy(d.pos.y)) <= hitR) {
        return { kind: 'debris', debrisId: d.id };
      }
    }
    // 3. Warp Gates
    for (const g of view.gates) {
      if (Math.hypot(pt.x - sx(g.pos.x), pt.y - sy(g.pos.y)) <= Math.max(hitR, 34 * zoom + 10)) {
        return { kind: 'gate', gateId: g.id };
      }
    }
    // 3b. Wormholes (always visible to all civs, like stars)
    for (const w of view.wormholes ?? []) {
      const wr = Math.max(9, w.radius * zoom);
      if (Math.hypot(pt.x - sx(w.pos.x), pt.y - sy(w.pos.y)) <= Math.max(hitR, wr + 10)) {
        return { kind: 'wormhole', wormholeId: w.id };
      }
    }
    // 4. Discovered Planets (generous body + floating resource badge hitbox)
    for (const p of view.planets) {
      const px = sx(p.pos.x);
      const py = sy(p.pos.y);
      const hasSp = view.special_projects.some(
        (sp) => sp.host.kind === 'planet' && sp.host.planet_id === p.id,
      );
      const iconCount = PLANET_RESOURCE_ICONS[p.kind].length + (hasSp ? 1 : 0);
      if (zoom <= PLANET_ICON_ZOOM_THRESHOLD) {
        const hitX = iconCount > 2 ? 28 : iconCount > 1 ? 22 : 17;
        const hitY = 17;
        if (Math.abs(pt.x - px) <= hitX && Math.abs(pt.y - py) <= hitY) {
          return { kind: 'planet', planetId: p.id };
        }
      } else {
        const pr = Math.max(3, p.radius * zoom);
        const bodyHit = Math.max(18, pr + 10);
        if (Math.hypot(pt.x - px, pt.y - py) <= bodyHit) {
          return { kind: 'planet', planetId: p.id };
        }
        // Also allow clicking the floating resource badge directly above the planet
        const badgeSize = resourceBadgeSize(iconCount, 11);
        const badgeY = py - pr - badgeSize.h * 0.5 - 4;
        if (
          Math.abs(pt.x - px) <= badgeSize.w * 0.5 + 6 &&
          Math.abs(pt.y - badgeY) <= badgeSize.h * 0.5 + 6
        ) {
          return { kind: 'planet', planetId: p.id };
        }
      }
    }
    // 5. Stars (body + floating resource badge)
    for (const s of view.stars) {
      const stX = sx(s.pos.x);
      const stY = sy(s.pos.y);
      const sr = Math.max(4.5, s.radius * zoom);
      const r = Math.max(20, sr + 10);
      if (Math.hypot(pt.x - stX, pt.y - stY) <= r) {
        return { kind: 'star', starId: s.id };
      }
      const hasSp = view.special_projects.some(
        (sp) => sp.host.kind === 'star' && sp.host.star_id === s.id,
      );
      const starIconCount = (s.is_pulsar ? STAR_PULSAR_ICONS.length : STAR_FUEL_ICONS.length) + (hasSp ? 1 : 0);
      const starBadgeSize = resourceBadgeSize(
        starIconCount,
        zoom <= PLANET_ICON_ZOOM_THRESHOLD ? 10.5 : 12,
      );
      const badgeY = stY - sr - starBadgeSize.h * 0.5 - 4;
      if (
        Math.abs(pt.x - stX) <= starBadgeSize.w * 0.5 + 6 &&
        Math.abs(pt.y - badgeY) <= starBadgeSize.h * 0.5 + 6
      ) {
        return { kind: 'star', starId: s.id };
      }
    }
    return { kind: 'none' };
  }

  function getSprite(key: string, style: keyof typeof BODY_LOOKS, isStar: boolean, radius: number, seed: number): HTMLCanvasElement {
    let spr = starSprites.get(key);
    if (!spr) {
      spr = paintSphere(style, isStar, radius, seed);
      starSprites.set(key, spr);
    }
    return spr;
  }

  function paintBackground(): void {
    ctx.drawImage(backdropCanvas, 0, 0, width, height);

    const parallaxZoom = Math.max(0.18, zoom);
    const camX = cameraX * parallaxZoom;
    const camY = cameraY * parallaxZoom;
    for (const batch of skyStarBatches) {
      ctx.fillStyle = batch.ink;
      ctx.globalAlpha = batch.alpha;
      for (const st of batch.stars) {
        const x = wrap(st.x * width - camX * st.depth, width);
        const y = wrap(st.y * height - camY * st.depth, height);
        ctx.fillRect(x - st.size * 0.5, y - st.size * 0.5, st.size, st.size);
      }
    }
    if (skyFlareStars.length > 0) {
      ctx.globalAlpha = 0.24;
      for (const st of skyFlareStars) {
        const x = wrap(st.x * width - camX * st.depth, width);
        const y = wrap(st.y * height - camY * st.depth, height);
        ctx.fillStyle = st.ink;
        ctx.fillRect(x - 0.5, y - 4, 1, 8);
        ctx.fillRect(x - 4, y - 0.5, 8, 1);
      }
    }
    ctx.globalAlpha = 1;

    // Dynamic coordinate grid
    const worldStep = zoom < 0.14 ? 1000 : zoom < 0.35 ? 500 : 200;
    const spacing = worldStep * zoom;
    if (spacing >= 28) {
      const left = wrap(cx - cameraX * zoom, spacing);
      const top = wrap(cy - cameraY * zoom, spacing);
      // Keep fractional world alignment without rasterizing a viewport-wide stroked path.
      ctx.fillStyle = '#57719819';
      for (let x = left; x < width; x += spacing) {
        ctx.fillRect(x - 0.5, 0, 1, height);
      }
      for (let y = top; y < height; y += spacing) {
        ctx.fillRect(0, y - 0.5, width, 1);
      }
    }
  }

  function paintDeathWalls(view: PlayerView): void {
    const { min_x, max_x, min_y, max_y, active } = view.walls;
    const x0 = sx(min_x);
    const x1 = sx(max_x);
    const y0 = sy(min_y);
    const y1 = sy(max_y);

    const pad = 10;
    const topVis = y0 >= -pad && y0 <= height + pad && x1 >= -pad && x0 <= width + pad;
    const botVis = y1 >= -pad && y1 <= height + pad && x1 >= -pad && x0 <= width + pad;
    const leftVis = x0 >= -pad && x0 <= width + pad && y1 >= -pad && y0 <= height + pad;
    const rightVis = x1 >= -pad && x1 <= width + pad && y1 >= -pad && y0 <= height + pad;
    const outsideVis = y0 > 0 || y1 < height || x0 > 0 || x1 < width;
    if (!outsideVis && !topVis && !botVis && !leftVis && !rightVis) return;

    // Subtle danger tint outside the 4 walls of death.
    ctx.save();
    if (outsideVis) {
      ctx.fillStyle = active ? 'rgba(244, 72, 92, 0.14)' : 'rgba(244, 114, 114, 0.06)';
      if (y0 > 0) ctx.fillRect(0, 0, width, Math.min(height, y0));
      if (y1 < height) ctx.fillRect(0, Math.max(0, y1), width, height - Math.max(0, y1));
      const midTop = Math.max(0, y0);
      const midBot = Math.min(height, y1);
      if (midBot > midTop) {
        if (x0 > 0) ctx.fillRect(0, midTop, Math.min(width, x0), midBot - midTop);
        if (x1 < width) ctx.fillRect(Math.max(0, x1), midTop, width - Math.max(0, x1), midBot - midTop);
      }
    }

    if (topVis || botVis || leftVis || rightVis) {
      const cx0 = Math.max(-pad, Math.min(width + pad, x0));
      const cx1 = Math.max(-pad, Math.min(width + pad, x1));
      const cy0 = Math.max(-pad, Math.min(height + pad, y0));
      const cy1 = Math.max(-pad, Math.min(height + pad, y1));

      const traceVisibleEdges = () => {
        ctx.beginPath();
        if (topVis && cx1 > cx0) {
          ctx.moveTo(cx0, y0);
          ctx.lineTo(cx1, y0);
        }
        if (botVis && cx1 > cx0) {
          ctx.moveTo(cx0, y1);
          ctx.lineTo(cx1, y1);
        }
        if (leftVis && cy1 > cy0) {
          ctx.moveTo(x0, cy0);
          ctx.lineTo(x0, cy1);
        }
        if (rightVis && cy1 > cy0) {
          ctx.moveTo(x1, cy0);
          ctx.lineTo(x1, cy1);
        }
      };

      // High-contrast Void Wall hazard border with viewport-clipped animated dashes
      if (active) {
        ctx.strokeStyle = 'rgba(244, 72, 92, 0.32)';
        ctx.lineWidth = 7;
        traceVisibleEdges();
        ctx.stroke();
      }
      const dashPeriod = 18;
      const animOffset = active ? -((exhaustTime * 28) % dashPeriod) : 0;
      ctx.strokeStyle = active ? '#ff6474ee' : '#f4727280';
      ctx.lineWidth = active ? 2.4 : 1.4;
      ctx.setLineDash([12, 6]);
      if (topVis && cx1 > cx0) {
        ctx.lineDashOffset = animOffset + ((cx0 - x0) % dashPeriod);
        ctx.beginPath();
        ctx.moveTo(cx0, y0);
        ctx.lineTo(cx1, y0);
        ctx.stroke();
      }
      if (botVis && cx1 > cx0) {
        ctx.lineDashOffset = animOffset + ((cx0 - x0) % dashPeriod);
        ctx.beginPath();
        ctx.moveTo(cx0, y1);
        ctx.lineTo(cx1, y1);
        ctx.stroke();
      }
      if (leftVis && cy1 > cy0) {
        ctx.lineDashOffset = animOffset + ((cy0 - y0) % dashPeriod);
        ctx.beginPath();
        ctx.moveTo(x0, cy0);
        ctx.lineTo(x0, cy1);
        ctx.stroke();
      }
      if (rightVis && cy1 > cy0) {
        ctx.lineDashOffset = animOffset + ((cy0 - y0) % dashPeriod);
        ctx.beginPath();
        ctx.moveTo(x1, cy0);
        ctx.lineTo(x1, cy1);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }
    ctx.restore();
  }

  function resetFog(): void {
    fog.reset();
    traceMemory.reset();
    starSprites.clear();
    dustLayers.clear();
    overviewLayers.clear();
    dustContours.clear();
    lastShipId = -1;
  }

  function hydrateHistory(view: PlayerView, history: ViewHistory, revealMap: boolean): void {
    lastMapHalf = view.map_half_size;
    traceMemory.hydrate(view, history.traces, revealMap);
    if (revealMap) {
      fog.reset();
    } else {
      fog.hydrate(view, history.fog_stamps);
    }
  }

  function syncTrace(view: PlayerView, revealMap = false): void {
    lastMapHalf = view.map_half_size;
    traceMemory.sync(view, revealMap);
  }

  function paintStarBeaconsAboveFog(
    view: PlayerView,
    selection: ChartSelection,
    starFogStates: readonly FogState[],
  ): void {
    for (let i = 0; i < view.stars.length; i++) {
      const star = view.stars[i]!;
      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const r = Math.max(4.5, star.radius * zoom);
      const margin = r * 2.5 + 48;
      if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;

      const state = starFogStates[i] ?? 'unexplored';
      const selected = selection.kind === 'star' && selection.starId === star.id;
      const lookInk = BODY_LOOKS[star.style].ink;

      if (state === 'unexplored') {
        // Subtle strategic star beacon above the shroud so star layout stays navigable
        const markerR = Math.max(4, Math.min(11, r * 0.72));
        ctx.save();
        ctx.globalAlpha = selected ? 0.92 : 0.62;
        ctx.strokeStyle = selected ? '#ffcc9c' : lookInk;
        ctx.lineWidth = selected ? 1.5 : 1.1;
        ctx.setLineDash([2.5, 2.5]);
        ctx.beginPath();
        ctx.arc(x, y, markerR + 3, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = selected ? '#ffcc9c' : lookInk;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2.2, markerR * 0.42), 0, TAU);
        ctx.fill();
        ctx.restore();
      }

      if (selected) {
        ctx.save();
        ctx.strokeStyle = '#ffcc9c';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, r + 7, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      // Star label rendered crisp above fog, subtly toned by visibility state
      if (zoom > 0.065 || star.is_pulsar || selected) {
        ctx.save();
        ctx.font = star.is_pulsar
          ? '700 12px "Space Grotesk", sans-serif'
          : '600 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        ctx.globalAlpha = selected ? 1 : state === 'fov' ? 1 : state === 'explored' ? 0.8 : 0.56;
        const labelColor = selected ? '#ffcc9c' : state === 'unexplored' ? '#8ea4c2' : lookInk;
        fillTextShadowed(star.name, x, y + r + 15, labelColor, '#040812');
        ctx.restore();
      }
    }
  }

  function paintShipShape(
    x: number,
    y: number,
    heading: number,
    color: string,
    power: number,
    isSelf: boolean,
    droneJamming: number,
  ): void {
    const scale = isSelf ? 1 : Math.max(0.72, Math.min(1, 0.65 + zoom * 0.45));
    ctx.save();
    ctx.translate(x, y);

    if (isSelf) {
      ctx.drawImage(shipGlow, -42, -42, 84, 84);
      // Corner bracket reticle from gravity prototype
      ctx.strokeStyle = `${color}88`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const bx of [-1, 1]) {
        for (const by of [-1, 1]) {
          ctx.moveTo(bx * 18, by * 25);
          ctx.lineTo(bx * 25, by * 25);
          ctx.lineTo(bx * 25, by * 18);
        }
      }
      ctx.stroke();
    }

    // Active defense drone screening ring
    if (droneJamming > 0.02) {
      ctx.save();
      ctx.rotate(exhaustTime * 1.1);
      ctx.strokeStyle = '#74e2f266';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, 21 * scale, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    ctx.rotate(heading);
    ctx.scale(scale, scale);

    // Plasma exhaust plume
    if (power > 0.01) {
      const energy = Math.sqrt(Math.min(1, power));
      const pulse = Math.sin(exhaustTime * 37) * 0.08 + Math.sin(exhaustTime * 71) * 0.035;
      const len = (15 + energy * 62) * (1 + pulse);
      const h = (9 + energy * 22) * (1 - pulse);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = energy;
      ctx.drawImage(plasma, -9 - len, -h / 2, len, h);
      ctx.restore();
    }

    // Spacecraft chevron hull (gravity prototype silhouette tinted to civ theme)
    ctx.fillStyle = color;
    ctx.strokeStyle = '#eef7ff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(2, -5.5);
    ctx.lineTo(-9.5, -9.5);
    ctx.lineTo(-7, -2.8);
    ctx.lineTo(-11, 0);
    ctx.lineTo(-7, 2.8);
    ctx.lineTo(-9.5, 9.5);
    ctx.lineTo(2, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cockpit spine
    ctx.fillStyle = '#0c1c2e';
    ctx.beginPath();
    ctx.moveTo(7.5, 0);
    ctx.lineTo(-4.2, -2.2);
    ctx.lineTo(-5.8, 0);
    ctx.lineTo(-4.2, 2.2);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function paintWarpGates(view: PlayerView, selection: ChartSelection, catalog: StaticCatalog): void {
    for (const g of view.gates) {
      const x = sx(g.pos.x);
      const y = sy(g.pos.y);
      const r = Math.max(12, 44 * zoom);
      const status = g.status;
      const dockR = (status?.state === 'active' ? catalog.gate_extract_radius : catalog.gate_dock_radius) * zoom;
      const bodyVisible = x >= -110 && x <= width + 110 && y >= -110 && y <= height + 110;
      const dockVisible = zoom > 0.14 && circleIntersectsViewport(x, y, dockR, width, height, 4);
      if (!bodyVisible && !dockVisible) continue;

      const selected = selection.kind === 'gate' && selection.gateId === g.id;
      let ink = '#7d92ad'; // Unknown (outside Lv1 vision)
      let statePillText = '';
      let statePillBg = 'rgba(10, 18, 32, 0.9)';
      let statePillColor = '#9eb4cf';

      if (status?.state === 'dormant') {
        ink = '#d4e2f4';
        statePillText = t('chart.gate_dormant_badge');
        statePillBg = 'rgba(18, 29, 46, 0.92)';
        statePillColor = '#dce8f8';
      } else if (status?.state === 'activating') {
        const own = status.by_ship === view.self_ship.id;
        const pct = gateActivationPercent(status, catalog);
        ink = own ? '#4fd1c5' : '#f7a948';
        statePillText = t('chart.gate_charging_badge', { pct });
        statePillBg = own ? 'rgba(9, 44, 52, 0.94)' : 'rgba(56, 30, 10, 0.94)';
        statePillColor = own ? '#8df4ea' : '#ffd08a';
      } else if (status?.state === 'active') {
        ink = '#5ce0a0';
        const remSec = Math.max(0, (status.closes_at_tick - view.tick) / 60);
        statePillText = t('chart.gate_open_badge', { dur: formatDurationYears(remSec) });
        statePillBg = 'rgba(9, 50, 38, 0.96)';
        statePillColor = '#8affc4';
      }

      ctx.save();
      ctx.translate(x, y);

      // Obvious Lv1 state aura & beacon pulse
      if (bodyVisible && status?.state === 'active') {
        const pulse = 0.78 + 0.22 * Math.sin(exhaustTime * 5.2);
        const vr = r * 1.95;
        ctx.globalAlpha = pulse;
        ctx.drawImage(gateGlow, -vr, -vr, vr * 2, vr * 2);
        ctx.globalAlpha = 1;

        // Expanding extraction beacon ripple
        const waveFrac = (exhaustTime * 0.75) % 1;
        ctx.strokeStyle = `rgba(92, 224, 160, ${(1 - waveFrac) * 0.75})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.1 + waveFrac * 1.45), 0, TAU);
        ctx.stroke();
      } else if (bodyVisible && status?.state === 'activating') {
        const waveFrac = (exhaustTime * 0.65) % 1;
        ctx.strokeStyle = `${ink}${Math.round((1 - waveFrac) * 165).toString(16).padStart(2, '0')}`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.05 + waveFrac * 1.15), 0, TAU);
        ctx.stroke();
      }

      // Dock zone ring when zoomed in and intersecting viewport
      if (dockVisible) {
        ctx.strokeStyle = status ? `${ink}88` : `${ink}3a`;
        ctx.lineWidth = status?.state === 'active' ? 1.8 : 1.1;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.arc(0, 0, dockR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (bodyVisible) {
        // Octagonal elder gate frame
        ctx.save();
        ctx.rotate(status?.state === 'active' ? exhaustTime * 0.65 : status?.state === 'activating' ? exhaustTime * 0.22 : Math.PI / 8);
        ctx.strokeStyle = selected ? '#ffcc9c' : ink;
        ctx.lineWidth = selected ? 2.8 : status ? 2.3 : 1.5;
        if (!status) ctx.setLineDash([3, 4]);
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i * TAU) / 8;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        if (status?.state === 'active') {
          ctx.fillStyle = 'rgba(92, 224, 160, 0.22)';
          ctx.fill();
        } else if (status?.state === 'activating') {
          ctx.fillStyle = `${ink}24`;
          ctx.fill();
        } else if (status?.state === 'dormant') {
          ctx.fillStyle = 'rgba(180, 204, 232, 0.08)';
          ctx.fill();
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // Activation progress arc (obvious bold ring around gate)
        if (status?.state === 'activating') {
          const frac = Math.min(1, status.progress / catalog.gate_activate_time);
          ctx.strokeStyle = `${ink}44`;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, r + 7, 0, TAU);
          ctx.stroke();
          ctx.strokeStyle = ink;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, r + 7, -Math.PI / 2, -Math.PI / 2 + frac * TAU);
          ctx.stroke();
        }
      }

      ctx.restore();

      if (bodyVisible) {
        ctx.save();
        ctx.font = '700 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        const title = status === null ? `${g.name} [?]` : g.name;
        fillTextShadowed(title, x, y - r - 9, selected ? '#ffcc9c' : ink, '#060c18');

        // Prominent high-contrast Lv1 status badge directly below gate
        if (statePillText) {
          ctx.font = '700 10px "Space Grotesk", sans-serif';
          const tw = ctx.measureText(statePillText).width;
          const pw = tw + 14;
          const ph = 18;
          const py = y + r + 14;
          tracePillPath(x, py, pw, ph);
          ctx.fillStyle = statePillBg;
          ctx.fill();
          ctx.strokeStyle = ink;
          ctx.lineWidth = status?.state === 'active' ? 1.6 : 1.15;
          ctx.stroke();
          ctx.fillStyle = statePillColor;
          ctx.textBaseline = 'middle';
          ctx.fillText(statePillText, x, py + 0.5);
          ctx.textBaseline = 'alphabetic';
        }
        ctx.restore();
      }
    }
  }

  function hasCatalogTech(mask: number, techId: string, catalog: StaticCatalog): boolean {
    const idx = catalog.techs.findIndex((item) => item.id === techId);
    return idx >= 0 && (mask & (1 << idx)) !== 0;
  }

  function paintWormholes(
    view: PlayerView,
    selection: ChartSelection,
    hover: ChartSelection | undefined,
    wormholeStabilized: boolean,
    wormholeVision: boolean,
  ): void {
    const wormholes = view.wormholes;
    if (!wormholes || wormholes.length === 0) return;

    const findPartner = (partnerId: number) => {
      const direct = wormholes[partnerId];
      return direct && direct.id === partnerId
        ? direct
        : wormholes.find((item) => item.id === partnerId);
    };

    const selectedWh = selection.kind === 'wormhole' ? selection.wormholeId : -1;
    const hoveredWh = hover?.kind === 'wormhole' ? hover.wormholeId : -1;

    // 1. Thin dotted connecting lines between paired wormholes
    ctx.save();
    for (const wh of wormholes) {
      if (wh.id >= wh.partner_id) continue;
      const partner = findPartner(wh.partner_id);
      if (!partner) continue;

      const x1 = sx(wh.pos.x);
      const y1 = sy(wh.pos.y);
      const x2 = sx(partner.pos.x);
      const y2 = sy(partner.pos.y);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < 2) continue;

      const r = Math.max(9, wh.radius * zoom);
      const trim = Math.min(r + 5, len * 0.45);
      const ux = dx / len;
      const uy = dy / len;
      const ax = x1 + ux * trim;
      const ay = y1 + uy * trim;
      const bx = x2 - ux * trim;
      const by = y2 - uy * trim;

      const pairHighlight =
        selectedWh === wh.id ||
        selectedWh === partner.id ||
        hoveredWh === wh.id ||
        hoveredWh === partner.id;

      ctx.strokeStyle = pairHighlight
        ? 'rgba(232, 198, 255, 0.92)'
        : wormholeStabilized
          ? 'rgba(196, 148, 255, 0.68)'
          : 'rgba(182, 134, 244, 0.48)';
      ctx.lineWidth = pairHighlight ? 1.5 : 1.05;
      ctx.setLineDash([2, 5]);
      routePath.begin(ax, ay, width, height, 8);
      routePath.lineTo(ctx, bx, by);
      routePath.stroke(ctx);
    }
    ctx.setLineDash([]);
    ctx.restore();

    // 2. Wormhole portals (always visible to all civs, just like stars)
    for (const wh of wormholes) {
      const x = sx(wh.pos.x);
      const y = sy(wh.pos.y);
      const r = Math.max(9.5, wh.radius * zoom);
      const margin = r * 2.6 + 32;
      if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;

      const isSelected = selectedWh === wh.id;
      const isPartnerSelected = selectedWh === wh.partner_id;
      const isHovered = hoveredWh === wh.id || hoveredWh === wh.partner_id;
      const visionOut =
        wormholeVision &&
        wormholeVisionRadius(view, wh, view.self_ship.sensor_range, DUST_LV1_MULT) > 1;
      const rimColor = isSelected
        ? '#ffcc9c'
        : isPartnerSelected || isHovered
          ? '#e5c6ff'
          : wormholeStabilized
            ? '#c084fc'
            : '#a77ce0';
      const innerColor = wormholeStabilized ? '#6ee7f2' : '#c49bff';

      ctx.save();
      ctx.translate(x, y);

      // Soft violet portal halo
      const glowR = r * (wormholeStabilized ? 2.25 : 1.85);
      ctx.globalAlpha = wormholeStabilized ? 0.88 : 0.56;
      ctx.drawImage(wormholeGlow, -glowR, -glowR, glowR * 2, glowR * 2);
      ctx.globalAlpha = 1;

      // Deep dark void throat (distinguishes wormholes from bright-core unexplored stars)
      ctx.fillStyle = '#070414';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.86, 0, TAU);
      ctx.fill();

      // Counter-rotating spiral vortex arcs
      const spin = exhaustTime * (wormholeStabilized ? 1.45 : 0.55) + wh.id * 1.1;
      ctx.strokeStyle = innerColor;
      ctx.globalAlpha = wormholeStabilized ? 0.85 : 0.62;
      ctx.lineWidth = Math.max(1.2, Math.min(2.0, r * 0.1));
      for (let arm = 0; arm < 2; arm++) {
        const a0 = spin + arm * Math.PI;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.54, a0, a0 + Math.PI * 0.72);
        ctx.stroke();
      }
      ctx.strokeStyle = rimColor;
      ctx.globalAlpha = wormholeStabilized ? 0.92 : 0.72;
      for (let arm = 0; arm < 2; arm++) {
        const a0 = -spin * 0.72 + arm * Math.PI + 0.5;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.82, a0, a0 + Math.PI * 0.65);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Crisp solid outer ring (never dashed like unexplored star beacons)
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = isSelected ? 2.4 : wormholeStabilized ? 1.8 : 1.35;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();

      // Active cross-wormhole Deep Scan sensor shimmer ring
      if (visionOut) {
        const pulse = 0.55 + 0.35 * Math.sin(exhaustTime * 3.8 + wh.id);
        ctx.strokeStyle = `rgba(116, 226, 242, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(0, 0, r + 4.5, 0, TAU);
        ctx.stroke();
      }

      ctx.restore();

      // Label above wormhole (visible even at galaxy overview so wormholes are unmistakable)
      if (zoom > 0.045 || isSelected || isPartnerSelected || isHovered) {
        ctx.save();
        ctx.font = '700 10px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        fillTextShadowed(wh.name, x, y - r - 6, rimColor, '#060c18');
        ctx.restore();
      }
    }
  }

  function paintRouteAndPreview(view: PlayerView): void {
    const preview = view.route_preview;
    const pts = preview.points;

    // 1. Predicted trajectory curve from vv-core physics
    if (pts.length >= 4) {
      ctx.save();
      ctx.lineWidth = 1.4;
      ctx.lineJoin = 'round';
      ctx.setLineDash([5, 6]);
      ctx.strokeStyle = preview.impact_hazard
        ? '#f47272cc'
        : preview.runs_out_of_fuel
          ? '#f7be7cbb'
          : '#8ce3f599';
      let prevWx = pts[0]!;
      let prevWy = pts[1]!;
      routePath.begin(sx(prevWx), sy(prevWy), width, height, 11);
      for (let i = 2; i < pts.length; i += 2) {
        const wx = pts[i]!;
        const wy = pts[i + 1]!;
        const jumpDx = wx - prevWx;
        const jumpDy = wy - prevWy;
        // Break trajectory across wormhole / teleport jumps instead of streaking across space.
        if (jumpDx * jumpDx + jumpDy * jumpDy > 240 * 240) {
          routePath.stroke(ctx);
          routePath.begin(sx(wx), sy(wy), width, height, 11);
        } else {
          routePath.lineTo(ctx, sx(wx), sy(wy));
        }
        prevWx = wx;
        prevWy = wy;
      }
      routePath.stroke(ctx);
      ctx.setLineDash([]);

      if (preview.impact_hazard || preview.runs_out_of_fuel) {
        const ex = sx(pts[pts.length - 2]!);
        const ey = sy(pts[pts.length - 1]!);
        const label = preview.impact_hazard ? t('chart.route_hazard') : t('chart.route_low_fuel');
        const accent = preview.impact_hazard ? '#ff7b82' : '#f7be7c';
        if (preview.impact_hazard) {
          ctx.strokeStyle = '#ff7b82';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ex - 5, ey - 5);
          ctx.lineTo(ex + 5, ey + 5);
          ctx.moveTo(ex + 5, ey - 5);
          ctx.lineTo(ex - 5, ey + 5);
          ctx.stroke();
        }
        // Floating pill label near the mid-end of the warned trajectory (clamped inside viewport)
        const midIdx = Math.max(0, Math.floor(pts.length / 4) * 2);
        const lx = Math.max(76, Math.min(width - 76, sx(pts[midIdx] ?? pts[0]!)));
        const ly = Math.max(72, Math.min(height - 72, sy(pts[midIdx + 1] ?? pts[1]!) - 14));
        ctx.font = '700 10px "Space Grotesk", sans-serif';
        const tw = ctx.measureText(label).width;
        const pw = tw + 14;
        const ph = 18;
        ctx.fillStyle = 'rgba(12, 16, 28, 0.9)';
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.2;
        tracePillPath(lx, ly, pw, ph);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx, ly + 0.5);
        ctx.textBaseline = 'alphabetic';
      }
      ctx.restore();
    }

    // 2. Planned route stops (waypoints, orbits, gates)
    const route = view.self_ship.route;
    if (route.length === 0) return;

    ctx.save();
    let prevX = sx(view.self_ship.pos.x);
    let prevY = sy(view.self_ship.pos.y);

    route.forEach((stop, idx) => {
      let tx = prevX;
      let ty = prevY;
      const body = stop.kind === 'orbit_star' || stop.kind === 'orbit_planet';
      const flyby = stop.kind === 'waypoint' || (body && idx < route.length - 1);
      if (stop.kind === 'waypoint') {
        tx = sx(stop.x);
        ty = sy(stop.y);
      } else if (body) {
        const target = stop.kind === 'orbit_star'
          ? view.stars.find((star) => star.id === stop.star_id)
          : view.planets.find((planet) => planet.id === stop.planet_id);
        if (!target) return;
        tx = sx(target.pos.x);
        ty = sy(target.pos.y);
        if (!flyby && circleIntersectsViewport(tx, ty, stop.radius * zoom, width, height, 2)) {
          const locked = idx === 0 && view.self_ship.nav_mode === 'orbiting';
          ctx.strokeStyle = locked ? '#5ce0a0cc' : stop.kind === 'orbit_star' ? '#74e2f288' : '#6ee7a899';
          ctx.lineWidth = locked ? 1.8 : 1.3;
          if (!locked) ctx.setLineDash([7, 5]);
          ctx.beginPath();
          ctx.arc(tx, ty, stop.radius * zoom, 0, TAU);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      } else if (stop.kind === 'dock_gate') {
        const g = view.gates.find((gt) => gt.id === stop.gate_id);
        if (!g) return;
        tx = sx(g.pos.x);
        ty = sy(g.pos.y);
      } else if (stop.kind === 'follow_ship') {
        const c = view.contacts.find((co) => co.id === stop.target_id);
        if (!c) return;
        tx = sx(c.pos.x);
        ty = sy(c.pos.y);
        const locked = idx === 0 && view.self_ship.nav_mode === 'following';
        if (locked) {
          ctx.strokeStyle = '#5ce0a0aa';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(tx, ty, stop.stand_off * zoom, 0, TAU);
          ctx.stroke();
        }
      } else if (stop.kind === 'loot_debris') {
        const d = view.debris.find((db) => db.id === stop.debris_id);
        if (!d) return;
        tx = sx(d.pos.x);
        ty = sy(d.pos.y);
      } else if (stop.kind === 'enter_wormhole') {
        const w = (view.wormholes ?? []).find((wh) => wh.id === stop.wormhole_id);
        if (!w) return;
        tx = sx(w.pos.x);
        ty = sy(w.pos.y);
      }

      // Route leg line
      ctx.strokeStyle = stop.kind === 'enter_wormhole' ? '#b39cff77' : '#74e2f244';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      routePath.begin(prevX, prevY, width, height, 8);
      routePath.lineTo(ctx, tx, ty);
      routePath.stroke(ctx);
      ctx.setLineDash([]);

      // Waypoint diamond node
      if (flyby && tx >= -40 && tx <= width + 6 && ty >= -10 && ty <= height + 10) {
        ctx.fillStyle = '#74e2f2';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 5);
        ctx.lineTo(tx + 5, ty);
        ctx.lineTo(tx, ty + 5);
        ctx.lineTo(tx - 5, ty);
        ctx.closePath();
        ctx.strokeStyle = '#091625';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fill();
        ctx.font = '600 10px ui-monospace, monospace';
        ctx.fillStyle = '#d6f4fb';
        ctx.strokeText(String(idx + 1), tx + 8, ty + 3);
        ctx.fillText(String(idx + 1), tx + 8, ty + 3);
      }

      if (stop.kind === 'enter_wormhole') {
        const entry = (view.wormholes ?? []).find((wh) => wh.id === stop.wormhole_id);
        const exit = entry ? (view.wormholes ?? []).find((wh) => wh.id === entry.partner_id) : undefined;
        if (exit) {
          prevX = sx(exit.pos.x);
          prevY = sy(exit.pos.y);
          return;
        }
      }

      prevX = tx;
      prevY = ty;
    });

    ctx.restore();
  }

  function paintAccelerationVectors(view: PlayerView): void {
    const s = view.self_ship;
    const x = sx(s.pos.x);
    const y = sy(s.pos.y);
    const vecs: readonly [Vec2, string, boolean][] = [
      [s.gravity, '#c4b5fd', false],
      [{ x: s.thrust.x * 46, y: s.thrust.y * 46 }, '#74e2f2', false],
      [s.drive_penalty, '#f7be7c', false],
      [s.net_accel, '#eaf2ff', true],
    ];
    const maxMag = Math.max(...vecs.map(([v]) => Math.hypot(v.x, v.y)), 1);
    const scale = Math.min(2.1, (0.18 * Math.min(width, height)) / maxMag);

    ctx.save();
    ctx.translate(x, y);
    for (const [v, color, dashed] of vecs) {
      const len = Math.hypot(v.x, v.y) * scale;
      if (len < 2) continue;
      const start = 18;
      const tip = start + len;
      const head = Math.min(7, len);
      ctx.save();
      ctx.rotate(Math.atan2(v.y, v.x));
      ctx.beginPath();
      ctx.moveTo(start, 0);
      ctx.lineTo(tip, 0);
      if (dashed) ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#070d18';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(tip, 0);
      ctx.lineTo(tip - head, head * 0.55);
      ctx.lineTo(tip - head, -head * 0.55);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function paintCombatObjects(view: PlayerView, selection: ChartSelection): void {
    // 1. Debris fields
    for (const d of view.debris) {
      const x = sx(d.pos.x);
      const y = sy(d.pos.y);
      if (x < -40 || x > width + 40 || y < -40 || y > height + 40) continue;
      const selected = selection.kind === 'debris' && selection.debrisId === d.id;
      ctx.save();
      ctx.translate(x, y);
      // Loot radius when zoomed
      if (zoom > 0.22) {
        ctx.strokeStyle = '#f7be7c33';
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, 145 * zoom, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.rotate(exhaustTime * 0.4 + d.id);
      ctx.strokeStyle = selected ? '#ffcc9c' : d.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.lineTo(5, -2);
      ctx.lineTo(2, 6);
      ctx.lineTo(-5, 3);
      ctx.closePath();
      ctx.stroke();
      const hasUnknownTech = d.items.some((item) => item.item.kind === 'tech');
      if (hasUnknownTech) {
        ctx.rotate(-(exhaustTime * 0.4 + d.id));
        const hasGateKey = d.items.some(
          (item) => item.item.kind === 'tech' && item.item.tech === 'warp_gate_activation',
        );
        ctx.fillStyle = hasGateKey ? '#38e8ff' : '#b38cf7';
        ctx.beginPath();
        ctx.moveTo(0, -11);
        ctx.lineTo(3.5, -7.5);
        ctx.lineTo(0, -4);
        ctx.lineTo(-3.5, -7.5);
        ctx.closePath();
        ctx.fill();
        if (d.salvage_progress > 0.01) {
          ctx.strokeStyle = '#6ee7a8';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(0, 0, 13, -Math.PI / 2, -Math.PI / 2 + d.salvage_progress * TAU);
          ctx.stroke();
        }
      } else if (d.salvage_progress > 0.01) {
        ctx.rotate(-(exhaustTime * 0.4 + d.id));
        ctx.strokeStyle = '#6ee7a8';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, 13, -Math.PI / 2, -Math.PI / 2 + d.salvage_progress * TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Torpedo noses follow the current velocity, not the original launch direction.
    for (const torpedo of view.torpedoes) {
      const x = sx(torpedo.pos.x);
      const y = sy(torpedo.pos.y);
      if (x < -40 || x > width + 40 || y < -40 || y > height + 40) continue;
      const { vel, is_friendly } = torpedo;
      const speed = Math.hypot(vel.x, vel.y);
      const color = is_friendly ? '#74e2f2' : '#f47272';
      ctx.save();
      if (zoom > 0.2) {
        // The circle is the proximity fuse, not a weapon range.
        ctx.strokeStyle = is_friendly ? '#74e2f244' : '#f4727255';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, 78 * zoom, 0, TAU);
        ctx.stroke();
        ctx.font = '600 10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        fillTextShadowed(formatSpeedPerYear(speed), x, y + (vel.y > 0 ? 18 : -12), color);
      }
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(vel.y, vel.x));
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(-3, -2);
      ctx.lineTo(-5 - Math.min(32, speed * 0.12), 0);
      ctx.lineTo(-3, 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-6, -4);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, 4);
      ctx.closePath();
      ctx.strokeStyle = '#050a12';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    }

    // 3. Combat tracers, teleport blinks & torpedo blasts
    for (const tr of view.tracers) {
      const frac = Math.max(0, tr.ttl / tr.max_ttl);
      ctx.save();
      if (tr.kind === 'torpedo_blast') {
        const x = sx(tr.from.x);
        const y = sy(tr.from.y);
        const r = (1 - frac) * 118 * zoom + 10;
        ctx.strokeStyle = `rgba(255, 160, 110, ${frac * 0.9})`;
        ctx.fillStyle = `rgba(244, 114, 114, ${frac * 0.28})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
        ctx.stroke();
      } else if (tr.kind === 'teleport_blink') {
        const x0 = sx(tr.from.x);
        const y0 = sy(tr.from.y);
        const x1 = sx(tr.to.x);
        const y1 = sy(tr.to.y);
        ctx.strokeStyle = `rgba(116, 226, 242, ${frac * 0.55})`;
        ctx.lineWidth = 6 * frac + 1;
        ctx.setLineDash([8, 5]);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = `rgba(220, 250, 255, ${frac})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(x0, y0, (1 - frac) * 26 + 6, 0, TAU);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x1, y1, (1 - frac) * 34 + 8, 0, TAU);
        ctx.stroke();
      } else {
        const x0 = sx(tr.from.x);
        const y0 = sy(tr.from.y);
        const x1 = sx(tr.to.x);
        const y1 = sy(tr.to.y);
        if (tr.kind === 'artillery') {
          // Glowing outer plasma trail + crisp white-gold core + hit flare
          ctx.strokeStyle = `rgba(255, 168, 96, ${frac * 0.45})`;
          ctx.lineWidth = 5.5;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();

          ctx.strokeStyle = `rgba(255, 224, 164, ${frac})`;
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();

          if (tr.hit) {
            const flashR = (1 - frac) * 14 + 4;
            ctx.fillStyle = `rgba(255, 198, 128, ${frac * 0.7})`;
            ctx.beginPath();
            ctx.arc(x1, y1, flashR, 0, TAU);
            ctx.fill();
          }
        } else {
          ctx.strokeStyle = `rgba(116, 226, 242, ${frac * 0.35})`;
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();

          ctx.strokeStyle = `rgba(190, 248, 255, ${frac * 0.95})`;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 4. Client-side impact sparks & floating damage numbers
    if (hitSparks.length > 0) {
      ctx.save();
      for (const sp of hitSparks) {
        const alpha = Math.max(0, 1 - sp.age / sp.ttl);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sx(sp.x), sy(sp.y), 2.1, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
    if (damageFloats.length > 0) {
      ctx.save();
      ctx.font = '700 12px ui-monospace, monospace';
      ctx.textAlign = 'center';
      for (const df of damageFloats) {
        const frac = Math.min(1, df.age / df.ttl);
        const alpha = frac < 0.7 ? 1 : Math.max(0, (1 - frac) / 0.3);
        const px = sx(df.x);
        const py = sy(df.y) - 18 - frac * 26;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#060c18';
        ctx.fillText(df.text, px + 1, py + 1);
        ctx.fillStyle = df.color;
        ctx.fillText(df.text, px, py);
      }
      ctx.restore();
    }
  }

  function paintActivityTethers(view: PlayerView): void {
    const s = view.self_ship;
    if (!s.alive || s.extracted) return;
    const shipX = sx(s.pos.x);
    const shipY = sy(s.pos.y);

    const drawBeam = (tx: number, ty: number, color: string, widthPx: number, dash: number[]) => {
      ctx.save();
      ctx.strokeStyle = `${color}44`;
      ctx.lineWidth = widthPx + 3;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(shipX, shipY);
      ctx.stroke();

      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.setLineDash(dash);
      const dashPeriod = (dash[0] ?? 6) + (dash[1] ?? 5);
      ctx.lineDashOffset = -((exhaustTime * 32) % dashPeriod);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(shipX, shipY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    };

    // Planet extraction beam (shows clearly when siphoning Biomass / Minerals / Ringed fuel)
    if (s.rates.extracting_planet !== null) {
      const p = view.planets.find((pl) => pl.id === s.rates.extracting_planet);
      if (p) {
        const color =
          p.kind === 'habitable' ? '#5ce0a0' : p.kind === 'rocky' ? '#df9b74' : '#f2b66d';
        drawBeam(sx(p.pos.x), sy(p.pos.y), color, 1.8, [6, 5]);
      }
    }

    // Star solar siphon beam (only when actually receiving noticeable solar intake)
    if (s.rates.refueling_star !== null && s.rates.flows.fuel_in_solar > 0.15) {
      const st = view.stars.find((star) => star.id === s.rates.refueling_star);
      if (st) {
        drawBeam(sx(st.pos.x), sy(st.pos.y), '#f2b66d', 1.3, [4, 7]);
      }
    }

    // Debris salvage beam
    if (s.rates.looting_debris !== null) {
      const deb = view.debris.find((d) => d.id === s.rates.looting_debris);
      if (deb) {
        drawBeam(sx(deb.pos.x), sy(deb.pos.y), '#4fd1c5', 1.8, [5, 4]);
      }
    }

    // Warp gate docking / activation channel beam
    if (s.rates.docking_gate !== null) {
      const g = view.gates.find((gt) => gt.id === s.rates.docking_gate);
      if (g) {
        drawBeam(sx(g.pos.x), sy(g.pos.y), '#74e2f2', 2.2, [8, 5]);
      }
    }
  }

  function paintWeaponRanges(view: PlayerView, catalog: StaticCatalog | null | undefined, forceShow: boolean): void {
    const s = view.self_ship;
    if (!s.alive || s.extracted) return;
    const hasNearbyThreat =
      s.target_ship !== null ||
      s.target_entity !== null ||
      view.contacts.some((c) => Math.hypot(c.pos.x - s.pos.x, c.pos.y - s.pos.y) < 1650) ||
      (view.entities ?? []).some((e) => Math.hypot(e.pos.x - s.pos.x, e.pos.y - s.pos.y) < 1650);
    if (!forceShow && !hasNearbyThreat) return;

    let maxArtillery = 0;
    let maxDrones = 0;
    if (catalog) {
      for (const slot of s.slots) {
        if (slot.state !== 'active' || slot.mode === 'off') continue;
        const spec = catalog.blueprints.find((b) => b.id === slot.module.blueprint);
        if (!spec?.weapon) continue;
        if (spec.kind === 'artillery') maxArtillery = Math.max(maxArtillery, spec.weapon.range);
        else if (spec.kind === 'drones') maxDrones = Math.max(maxDrones, spec.weapon.range);
      }
    }

    const shipX = sx(s.pos.x);
    const shipY = sy(s.pos.y);
    const artR = maxArtillery * zoom;
    const droneR = maxDrones * zoom;
    const showArt = maxArtillery > 0 && circleIntersectsViewport(shipX, shipY, artR, width, height, 4);
    const showDrones = maxDrones > 0 && circleIntersectsViewport(shipX, shipY, droneR, width, height, 4);
    if (!showArt && !showDrones) return;

    ctx.save();
    if (showArt) {
      ctx.strokeStyle = 'rgba(239, 108, 114, 0.34)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.arc(shipX, shipY, artR, 0, TAU);
      ctx.stroke();
    }
    if (showDrones) {
      ctx.strokeStyle = 'rgba(79, 209, 197, 0.34)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.arc(shipX, shipY, droneR, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  function paintOffscreenIndicators(view: PlayerView): void {
    const s = view.self_ship;
    const padX = 68;
    const padY = 66;
    const drawEdgePointer = (wx: number, wy: number, label: string, color: string) => {
      const px = sx(wx);
      const py = sy(wy);
      if (px >= 24 && px <= width - 24 && py >= 24 && py <= height - 24) return;
      const dx = px - cx;
      const dy = py - cy;
      const angle = Math.atan2(dy, dx);
      const maxX = Math.max(20, cx - padX);
      const maxY = Math.max(20, cy - padY);
      const scale = Math.min(
        Math.abs(dx) > 1e-3 ? maxX / Math.abs(dx) : Infinity,
        Math.abs(dy) > 1e-3 ? maxY / Math.abs(dy) : Infinity,
      );
      const ex = cx + dx * scale;
      const ey = cy + dy * scale;

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(angle);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-5, -5);
      ctx.lineTo(-2.5, 0);
      ctx.lineTo(-5, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.font = '700 10px "Space Grotesk", sans-serif';
      ctx.textAlign = ex > cx ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      const lx = ex + (ex > cx ? -13 : 13);
      fillTextShadowed(label, lx, ey, color, '#050a14');
      ctx.restore();
    };

    // 1. Active Warp Gates off-screen
    for (const g of view.gates) {
      if (g.status?.state === 'active') {
        const dist = Math.round(Math.hypot(g.pos.x - s.pos.x, g.pos.y - s.pos.y));
        drawEdgePointer(g.pos.x, g.pos.y, `${t('chart.offscreen_gate')} · ${dist} km`, '#5ce0a0');
      }
    }

    // 2. Nearby hostile threats (< 2200 km) off-screen
    for (const c of view.contacts) {
      const dist = Math.hypot(c.pos.x - s.pos.x, c.pos.y - s.pos.y);
      if (dist < 2200) {
        drawEdgePointer(c.pos.x, c.pos.y, `${c.name} · ${Math.round(dist)} km`, '#ff7b82');
      }
    }
    for (const e of view.entities ?? []) {
      const dist = Math.hypot(e.pos.x - s.pos.x, e.pos.y - s.pos.y);
      if (dist < 2200) {
        drawEdgePointer(e.pos.x, e.pos.y, `${e.name} · ${Math.round(dist)} km`, e.color);
      }
    }

    // 3. Own ship when user panned far away
    if (s.alive && !s.extracted && !followShip) {
      drawEdgePointer(s.pos.x, s.pos.y, t('chart.offscreen_ship'), s.color);
    }
  }

  function paintHoverRing(view: PlayerView, hover: ChartSelection | undefined): void {
    if (!hover || hover.kind === 'none') return;
    let hx = 0;
    let hy = 0;
    let hr = 18;
    let found = false;
    if (hover.kind === 'star') {
      const st = view.stars.find((item) => item.id === hover.starId);
      if (st) {
        hx = sx(st.pos.x);
        hy = sy(st.pos.y);
        hr = Math.max(12, st.radius * zoom + 6);
        found = true;
      }
    } else if (hover.kind === 'planet') {
      const p = view.planets.find((item) => item.id === hover.planetId);
      if (p) {
        hx = sx(p.pos.x);
        hy = sy(p.pos.y);
        hr = zoom <= PLANET_ICON_ZOOM_THRESHOLD ? 15 : Math.max(11, p.radius * zoom + 5);
        found = true;
      }
    } else if (hover.kind === 'gate') {
      const g = view.gates.find((item) => item.id === hover.gateId);
      if (g) {
        hx = sx(g.pos.x);
        hy = sy(g.pos.y);
        hr = Math.max(16, 44 * zoom + 6);
        found = true;
      }
    } else if (hover.kind === 'contact') {
      const c = view.contacts.find((item) => item.id === hover.shipId);
      if (c) {
        hx = sx(c.pos.x);
        hy = sy(c.pos.y);
        hr = 21;
        found = true;
      }
    } else if (hover.kind === 'entity') {
      const e = (view.entities ?? []).find((item) => item.id === hover.entityId);
      if (e) {
        hx = sx(e.pos.x);
        hy = sy(e.pos.y);
        hr = 23;
        found = true;
      }
    } else if (hover.kind === 'debris') {
      const d = view.debris.find((item) => item.id === hover.debrisId);
      if (d) {
        hx = sx(d.pos.x);
        hy = sy(d.pos.y);
        hr = 16;
        found = true;
      }
    } else if (hover.kind === 'wormhole') {
      const w = (view.wormholes ?? []).find((item) => item.id === hover.wormholeId);
      if (w) {
        hx = sx(w.pos.x);
        hy = sy(w.pos.y);
        hr = Math.max(15, w.radius * zoom + 6);
        found = true;
      }
    }
    if (!found) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 220, 178, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Cloud geometry is fixed for a galaxy. Keep the two translucent passes separate
  // so the live shroud still sits between them, and contours stay pixel-sharp.
  const dustLayers = new Map<number, HTMLCanvasElement>();
  const overviewLayers = new Map<number, HTMLCanvasElement>();
  const dustContours = new Map<number, Path2D[]>();
  let overviewZoom = 0;

  function paintDustPuffs(
    target: CanvasRenderingContext2D,
    cloud: DustCloud,
    aboveFog: boolean,
    scale: number,
    centerX: number,
    centerY: number,
  ): void {
    const screenScale = scale / zoom;
    const warm = cloud.seed % 2 === 0;
    const sprite = warm ? dustLobeWarm : dustLobeCool;
    const altSprite = warm ? dustLobeCool : dustLobeWarm;
    target.globalAlpha = aboveFog ? 0.30 : 0.88;
    for (let i = 0; i < cloud.lobes.length; i++) {
      const lobe = cloud.lobes[i]!;
      const lr = Math.max(8 * screenScale, lobe.radius * scale);
      const x = centerX + (lobe.x - cloud.center.x) * scale;
      const y = centerY + (lobe.y - cloud.center.y) * scale;
      if (target === ctx && !puffVisible(x, y, lr)) continue;
      const h = ((cloud.seed * 31 + i * 97) >>> 0) % 360;
      const rot = (h * Math.PI) / 180;
      const rx = lr * (1.18 + ((h % 23) / 23) * 0.28);
      const ry = lr * (0.88 + (((h * 7) % 19) / 19) * 0.22);
      target.save();
      target.translate(x, y);
      target.rotate(rot);
      target.drawImage(sprite, -rx, -ry, rx * 2, ry * 2);
      if (!aboveFog && lobe.radius * zoom > 14) {
        target.globalAlpha = 0.32;
        const ox = Math.cos(rot * 1.7) * lr * 0.24;
        const oy = Math.sin(rot * 1.3) * lr * 0.24;
        target.drawImage(altSprite, ox - lr * 0.72, oy - lr * 0.56, lr * 1.44, lr * 1.12);
      }
      target.restore();
    }
    target.globalAlpha = 1;
  }

  function puffVisible(x: number, y: number, radius: number): boolean {
    const dx = Math.max(0, -x, x - width);
    const dy = Math.max(0, -y, y - height);
    const reach = radius * 1.46 + 2;
    return dx * dx + dy * dy <= reach * reach;
  }

  function buildDustContours(cloud: DustCloud): Path2D[] {
    return cloud.lobes.map((lobe, i) => {
      const path = new Path2D();
      const phase = ((cloud.seed + i * 53) % 628) * 0.01;
      let drawing = false;
      for (let s = 0; s <= 40; s++) {
        const ang = (s / 40) * TAU;
        const dx = Math.cos(ang) * lobe.radius;
        const dy = Math.sin(ang) * lobe.radius;
        // Break the path wherever another lobe covers the contour.
        const inside = cloud.lobes.some((other, j) => {
          if (i === j) return false;
          const x = lobe.x + dx - other.x;
          const y = lobe.y + dy - other.y;
          return x * x + y * y < other.radius * other.radius * 0.985;
        });
        if (inside) {
          drawing = false;
          continue;
        }
        const wobble = 1 + 0.035 * Math.sin(3 * ang + phase) + 0.02 * Math.cos(5 * ang - phase * 1.4);
        const x = lobe.x + dx * wobble;
        const y = lobe.y + dy * wobble;
        if (drawing) path.lineTo(x, y);
        else path.moveTo(x, y);
        drawing = true;
      }
      return path;
    });
  }

  function paintDustClouds(view: PlayerView, aboveFog: boolean): void {
    const clouds = view.dust_clouds;
    if (!clouds || clouds.length === 0) return;
    // During continuous wheel zoom paint directly; cache only once scale settles.
    const changingZoom = overviewZoom !== zoom;
    if (changingZoom && aboveFog) {
      overviewLayers.clear();
      overviewZoom = zoom;
    }
    ctx.save();
    for (const cloud of clouds) {
      const cxScreen = sx(cloud.center.x);
      const cyScreen = sy(cloud.center.y);
      // Include the longest rotated puff (stretch < 1.46).
      const brScreen = cloud.bound_radius * 1.46 * zoom;
      if (
        cxScreen + brScreen < -40 ||
        cxScreen - brScreen > width + 40 ||
        cyScreen + brScreen < -40 ||
        cyScreen - brScreen > height + 40
      ) {
        continue;
      }
      const lobes = cloud.lobes;
      // Avoid blending a mostly transparent screen-sized texture at cloud edges.
      // Overview-sized wisps also need their screen-space minimum radius.
      let visible = 0;
      let small = false;
      for (const lobe of lobes) {
        const radius = lobe.radius * zoom;
        if (radius <= 14) small = true;
        if (puffVisible(sx(lobe.x), sy(lobe.y), Math.max(8, radius))) visible++;
      }
      if (!visible) continue;
      if (visible < 3 || (small && changingZoom)) {
        paintDustPuffs(ctx, cloud, aboveFog, zoom, cxScreen, cyScreen);
      } else {
        const layers = small ? overviewLayers : dustLayers;
        // Reserve room for the 8px minimum puff stretched by up to 1.46.
        const radius = small ? Math.ceil(brScreen + 12) : brScreen;
        const key = cloud.id * 2 + Number(aboveFog);
        let layer = layers.get(key);
        if (!layer) {
          layer = document.createElement('canvas');
          layer.width = layer.height = small ? Math.min(384, radius * 2) : 384;
          const target = layer.getContext('2d')!;
          const half = layer.width / 2;
          paintDustPuffs(target, cloud, aboveFog, half * zoom / radius, half, half);
          layers.set(key, layer);
        }
        ctx.globalAlpha = 1;
        ctx.drawImage(layer, cxScreen - radius, cyScreen - radius, radius * 2, radius * 2);
      }

      if (aboveFog) {
        const warm = cloud.seed % 2 === 0;
        let contours = dustContours.get(cloud.id);
        if (!contours) {
          contours = buildDustContours(cloud);
          dustContours.set(cloud.id, contours);
        }
        // Paths stay in world coordinates; line weight and dashes stay in CSS pixels.
        ctx.save();
        ctx.transform(zoom, 0, 0, zoom, sx(0), sy(0));
        ctx.globalAlpha = 0.28;
        ctx.strokeStyle = warm ? '#dca87c' : '#aaa2ea';
        ctx.lineWidth = 1.15 / zoom;
        ctx.setLineDash([6 / zoom, 7 / zoom]);
        for (let i = 0; i < lobes.length; i++) {
          const lobe = lobes[i]!;
          const r = lobe.radius * zoom;
          if (r >= 5 && circleIntersectsViewport(sx(lobe.x), sy(lobe.y), r, width, height, r * 0.07 + 2)) {
            ctx.stroke(contours[i]!);
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function paintBlackholes(view: PlayerView): void {
    const bhs = view.blackholes;
    if (!bhs || bhs.length === 0) return;
    for (const bh of bhs) {
      const x = sx(bh.pos.x);
      const y = sy(bh.pos.y);
      const r = Math.max(7, bh.radius * zoom);
      const gravR = 1650 * zoom;
      const bodyVisible = x >= -140 && x <= width + 140 && y >= -140 && y <= height + 140;
      const ringVisible = zoom > 0.1 && circleIntersectsViewport(x, y, gravR, width, height, 6);
      if (!bodyVisible && !ringVisible) continue;

      ctx.save();
      if (ringVisible) {
        ctx.strokeStyle = 'rgba(176, 118, 255, 0.26)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([6, 8]);
        ctx.beginPath();
        ctx.arc(x, y, gravR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (bodyVisible) {
        // Gravitational lensing aura
        const glowR = r * 4.4;
        ctx.drawImage(blackholeGlow, x - glowR, y - glowR, glowR * 2, glowR * 2);

        // Swirling accretion rings
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-exhaustTime * 2.8 + bh.id);
        ctx.strokeStyle = 'rgba(255, 196, 120, 0.85)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 2.1, r * 1.25, 0.35, 0, TAU);
        ctx.stroke();
        ctx.rotate(exhaustTime * 4.6);
        ctx.strokeStyle = 'rgba(198, 156, 255, 0.8)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.65, r * 1.45, -0.5, 0, TAU * 0.78);
        ctx.stroke();
        ctx.restore();

        // Pitch-black event horizon + bright photon ring
        ctx.fillStyle = '#030408';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = '#f3e8ff';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Countdown lifetime arc + pill
        const frac = Math.max(0, Math.min(1, bh.remaining / Math.max(0.1, bh.max_lifetime)));
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x, y, r + 6, -Math.PI / 2, -Math.PI / 2 + frac * TAU);
        ctx.stroke();

        const label = t('chart.blackhole_badge', { dur: formatDurationYears(bh.remaining) });
        ctx.font = '700 10px "Space Grotesk", sans-serif';
        const tw = ctx.measureText(label).width;
        const pw = tw + 12;
        const ph = 16;
        const py = y + r + 15;
        tracePillPath(x, py, pw, ph);
        ctx.fillStyle = 'rgba(26, 12, 46, 0.92)';
        ctx.fill();
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = '#ebd5ff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, py + 0.5);
        ctx.textBaseline = 'alphabetic';
      }
      ctx.restore();
    }
  }

  function paintBadgeProgress(
    bx: number,
    by: number,
    badgeW: number,
    badgeH: number,
    progress: number,
    workRequired: number,
    active: boolean,
  ): void {
    if (progress <= 0.05) return;
    const frac = Math.min(1, progress / Math.max(1, workRequired));
    const barW = Math.max(10, badgeW - 6);
    const barX = bx - barW * 0.5;
    const barY = by + badgeH * 0.5 + 2.5;
    ctx.save();
    ctx.fillStyle = 'rgba(7, 15, 27, 0.85)';
    ctx.fillRect(barX - 0.5, barY - 0.5, barW + 1, 3.2);
    ctx.fillStyle = active ? '#5ce0a0' : '#f6d57a';
    ctx.fillRect(barX, barY, barW * frac, 2.2);
    ctx.restore();
  }

  function paintHarvestEfficiencyGauge(
    bx: number,
    by: number,
    badgeW: number,
    badgeH: number,
    efficiency: number,
    maxEff: number,
    ramping: boolean,
    accent: string,
    hasSpBar: boolean,
    labelBelow = false,
  ): void {
    const cap = Math.max(1, maxEff);
    const frac = Math.max(0, Math.min(1, efficiency / cap));
    const barW = Math.max(24, badgeW);
    const barX = bx - barW * 0.5;
    const barY = by + badgeH * 0.5 + 2.5 + (hasSpBar ? 4.5 : 0);
    const fillColor = !ramping ? '#94a3b8' : efficiency < 0.995 ? '#f6d57a' : accent;
    ctx.save();
    ctx.fillStyle = 'rgba(7, 15, 27, 0.88)';
    ctx.fillRect(barX - 0.5, barY - 0.5, barW + 1, 3.6);
    ctx.fillStyle = fillColor;
    ctx.fillRect(barX, barY, barW * frac, 2.6);
    // 1.0x baseline tick mark
    const midX = barX + barW * (1 / cap);
    ctx.fillStyle = 'rgba(232, 238, 246, 0.72)';
    ctx.fillRect(midX - 0.5, barY - 0.4, 1, 3.4);
    if (zoom > 0.14) {
      ctx.font = '600 9px ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      if (labelBelow) {
        ctx.textAlign = 'center';
        fillTextShadowed(`${efficiency.toFixed(1)}×`, bx, barY + 9, fillColor, '#060c18');
      } else {
        ctx.textAlign = 'left';
        fillTextShadowed(`${efficiency.toFixed(1)}×`, bx + badgeW * 0.5 + 4, by + 0.5, fillColor, '#060c18');
      }
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
  }

  function paintTorpedoAim(x: number, y: number, velocity: Vec2): void {
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed === 0) return;
    // Show a velocity vector, never a destination or a straight-line flight prediction.
    const accent = ICON_COLORS.rocket;
    const length = Math.max(36, speed * zoom);
    const tipX = x + (velocity.x / speed) * length;
    const tipY = y + (velocity.y / speed) * length;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(velocity.y, velocity.x));
    ctx.beginPath();
    ctx.moveTo(17, 0);
    ctx.lineTo(length - 7, 0);
    ctx.strokeStyle = '#050a12';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(length, 0);
    ctx.lineTo(length - 14, -6);
    ctx.lineTo(length - 10, 0);
    ctx.lineTo(length - 14, 6);
    ctx.closePath();
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.font = '700 12px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = formatSpeedPerYear(speed);
    const w = ctx.measureText(label).width + 16;
    const bx = Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, tipX));
    // Keep the readout clear of the launch controls when aiming down on a small chart.
    const below = velocity.y > 0 && tipY + 46 < height - 176;
    const by = Math.max(14, Math.min(height - 14, tipY + (below ? 24 : -24)));
    tracePillPath(bx, by, w, 21);
    ctx.fillStyle = '#0a1421';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#e8eef6';
    ctx.fillText(label, bx, by + 0.5);
    ctx.restore();
  }

  function paintAbilityTargeting(view: PlayerView, target: AbilityTargetingOverlay | null | undefined): void {
    if (!target) return;
    const ship = view.self_ship;
    if (!ship.alive || ship.extracted) return;

    const shipX = sx(ship.pos.x);
    const shipY = sy(ship.pos.y);
    // Reproject even a stationary pointer after camera tracking, panning or zooming.
    const cursor = target.cursorClient;
    const offset = cursor ? aimVector(ship.pos, screenToWorld(cursor.x, cursor.y), target.range) : null;
    if (target.mode === 'torpedo') {
      if (offset) paintTorpedoAim(shipX, shipY, offset);
      return;
    }
    const rangePx = target.range * zoom;
    const isTeleport = target.mode === 'teleport';
    const accent = isTeleport ? '#4fd1c5' : '#c084fc';
    const accentFill = isTeleport ? 'rgba(79, 209, 197, 0.08)' : 'rgba(192, 132, 252, 0.09)';

    ctx.save();
    // Cast range zone around own ship
    ctx.fillStyle = accentFill;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(shipX, shipY, rangePx, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    if (offset) {
      const tx = shipX + offset.x * zoom;
      const ty = shipY + offset.y * zoom;

      // Link line from ship to target point
      ctx.strokeStyle = `${accent}aa`;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(shipX, shipY);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);

      // For blackhole, preview gravitational well zone
      if (!isTeleport) {
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.25)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 7]);
        ctx.beginPath();
        ctx.arc(tx, ty, 1650 * zoom, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Crisp reticle at clamped point
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(tx, ty, isTeleport ? 13 : 16, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath();
      ctx.moveTo(tx - 20, ty);
      ctx.lineTo(tx - 8, ty);
      ctx.moveTo(tx + 8, ty);
      ctx.lineTo(tx + 20, ty);
      ctx.moveTo(tx, ty - 20);
      ctx.lineTo(tx, ty - 8);
      ctx.moveTo(tx, ty + 8);
      ctx.lineTo(tx, ty + 20);
      ctx.stroke();
    }
    ctx.restore();
  }

  function getSelectionScreenAnchor(
    selection: ChartSelection,
    view: PlayerView,
  ): SelectionScreenAnchor | null {
    if (selection.kind === 'none') return null;
    if (selection.kind === 'star') {
      const s = view.stars.find((st) => st.id === selection.starId);
      if (!s) return null;
      return { x: sx(s.pos.x), y: sy(s.pos.y), radius: Math.max(12, s.radius * zoom) };
    }
    if (selection.kind === 'planet') {
      const p = view.planets.find((pl) => pl.id === selection.planetId);
      if (!p) return null;
      return { x: sx(p.pos.x), y: sy(p.pos.y), radius: Math.max(10, p.radius * zoom) };
    }
    if (selection.kind === 'gate') {
      const g = view.gates.find((gt) => gt.id === selection.gateId);
      if (!g) return null;
      return { x: sx(g.pos.x), y: sy(g.pos.y), radius: Math.max(16, 44 * zoom) };
    }
    if (selection.kind === 'contact') {
      const c = view.contacts.find((co) => co.id === selection.shipId);
      if (!c) return null;
      return { x: sx(c.pos.x), y: sy(c.pos.y), radius: 22 };
    }
    if (selection.kind === 'entity') {
      const e = (view.entities ?? []).find((en) => en.id === selection.entityId);
      if (!e) return null;
      return { x: sx(e.pos.x), y: sy(e.pos.y), radius: 24 };
    }
    if (selection.kind === 'debris') {
      const d = view.debris.find((db) => db.id === selection.debrisId);
      if (!d) return null;
      return { x: sx(d.pos.x), y: sy(d.pos.y), radius: 14 };
    }
    if (selection.kind === 'wormhole') {
      const w = (view.wormholes ?? []).find((wh) => wh.id === selection.wormholeId);
      if (!w) return null;
      return { x: sx(w.pos.x), y: sy(w.pos.y), radius: Math.max(14, w.radius * zoom) };
    }
    return null;
  }

  function paintNonCivEntity(
    e: NonCivEntityView,
    isTargeted: boolean,
    isSelected: boolean,
  ): void {
    const x = sx(e.pos.x);
    const y = sy(e.pos.y);
    if (x < -60 || x > width + 60 || y < -60 || y > height + 60) return;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(e.heading);

    // Subtle hostile drone aura
    const pulse = 0.24 + 0.12 * Math.sin(exhaustTime * 4.5 + e.id);
    ctx.strokeStyle = `rgba(255, 94, 108, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, TAU);
    ctx.stroke();

    // Twin engine glow
    if (e.engine_power > 0.05) {
      const flame = 6 + e.engine_power * 9;
      ctx.fillStyle = 'rgba(255, 134, 92, 0.78)';
      ctx.beginPath();
      ctx.moveTo(-9, -4.5);
      ctx.lineTo(-9 - flame, -3.5);
      ctx.lineTo(-9, -2);
      ctx.moveTo(-9, 2);
      ctx.lineTo(-9 - flame, 3.5);
      ctx.lineTo(-9, 4.5);
      ctx.closePath();
      ctx.fill();
    }

    // Armored sentinel drone hull: angular twin-blade silhouette distinct from civ ships.
    ctx.fillStyle = '#1b111a';
    ctx.strokeStyle = e.color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(5, -6);
    ctx.lineTo(8, -12);
    ctx.lineTo(-6, -11);
    ctx.lineTo(-10, -5);
    ctx.lineTo(-7, 0);
    ctx.lineTo(-10, 5);
    ctx.lineTo(-6, 11);
    ctx.lineTo(8, 12);
    ctx.lineTo(5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing crimson core
    ctx.fillStyle = '#ff8a75';
    ctx.beginPath();
    ctx.arc(1.5, 0, 3.2, 0, TAU);
    ctx.fill();
    ctx.restore();

    if (isTargeted || isSelected) {
      ctx.save();
      ctx.strokeStyle = isTargeted ? '#ff5e6c' : '#ffcc9c';
      ctx.lineWidth = 1.6;
      ctx.translate(x, y);
      // Diamond target lock reticle to distinguish autonomous hostiles from civ ships
      ctx.beginPath();
      ctx.moveTo(0, -25);
      ctx.lineTo(25, 0);
      ctx.lineTo(0, 25);
      ctx.lineTo(-25, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // Hull bar + name
    ctx.save();
    const hpFrac = Math.max(0, Math.min(1, e.hp / Math.max(1, e.max_hp)));
    const bw = 40;
    ctx.fillStyle = '#091322cc';
    ctx.fillRect(x - bw / 2, y + 17, bw, 4);
    ctx.fillStyle = hpFrac > 0.45 ? e.color : '#ffb469';
    ctx.fillRect(x - bw / 2, y + 17, bw * hpFrac, 4);

    if (zoom >= 0.16 || isSelected || isTargeted) {
      ctx.font = '600 10.5px "Space Grotesk", sans-serif';
      ctx.textAlign = 'center';
      fillTextShadowed(e.name, x, y - 17, e.color, '#060c18');
    }
    ctx.restore();
  }

  function paintContact(c: ContactShipView, isTargeted: boolean, isSelected: boolean): void {
    const x = sx(c.pos.x);
    const y = sy(c.pos.y);
    if (x < -50 || x > width + 50 || y < -50 || y > height + 50) return;

    paintShipShape(x, y, c.heading, c.color, c.engine_power, false, c.drone_jamming);

    if (isTargeted || isSelected) {
      ctx.save();
      ctx.strokeStyle = isTargeted ? '#f47272' : '#ffcc9c';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 22, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Compact hull bar + name
    ctx.save();
    const hpFrac = Math.max(0, Math.min(1, c.hp / Math.max(1, c.max_hp)));
    const bw = 34;
    ctx.fillStyle = '#091322cc';
    ctx.fillRect(x - bw / 2, y + 15, bw, 3.5);
    ctx.fillStyle = hpFrac > 0.45 ? c.color : '#f47272';
    ctx.fillRect(x - bw / 2, y + 15, bw * hpFrac, 3.5);

    ctx.font = '600 11px "Space Grotesk", sans-serif';
    ctx.textAlign = 'center';
    fillTextShadowed(c.name, x, y - 15, c.color, '#060c18');
    ctx.restore();
  }

  const starFogStates: FogState[] = [];

  function draw(
    view: PlayerView,
    selection: ChartSelection,
    showVectors: boolean,
    dt: number,
    opts: ChartDrawOptions,
  ): void {
    exhaustTime += dt;
    const ship = view.self_ship;
    lastMapHalf = view.map_half_size;

    if (ship.id !== lastShipId || view.tick < lastTick) {
      damageFloats.length = 0;
      hitSparks.length = 0;
      prevHpByShip.clear();
      prevHpByEntity.clear();
      selfHitFlash = 0;
      lastShipId = ship.id;
    }
    lastTick = view.tick;

    // Detect combat damage deltas to spawn crisp floating damage numbers & impact sparks
    const prevSelfHp = prevHpByShip.get(ship.id);
    if (prevSelfHp !== undefined && prevSelfHp - ship.hp >= 1.0 && !ship.taking_wall_damage) {
      spawnImpactFx(ship.pos.x, ship.pos.y, prevSelfHp - ship.hp, true);
    }
    prevHpByShip.set(ship.id, ship.hp);
    for (const c of view.contacts) {
      const prevC = prevHpByShip.get(c.id);
      if (prevC !== undefined && prevC - c.hp >= 1.0) {
        spawnImpactFx(c.pos.x, c.pos.y, prevC - c.hp, false);
      }
      prevHpByShip.set(c.id, c.hp);
    }
    for (const e of view.entities ?? []) {
      const prevE = prevHpByEntity.get(e.id);
      if (prevE !== undefined && prevE - e.hp >= 1.0) {
        spawnImpactFx(e.pos.x, e.pos.y, prevE - e.hp, false);
      }
      prevHpByEntity.set(e.id, e.hp);
    }
    for (let i = damageFloats.length - 1; i >= 0; i -= 1) {
      const df = damageFloats[i]!;
      df.age += dt;
      if (df.age >= df.ttl) damageFloats.splice(i, 1);
    }
    for (let i = hitSparks.length - 1; i >= 0; i -= 1) {
      const sp = hitSparks[i]!;
      sp.age += dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.age >= sp.ttl) hitSparks.splice(i, 1);
    }
    if (selfHitFlash > 0) selfHitFlash = Math.max(0, selfHitFlash - dt * 2.2);

    // Always record historical traces (even when overlay toggle is off) so enabling it reveals full history.
    traceMemory.sync(view, Boolean(opts.revealMap));

    if (followShip) {
      cameraX = ship.pos.x;
      cameraY = ship.pos.y;
    }

    const wormholeStabilized = hasCatalogTech(
      ship.completed_tech_mask,
      'wormhole_stabilization',
      opts.catalog,
    );
    const wormholeVision = hasCatalogTech(
      ship.completed_tech_mask,
      'deep_scan_array',
      opts.catalog,
    );

    paintBackground();
    paintDustClouds(view, false);
    if (!opts.revealMap) {
      fog.sync(view, wormholeVision);
      fog.paintFovIllumination(ctx, view, sx, sy, zoom, width, height, wormholeVision);
    }

    const shipAlive = ship.alive && !ship.extracted;
    const starRampMargin = opts.catalog?.star_harvest_ramp_margin ?? 190;
    const planetRangeFactor = opts.catalog?.planet_extract_range_factor ?? 2.6;
    const planetRangeBonus = opts.catalog?.planet_extract_range_bonus ?? 95;
    const planetRampRatio = opts.catalog?.planet_harvest_ramp_ratio ?? 0.72;
    const harvestEffMax = opts.catalog?.harvest_eff_max ?? 2.0;
    const activeStop = ship.route[0];

    // 1. Stars + orbital rings + coronas (drawn under fog so explored/unexplored dim naturally)
    for (let i = 0; i < view.stars.length; i++) {
      const star = view.stars[i]!;
      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const r = Math.max(4.5, star.radius * zoom);
      const margin = r * 4.5 + 40;
      if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;
      const state = opts.revealMap
        ? 'fov'
        : fog.classifyPoint(star.pos.x, star.pos.y, view, wormholeVision);
      starFogStates[i] = state;

      // Gravity contour rings when zoomed in (skip for unexplored stars behind shroud)
      if (zoom > 0.14 && state !== 'unexplored') {
        let savedRings = false;
        for (const mult of [2.1, 3.3, 4.6]) {
          const ringR = r * mult;
          if (!circleIntersectsViewport(x, y, ringR, width, height, 3)) continue;
          if (!savedRings) {
            ctx.save();
            ctx.strokeStyle = star.is_pulsar ? '#b794ff44' : '#819ac636';
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 6]);
            savedRings = true;
          }
          ctx.beginPath();
          ctx.arc(x, y, ringR, 0, TAU);
          ctx.stroke();
        }
        if (savedRings) {
          ctx.setLineDash([]);
          ctx.restore();
        }

        // Inner harvest ramp threshold ring when harvesting, selecting, or targeting this star
        const starSelected = selection.kind === 'star' && selection.starId === star.id;
        const starRefueling =
          shipAlive &&
          ship.rates.refueling_star === star.id &&
          (ship.rates.star_harvest_ramping || ship.rates.flows.fuel_in_solar > 0.15);
        const starOrdered = activeStop?.kind === 'orbit_star' && activeStop.star_id === star.id;
        if (starSelected || starRefueling || starOrdered) {
          const rampR = (star.radius + starRampMargin) * zoom;
          if (circleIntersectsViewport(x, y, rampR, width, height, 4)) {
            ctx.save();
            ctx.strokeStyle =
              starRefueling && ship.rates.star_harvest_ramping
                ? 'rgba(242, 182, 109, 0.52)'
                : 'rgba(242, 182, 109, 0.24)';
            ctx.lineWidth = starRefueling && ship.rates.star_harvest_ramping ? 1.3 : 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.arc(x, y, rampR, 0, TAU);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }
        }
      }

      // Corona
      let corona = coronas.get(star.style);
      if (!corona) {
        corona = paintCorona(star.style);
        coronas.set(star.style, corona);
      }
      const glowR = r * (star.is_pulsar ? 3.8 : 2.9);
      ctx.drawImage(corona, x - glowR, y - glowR, glowR * 2, glowR * 2);

      // Rare Pulse Star rotating twin relativistic beams (pre-baked beam sprite)
      if (star.is_pulsar) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(exhaustTime * 1.45 + star.id);
        const beamLen = Math.max(36, r * 4.4);
        const beamThickness = Math.max(2, r * 0.22);
        ctx.drawImage(pulsarBeam, -beamLen, -beamThickness * 0.5, beamLen * 2, beamThickness);
        ctx.restore();
      }

      // At overview scale a 9–12px body doesn't need a unique procedural surface.
      const sprite = r <= 6
        ? getSprite(star.style, star.style, true, 6, 0)
        : getSprite(
            `star-${star.id}-${star.style}-${star.seed}-${Math.round(star.radius)}`,
            star.style,
            true,
            star.radius,
            star.seed,
          );
      ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);

      // Star resource icon badge (shown for explored/FOV stars; includes attached special project icon)
      if (state !== 'unexplored') {
        const baseStarIcons = star.is_pulsar ? STAR_PULSAR_ICONS : STAR_FUEL_ICONS;
        const starSp = view.special_projects.find(
          (sp) => sp.host.kind === 'star' && sp.host.star_id === star.id,
        );
        const starIcons = starSp
          ? [...baseStarIcons, specialProjectMapIcon(starSp)]
          : baseStarIcons;
        const starIconSize = zoom <= PLANET_ICON_ZOOM_THRESHOLD ? 10.5 : 12;
        const starBadgeH = resourceBadgeSize(starIcons.length, starIconSize).h;
        const showStarGauge =
          shipAlive &&
          ship.rates.refueling_star === star.id &&
          (ship.rates.star_harvest_ramping || ship.rates.flows.fuel_in_solar > 0.15);
        const hasSpBar = Boolean(starSp && starSp.progress > 0.05);
        const badgeLift = (showStarGauge ? 6 : 0) + (hasSpBar && showStarGauge ? 4.5 : 0);
        const badgeY = y - r - starBadgeH * 0.5 - 4 - badgeLift;
        const starBadge = paintResourceBadge(x, badgeY, starIcons, {
          iconSize: starIconSize,
          alpha: state === 'fov' ? 1 : 0.85,
          borderColor: starSp
            ? specialProjectBorderColor(starSp)
            : star.is_pulsar
              ? '#b38cf7aa'
              : `${ICON_COLORS.flame}99`,
        });
        if (starSp) {
          paintBadgeProgress(
            x,
            badgeY,
            starBadge.w,
            starBadge.h,
            starSp.progress,
            starSp.work_required,
            starSp.active,
          );
        }
        if (showStarGauge) {
          paintHarvestEfficiencyGauge(
            x,
            badgeY,
            starBadge.w,
            starBadge.h,
            ship.rates.star_harvest_efficiency,
            harvestEffMax,
            ship.rates.star_harvest_ramping,
            '#f2b66d',
            hasSpBar,
          );
        }
      }
    }

    // 2. Memoized / visible planets (drawn under fog so explored planets dim smoothly)
    const compactPlanets = zoom <= PLANET_ICON_ZOOM_THRESHOLD;
    for (const p of view.planets) {
      const x = sx(p.pos.x);
      const y = sy(p.pos.y);
      const r = Math.max(3, p.radius * zoom);
      if (x < -40 || x > width + 40 || y < -40 || y > height + 40) continue;

      const selected = selection.kind === 'planet' && selection.planetId === p.id;
      const planetExtracting = shipAlive && ship.rates.extracting_planet === p.id;
      const planetOrdered = activeStop?.kind === 'orbit_planet' && activeStop.planet_id === p.id;
      const planetHarvestColor =
        p.kind === 'habitable' ? '#5ce0a0' : p.kind === 'rocky' ? '#df9b74' : '#4fd1c5';
      const star = view.stars.find((s) => s.id === p.star_id);
      const planetSp = view.special_projects.find(
        (sp) => sp.host.kind === 'planet' && sp.host.planet_id === p.id,
      );
      const basePlanetIcons = PLANET_RESOURCE_ICONS[p.kind];
      const planetIcons = planetSp
        ? [...basePlanetIcons, specialProjectMapIcon(planetSp)]
        : basePlanetIcons;
      const spBorder = planetSp ? specialProjectBorderColor(planetSp) : undefined;
      const badgeAlpha = p.currently_visible ? 1 : 0.88;
      const hasSpBar = Boolean(planetSp && planetSp.progress > 0.05);

      // Faint orbit ring around parent star
      if (star && zoom > 0.14) {
        const starX = sx(star.pos.x);
        const starY = sy(star.pos.y);
        const orbitR = p.orbit_range * zoom;
        if (circleIntersectsViewport(starX, starY, orbitR, width, height, 2)) {
          ctx.strokeStyle = p.currently_visible ? '#7c96b82c' : '#7c96b822';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(starX, starY, orbitR, 0, TAU);
          ctx.stroke();
        }
      }

      if (compactPlanets) {
        // Zoomed out past threshold: render resource icon(s) instead of the planet sphere
        const iconSize = Math.max(10, Math.min(12.5, 9.5 + zoom * 14));
        const badge = paintResourceBadge(x, y, planetIcons, {
          iconSize,
          alpha: badgeAlpha,
          selected,
          ...(spBorder ? { borderColor: spBorder } : {}),
        });
        if (planetSp) {
          paintBadgeProgress(
            x,
            y,
            badge.w,
            badge.h,
            planetSp.progress,
            planetSp.work_required,
            planetSp.active,
          );
        }
        if (planetExtracting) {
          paintHarvestEfficiencyGauge(
            x,
            y,
            badge.w,
            badge.h,
            ship.rates.planet_harvest_efficiency,
            harvestEffMax,
            ship.rates.planet_harvest_ramping,
            planetHarvestColor,
            hasSpBar,
            true,
          );
        }

        if (selected && p.currently_visible) {
          ctx.save();
          ctx.font = '500 10px "Space Grotesk", sans-serif';
          ctx.textAlign = 'left';
          fillTextShadowed(p.name, x + badge.w * 0.5 + 6, y + 3, '#ffcc9c', '#060c18');
          ctx.restore();
        }
      } else {
        // Extraction halo and inner ramp proximity ring for active/selected/targeted planet
        if (selected || planetExtracting || planetOrdered) {
          const extractR = (p.radius * planetRangeFactor + planetRangeBonus) * zoom;
          const rampR = extractR * planetRampRatio;
          if (circleIntersectsViewport(x, y, extractR, width, height, 4)) {
            ctx.save();
            ctx.strokeStyle = `${planetHarvestColor}24`;
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 5]);
            ctx.beginPath();
            ctx.arc(x, y, extractR, 0, TAU);
            ctx.stroke();

            ctx.strokeStyle =
              planetExtracting && ship.rates.planet_harvest_ramping
                ? `${planetHarvestColor}88`
                : `${planetHarvestColor}44`;
            ctx.lineWidth = planetExtracting && ship.rates.planet_harvest_ramping ? 1.3 : 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.arc(x, y, rampR, 0, TAU);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }
        }

        ctx.save();
        if (!p.currently_visible) ctx.globalAlpha = 0.85;
        if (p.kind === 'ringed') paintRings(ctx, x, y, r, -0.34, false);
        const sprite = getSprite(
          `planet-${p.id}-${p.kind}-${p.seed}-${Math.round(p.radius)}`,
          p.kind,
          false,
          p.radius,
          p.seed,
        );
        ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
        if (p.kind === 'ringed') paintRings(ctx, x, y, r, -0.34, true);
        ctx.restore();

        if (selected && p.currently_visible) {
          ctx.strokeStyle = '#ffcc9c';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, y, r + 6, 0, TAU);
          ctx.stroke();
        }

        // Resource icon(s) around the planet (including any attached special project icon)
        const iconSize = 11;
        const badgeH = resourceBadgeSize(planetIcons.length, iconSize).h;
        const planetBadgeLift = (planetExtracting ? 6 : 0) + (hasSpBar && planetExtracting ? 4.5 : 0);
        const badgeY = y - r - badgeH * 0.5 - 4 - planetBadgeLift;
        const badge = paintResourceBadge(x, badgeY, planetIcons, {
          iconSize,
          alpha: badgeAlpha,
          ...(spBorder ? { borderColor: spBorder } : {}),
        });
        if (planetSp) {
          paintBadgeProgress(
            x,
            badgeY,
            badge.w,
            badge.h,
            planetSp.progress,
            planetSp.work_required,
            planetSp.active,
          );
        }
        if (planetExtracting) {
          paintHarvestEfficiencyGauge(
            x,
            badgeY,
            badge.w,
            badge.h,
            ship.rates.planet_harvest_efficiency,
            harvestEffMax,
            ship.rates.planet_harvest_ramping,
            planetHarvestColor,
            hasSpBar,
          );
        }

        if (zoom > 0.24 || (selected && p.currently_visible)) {
          ctx.save();
          ctx.font = '500 10px "Space Grotesk", sans-serif';
          ctx.textAlign = 'left';
          fillTextShadowed(
            p.name,
            x + r + 7,
            y + 3,
            selected ? '#ffcc9c' : BODY_LOOKS[p.kind].ink,
            '#060c18',
          );
          ctx.restore();
        }
      }
    }

    // 3. RTS Fog of War overlay (unexplored shroud -> explored/Lv2 veil -> clear live Lv1 FOV)
    if (!opts.revealMap) {
      fog.paintOverlay(ctx, view, cameraX, cameraY, zoom, width, height, wormholeVision);
      paintDustClouds(view, true);
      fog.paintPerimeters(ctx, view, sx, sy, zoom, width, height, wormholeVision);
    } else {
      paintDustClouds(view, true);
    }

    // 4. Over-fog strategic beacons, star labels, and selected memoized planet highlight
    paintStarBeaconsAboveFog(view, selection, starFogStates);
    if (selection.kind === 'planet') {
      const sp = view.planets.find((pl) => pl.id === selection.planetId && !pl.currently_visible);
      if (sp) {
        const px = sx(sp.pos.x);
        const py = sy(sp.pos.y);
        const pr = Math.max(3, sp.radius * zoom);
        ctx.save();
        ctx.strokeStyle = '#ffcc9c';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, compactPlanets ? 14 : pr + 6, 0, TAU);
        ctx.stroke();
        ctx.font = '500 10px "Space Grotesk", sans-serif';
        ctx.textAlign = 'left';
        fillTextShadowed(sp.name, px + (compactPlanets ? 18 : pr + 8), py + 3, '#ffcc9c', '#060c18');
        ctx.restore();
      }
    }

    // 5. Death walls, Wormholes & Warp Gates (strategic overlay stays readable across all fog zones)
    paintDeathWalls(view);
    paintWormholes(view, selection, opts.hover, wormholeStabilized, wormholeVision);
    paintWarpGates(view, selection, opts.catalog);

    // 5b. Historical movement traces (self + observed rival civs) when toggled on
    if (opts.showTraces) {
      paintMovementTraces(ctx, traceMemory, view, sx, sy, zoom, width, height);
    }

    // 6. Route, trajectory preview, harvest/dock tethers, and weapon range rings
    if (!opts.revealMap && ship.alive && !ship.extracted) {
      paintWeaponRanges(view, opts.catalog, Boolean(opts.showWeaponRanges));
      paintActivityTethers(view);
      paintRouteAndPreview(view);
    }

    // Hover ring feedback
    paintHoverRing(view, opts.hover);

    // 7. Combat objects (mini blackholes, debris, torpedoes, tracers, damage numbers)
    paintBlackholes(view);
    paintCombatObjects(view, selection);

    // 8. Visible enemy contacts & non-civ entities
    for (const c of view.contacts) {
      paintContact(
        c,
        ship.target_ship === c.id,
        selection.kind === 'contact' && selection.shipId === c.id,
      );
    }
    for (const e of view.entities ?? []) {
      paintNonCivEntity(
        e,
        ship.target_entity === e.id,
        selection.kind === 'entity' && selection.entityId === e.id,
      );
    }

    // 9. Own ship + thrust command arrow / acceleration breakdown
    if (ship.alive && !ship.extracted) {
      const shipX = sx(ship.pos.x);
      const shipY = sy(ship.pos.y);
      const thrustMag = Math.hypot(ship.thrust.x, ship.thrust.y);

      if (!showVectors && thrustMag > 0.02) {
        ctx.save();
        ctx.translate(shipX, shipY);
        ctx.rotate(Math.atan2(ship.thrust.y, ship.thrust.x));
        const len = Math.max(28, thrustMag * THRUST_DRAG_RANGE);
        ctx.strokeStyle = `${ship.color}cc`;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(18, 0);
        ctx.lineTo(len, 0);
        ctx.moveTo(len - 6, -4);
        ctx.lineTo(len, 0);
        ctx.lineTo(len - 6, 4);
        ctx.stroke();
        ctx.restore();
      }

      paintShipShape(
        shipX,
        shipY,
        ship.heading,
        ship.color,
        ship.engine_power,
        true,
        ship.drone_jamming,
      );

      if (opts.revealMap) {
        // In full-galaxy view, clearly identify the ship currently feeding the channel panels.
        ctx.save();
        ctx.font = '600 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        fillTextShadowed(ship.name, shipX, shipY - 17, ship.color, '#060c18');
        ctx.restore();
      }

      // Hull HP bar + readout directly under player's ship
      {
        const hpFrac = Math.max(0, Math.min(1, ship.hp / Math.max(1, ship.max_hp)));
        const bw = 42;
        const bh = 4;
        const bx = shipX - bw / 2;
        const by = shipY + 21;
        const hpColor = hpFrac > 0.45 ? '#5ce0a0' : hpFrac > 0.25 ? '#f2b66d' : '#ef6c72';

        ctx.save();
        ctx.fillStyle = 'rgba(7, 15, 27, 0.88)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
        ctx.fillStyle = hpColor;
        ctx.fillRect(bx, by, bw * hpFrac, bh);
        ctx.strokeStyle = 'rgba(68, 96, 128, 0.65)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);

        ctx.font = '600 9.5px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        fillTextShadowed(
          `${Math.ceil(ship.hp)}/${Math.round(ship.max_hp)}`,
          shipX,
          by + bh + 3,
          hpFrac <= 0.35 ? '#ff9ea4' : '#d5e4f5',
          '#050a14',
        );
        ctx.restore();
      }

      if (showVectors) {
        paintAccelerationVectors(view);
      }
    }

    paintAbilityTargeting(view, opts.abilityTarget);

    // 9. Off-screen directional indicators (open gates, nearby threats, own ship)
    paintOffscreenIndicators(view);

    // 10. Subtle screen-edge danger pulse when taking wall damage or hostile fire
    const dangerAlpha = ship.taking_wall_damage
      ? 0.24 + 0.1 * Math.sin(exhaustTime * 8)
      : selfHitFlash * 0.22;
    if (!opts.revealMap && dangerAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = dangerAlpha;
      ctx.fillStyle = dangerVignette;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  return {
    resize,
    resetFog,
    hydrateHistory,
    syncTrace,
    getTraceMemory: () => traceMemory,
    draw,
    hitTest,
    getSelectionScreenAnchor,
    screenToWorld,
    worldToScreen,
    isNearOwnShip,
    computeThrustFromDrag,
    panBy,
    focusWorldPoint,
    zoomBy,
    stepZoom,
    canStepZoom,
    setGalaxyOverview,
    centerOnShip,
    isFollowingShip: () => followShip,
    getZoom: () => zoom,
  };
}
