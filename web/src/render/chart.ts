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
  type FogState,
} from './fogOfWar.ts';
import { MovementTraceMemory, paintMovementTraces } from './movementTrace.ts';
import { t } from '../i18n/index.ts';
import type {
  ChartSelection,
  ContactShipView,
  PlanetKind,
  PlayerView,
  StarStyle,
  StaticCatalog,
  Vec2,
  ViewHistory,
} from '../protocol.ts';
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
];
const PLANET_RESOURCE_ICONS: Record<PlanetKind, readonly MapResourceIcon[]> = {
  habitable: [{ icon: 'leaf', color: ICON_COLORS.leaf }],
  rocky: [{ icon: 'diamond', color: ICON_COLORS.diamond }],
  ringed: [
    { icon: 'flame', color: ICON_COLORS.flame },
    { icon: 'diamond', color: ICON_COLORS.diamond },
  ],
};

const wrap = (n: number, len: number) => ((n % len) + len) % len;

export interface ChartDrawOptions {
  readonly catalog: StaticCatalog;
  readonly hover?: ChartSelection;
  readonly showWeaponRanges?: boolean;
  readonly showTraces?: boolean;
  readonly revealMap?: boolean;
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
  const backdropCtx = backdropCanvas.getContext('2d');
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
    const iconKey = icons.length === 1 ? icons[0]!.icon : icons.map((e) => e.icon).join('+');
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

    // Bake static sky + vignette into a compact aspect-matched backdrop canvas.
    const maxDim = Math.max(width, height);
    const scale = maxDim > 960 ? 960 / maxDim : 1;
    const bw = Math.max(1, Math.round(width * scale));
    const bh = Math.max(1, Math.round(height * scale));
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
    // 4. Discovered Planets (generous body + floating resource badge hitbox)
    for (const p of view.planets) {
      const px = sx(p.pos.x);
      const py = sy(p.pos.y);
      const iconCount = PLANET_RESOURCE_ICONS[p.kind].length;
      if (zoom <= PLANET_ICON_ZOOM_THRESHOLD) {
        const hitX = iconCount > 1 ? 22 : 17;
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
      const starBadgeH = resourceBadgeSize(1, zoom <= PLANET_ICON_ZOOM_THRESHOLD ? 10.5 : 12).h;
      const badgeY = stY - sr - starBadgeH * 0.5 - 4;
      if (Math.hypot(pt.x - stX, pt.y - badgeY) <= 14) {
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
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#57719819';
      ctx.beginPath();
      for (let x = left; x < width; x += spacing) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = top; y < height; y += spacing) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();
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
      const r = Math.max(11, 44 * zoom);
      const status = g.status;
      const dockR = (status?.state === 'active' ? catalog.gate_extract_radius : catalog.gate_dock_radius) * zoom;
      const bodyVisible = x >= -80 && x <= width + 80 && y >= -80 && y <= height + 80;
      const dockVisible = zoom > 0.16 && circleIntersectsViewport(x, y, dockR, width, height, 4);
      if (!bodyVisible && !dockVisible) continue;

      const selected = selection.kind === 'gate' && selection.gateId === g.id;
      let ink = '#94a8c4'; // Unknown (hidden behind fog of war)
      if (status?.state === 'dormant') ink = '#cbd5e1';
      else if (status?.state === 'activating') ink = status.by_ship === view.self_ship.id ? '#74e2f2' : '#f7be7c';
      else if (status?.state === 'active') ink = '#74e2f2';

      ctx.save();
      ctx.translate(x, y);

      // Active portal energy vortex (pre-baked glow sprite)
      if (bodyVisible && status?.state === 'active') {
        const pulse = 0.78 + 0.22 * Math.sin(exhaustTime * 5.2);
        const vr = r * 1.45;
        ctx.globalAlpha = pulse;
        ctx.drawImage(gateGlow, -vr, -vr, vr * 2, vr * 2);
        ctx.globalAlpha = 1;
      }

      // Dock zone ring when zoomed in and intersecting viewport
      if (dockVisible) {
        ctx.strokeStyle = `${ink}44`;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.arc(0, 0, dockR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (bodyVisible) {
        // Octagonal elder gate frame
        ctx.rotate(status?.state === 'active' ? exhaustTime * 0.45 : Math.PI / 8);
        ctx.strokeStyle = selected ? '#ffcc9c' : ink;
        ctx.lineWidth = selected ? 2.4 : 1.75;
        if (!status) ctx.setLineDash([3, 3]);
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i * TAU) / 8;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);

        // Activation progress arc
        if (status?.state === 'activating') {
          ctx.rotate(-Math.PI / 8);
          const frac = Math.min(1, status.progress / catalog.gate_activate_time);
          ctx.strokeStyle = `${ink}55`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, 0, r + 6, 0, TAU);
          ctx.stroke();
          ctx.strokeStyle = ink;
          ctx.beginPath();
          ctx.arc(0, 0, r + 6, -Math.PI / 2, -Math.PI / 2 + frac * TAU);
          ctx.stroke();
        }
      }

      ctx.restore();

      if (bodyVisible) {
        // Label
        ctx.save();
        ctx.font = '600 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        const badge =
          status === null
            ? `${g.name} [?]`
            : status.state === 'active'
              ? `${g.name} ★`
              : status.state === 'activating'
                ? `${g.name} ${gateActivationPercent(status, catalog)}%`
                : g.name;
        fillTextShadowed(badge, x, y - r - 8, selected ? '#ffcc9c' : ink, '#060c18');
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
      ctx.beginPath();
      ctx.moveTo(sx(pts[0]!), sy(pts[1]!));
      for (let i = 2; i < pts.length; i += 2) {
        ctx.lineTo(sx(pts[i]!), sy(pts[i + 1]!));
      }
      ctx.stroke();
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
      if (stop.kind === 'waypoint') {
        tx = sx(stop.x);
        ty = sy(stop.y);
      } else if (stop.kind === 'orbit_star') {
        const s = view.stars.find((st) => st.id === stop.star_id);
        if (!s) return;
        tx = sx(s.pos.x);
        ty = sy(s.pos.y);
        const locked = idx === 0 && view.self_ship.nav_mode === 'orbiting';
        ctx.strokeStyle = locked ? '#5ce0a0cc' : '#74e2f288';
        ctx.lineWidth = locked ? 1.8 : 1.3;
        if (!locked) ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.arc(tx, ty, stop.radius * zoom, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (stop.kind === 'orbit_planet') {
        const p = view.planets.find((pl) => pl.id === stop.planet_id);
        if (!p) return;
        tx = sx(p.pos.x);
        ty = sy(p.pos.y);
        const locked = idx === 0 && view.self_ship.nav_mode === 'orbiting';
        ctx.strokeStyle = locked ? '#5ce0a0e0' : '#6ee7a899';
        ctx.lineWidth = locked ? 1.8 : 1.3;
        if (!locked) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(tx, ty, stop.radius * zoom, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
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
      }

      // Route leg line
      ctx.strokeStyle = '#74e2f244';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);

      // Waypoint diamond node
      if (stop.kind === 'waypoint') {
        ctx.fillStyle = '#74e2f2';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 5);
        ctx.lineTo(tx + 5, ty);
        ctx.lineTo(tx, ty + 5);
        ctx.lineTo(tx - 5, ty);
        ctx.closePath();
        ctx.fill();
        ctx.font = '600 10px ui-monospace, monospace';
        ctx.fillStyle = '#d6f4fb';
        ctx.fillText(String(idx + 1), tx + 8, ty + 3);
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
      if (d.salvage_progress > 0.01) {
        ctx.rotate(-(exhaustTime * 0.4 + d.id));
        ctx.strokeStyle = '#6ee7a8';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, 13, -Math.PI / 2, -Math.PI / 2 + d.salvage_progress * TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Mines
    for (const m of view.mines) {
      const x = sx(m.pos.x);
      const y = sy(m.pos.y);
      if (x < -30 || x > width + 30 || y < -30 || y > height + 30) continue;
      const pulse = 0.65 + 0.35 * Math.sin(exhaustTime * 7 + m.id);
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = m.is_friendly ? '#74e2f2' : '#f47272';
      ctx.globalAlpha = m.armed ? pulse : 0.45;
      ctx.beginPath();
      ctx.arc(0, 0, 3.8, 0, TAU);
      ctx.fill();
      if (m.armed && zoom > 0.2) {
        ctx.strokeStyle = m.is_friendly ? '#74e2f244' : '#f4727255';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, 78 * zoom, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Combat tracers & mine blasts
    for (const tr of view.tracers) {
      const frac = Math.max(0, tr.ttl / tr.max_ttl);
      ctx.save();
      if (tr.kind === 'mine_blast') {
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
      view.contacts.some((c) => Math.hypot(c.pos.x - s.pos.x, c.pos.y - s.pos.y) < 1650);
    if (!forceShow && !hasNearbyThreat) return;

    let maxArtillery = 0;
    let maxDrones = 0;
    if (catalog) {
      for (const slot of s.slots) {
        if (slot.state !== 'active' || !slot.enabled) continue;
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
    } else if (hover.kind === 'debris') {
      const d = view.debris.find((item) => item.id === hover.debrisId);
      if (d) {
        hx = sx(d.pos.x);
        hy = sy(d.pos.y);
        hr = 16;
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

    paintBackground();
    if (!opts.revealMap) {
      fog.sync(view);
      fog.paintFovIllumination(ctx, view, sx, sy, zoom, width, height);
    }

    // Pre-classify star visibility for this frame (unexplored / explored / fov)
    const starFogStates: FogState[] = new Array(view.stars.length);

    // 1. Stars + orbital rings + coronas (drawn under fog so explored/unexplored dim naturally)
    for (let i = 0; i < view.stars.length; i++) {
      const star = view.stars[i]!;
      const state = opts.revealMap ? 'fov' : fog.classifyPoint(star.pos.x, star.pos.y, view);
      starFogStates[i] = state;

      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const r = Math.max(4.5, star.radius * zoom);
      const margin = r * 4.5 + 40;
      if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;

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

      // Star sphere sprite
      const sprite = getSprite(
        `star-${star.id}-${star.style}-${star.seed}-${Math.round(star.radius)}`,
        star.style,
        true,
        star.radius,
        star.seed,
      );
      ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);

      // Star resource icon badge (shown for explored/FOV stars; hidden until uncharted star is explored)
      if (state !== 'unexplored') {
        const starIcons = star.is_pulsar ? STAR_PULSAR_ICONS : STAR_FUEL_ICONS;
        const starIconSize = zoom <= PLANET_ICON_ZOOM_THRESHOLD ? 10.5 : 12;
        const starBadgeH = resourceBadgeSize(starIcons.length, starIconSize).h;
        paintResourceBadge(x, y - r - starBadgeH * 0.5 - 4, starIcons, {
          iconSize: starIconSize,
          alpha: state === 'fov' ? 1 : 0.85,
          borderColor: star.is_pulsar ? '#b38cf7aa' : `${ICON_COLORS.flame}99`,
        });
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
      const star = view.stars.find((s) => s.id === p.star_id);
      const planetIcons = PLANET_RESOURCE_ICONS[p.kind];
      const badgeAlpha = p.currently_visible ? 1 : 0.88;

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
        });

        if (selected && p.currently_visible) {
          ctx.save();
          ctx.font = '500 10px "Space Grotesk", sans-serif';
          ctx.textAlign = 'left';
          fillTextShadowed(p.name, x + badge.w * 0.5 + 6, y + 3, '#ffcc9c', '#060c18');
          ctx.restore();
        }
      } else {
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

        // Resource icon(s) around the planet
        const iconSize = 11;
        const badgeH = resourceBadgeSize(planetIcons.length, iconSize).h;
        paintResourceBadge(x, y - r - badgeH * 0.5 - 4, planetIcons, {
          iconSize,
          alpha: badgeAlpha,
        });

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

    // 3. RTS Fog of War overlay (unexplored shroud -> explored veil -> clear live FOV)
    if (!opts.revealMap) {
      fog.paintOverlay(ctx, view, cameraX, cameraY, zoom, width, height);
      fog.paintPerimeters(ctx, view, sx, sy, zoom, width, height);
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

    // 5. Death walls & Warp Gates (strategic overlay stays readable across all fog zones)
    paintDeathWalls(view);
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

    // 7. Combat objects (debris, mines, tracers, damage numbers)
    paintCombatObjects(view, selection);

    // 8. Visible enemy contacts
    for (const c of view.contacts) {
      paintContact(
        c,
        ship.target_ship === c.id,
        selection.kind === 'contact' && selection.shipId === c.id,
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
