import { TAU } from './art.ts';
import type { PlayerView } from '../protocol.ts';

export type FogState = 'unexplored' | 'explored' | 'fov';

export interface FogStamp {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface FogSyncResult {
  readonly reset: boolean;
  readonly stamps: readonly FogStamp[];
}

export interface MaskClipRect {
  readonly srcX: number;
  readonly srcY: number;
  readonly srcW: number;
  readonly srcH: number;
  readonly dstX: number;
  readonly dstY: number;
  readonly dstW: number;
  readonly dstH: number;
}

const GRID_SIZE = 128;
const MASK_SIZE = 512;
const WORLD_EXTENT_FACTOR = 1.35;
const MAX_SEGMENT_STEPS = 24;

function computeLayoutFingerprint(view: PlayerView): string {
  const stars = view.stars;
  if (stars.length === 0) return '0';
  const first = stars[0]!;
  const last = stars[stars.length - 1]!;
  return `${stars.length}:${first.id}:${first.seed}:${last.id}:${last.seed}`;
}

/**
 * Pure world-space exploration tracker for RTS-style three-state fog of war:
 * - unexplored: never swept by sensors (and outside live pulsar exposure)
 * - explored: previously swept by sensors, outside current live FOV
 * - fov: currently within ship sensor range or Rare Pulse Star exposure zone
 */
export class FogMemory {
  private readonly grid = new Uint8Array(GRID_SIZE * GRID_SIZE);
  private worldExtent = 5600 * WORLD_EXTENT_FACTOR;
  private initialized = false;
  private lastShipId = -1;
  private lastTick = -1;
  private lastMapHalf = -1;
  private lastLayoutKey = '';
  private hasStampedShip = false;
  private lastStampX = 0;
  private lastStampY = 0;
  private lastStampRadius = 0;

  getWorldExtent(): number {
    return this.worldExtent;
  }

  reset(mapHalf = 5600): void {
    this.grid.fill(0);
    this.worldExtent = Math.max(1000, mapHalf * WORLD_EXTENT_FACTOR);
    this.initialized = false;
    this.lastShipId = -1;
    this.lastTick = -1;
    this.lastMapHalf = -1;
    this.lastLayoutKey = '';
    this.hasStampedShip = false;
    this.lastStampX = 0;
    this.lastStampY = 0;
    this.lastStampRadius = 0;
  }

  private markGridCircle(wx: number, wy: number, radius: number): void {
    if (radius <= 0) return;
    const ext = this.worldExtent;
    const span = ext * 2;
    const scale = GRID_SIZE / span;
    const cx = (wx + ext) * scale;
    const cy = (wy + ext) * scale;
    const rCells = radius * scale;
    const rSq = rCells * rCells;
    const minX = Math.max(0, Math.floor(cx - rCells));
    const maxX = Math.min(GRID_SIZE - 1, Math.ceil(cx + rCells));
    const minY = Math.max(0, Math.floor(cy - rCells));
    const maxY = Math.min(GRID_SIZE - 1, Math.ceil(cy + rCells));

    for (let gy = minY; gy <= maxY; gy++) {
      const dy = gy + 0.5 - cy;
      const dySq = dy * dy;
      const rowOffset = gy * GRID_SIZE;
      for (let gx = minX; gx <= maxX; gx++) {
        const dx = gx + 0.5 - cx;
        if (dx * dx + dySq <= rSq) {
          this.grid[rowOffset + gx] = 1;
        }
      }
    }
  }

  private pushStamp(stamps: FogStamp[], x: number, y: number, radius: number): void {
    if (radius <= 0) return;
    this.markGridCircle(x, y, radius);
    stamps.push({ x, y, radius });
  }

  /**
   * Reconstruct explored fog memory directly from authoritative simulation sweep stamps
   * (used on POV switches, replay timeline seeks, and mid-match snapshots).
   */
  hydrate(view: PlayerView, stamps: readonly FogStamp[]): FogSyncResult {
    const ship = view.self_ship;
    this.reset(view.map_half_size);
    this.initialized = true;
    this.lastShipId = ship.id;
    this.lastTick = view.tick;
    this.lastMapHalf = view.map_half_size;
    this.lastLayoutKey = computeLayoutFingerprint(view);

    const out: FogStamp[] = [];
    for (const stamp of stamps) {
      this.pushStamp(out, stamp.x, stamp.y, stamp.radius);
    }
    const last = out[out.length - 1];
    if (last) {
      this.hasStampedShip = true;
      this.lastStampX = last.x;
      this.lastStampY = last.y;
      this.lastStampRadius = last.radius;
    }
    if (ship.alive && ship.sensor_range > 0) {
      const r = ship.sensor_range;
      if (
        !this.hasStampedShip ||
        Math.hypot(ship.pos.x - this.lastStampX, ship.pos.y - this.lastStampY) >= 4 ||
        r - this.lastStampRadius >= 4
      ) {
        this.pushStamp(out, ship.pos.x, ship.pos.y, r);
        this.hasStampedShip = true;
        this.lastStampX = ship.pos.x;
        this.lastStampY = ship.pos.y;
        this.lastStampRadius = r;
      }
    }
    return { reset: true, stamps: out };
  }

  sync(view: PlayerView): FogSyncResult {
    const ship = view.self_ship;
    const layoutKey = computeLayoutFingerprint(view);
    const needsReset =
      !this.initialized ||
      ship.id !== this.lastShipId ||
      view.tick < this.lastTick ||
      view.map_half_size !== this.lastMapHalf ||
      layoutKey !== this.lastLayoutKey;

    const stamps: FogStamp[] = [];

    if (needsReset) {
      this.reset(view.map_half_size);
      this.initialized = true;
      this.lastShipId = ship.id;
      this.lastMapHalf = view.map_half_size;
      this.lastLayoutKey = layoutKey;

      // Seed explored memory from any previously surveyed non-pulsar systems or memoized planets
      // (supports mid-match reconnects and static Storybook snapshots).
      const starSeedRadius = Math.min(Math.max(920, ship.sensor_range * 0.58), 1400);
      for (const star of view.stars) {
        if (star.surveyed && !star.is_pulsar) {
          this.pushStamp(stamps, star.pos.x, star.pos.y, starSeedRadius);
        }
      }
      for (const planet of view.planets) {
        if (!planet.currently_visible) {
          this.pushStamp(stamps, planet.pos.x, planet.pos.y, Math.max(460, planet.orbit_range * 0.9));
        }
      }
    }

    this.lastTick = view.tick;

    if (ship.alive && ship.sensor_range > 0) {
      const r = ship.sensor_range;
      if (!this.hasStampedShip) {
        this.pushStamp(stamps, ship.pos.x, ship.pos.y, r);
        this.hasStampedShip = true;
        this.lastStampX = ship.pos.x;
        this.lastStampY = ship.pos.y;
        this.lastStampRadius = r;
      } else {
        const dx = ship.pos.x - this.lastStampX;
        const dy = ship.pos.y - this.lastStampY;
        const dist = Math.hypot(dx, dy);
        const moveThresh = Math.max(20, r * 0.04);
        const radiusGrowth = r - this.lastStampRadius;

        if (dist >= moveThresh || radiusGrowth >= 12) {
          const stepDist = Math.max(32, r * 0.16);
          if (dist > stepDist) {
            const steps = Math.min(MAX_SEGMENT_STEPS, Math.ceil(dist / stepDist));
            for (let s = 1; s <= steps; s++) {
              const t = s / steps;
              const sr = this.lastStampRadius + (r - this.lastStampRadius) * t;
              this.pushStamp(stamps, this.lastStampX + dx * t, this.lastStampY + dy * t, sr);
            }
          } else {
            this.pushStamp(stamps, ship.pos.x, ship.pos.y, r);
          }
          this.lastStampX = ship.pos.x;
          this.lastStampY = ship.pos.y;
          this.lastStampRadius = r;
        }
      }
    }

    return { reset: needsReset, stamps };
  }

  isExplored(wx: number, wy: number): boolean {
    const ext = this.worldExtent;
    const gx = Math.floor(((wx + ext) / (ext * 2)) * GRID_SIZE);
    const gy = Math.floor(((wy + ext) / (ext * 2)) * GRID_SIZE);
    if (gx < 0 || gx >= GRID_SIZE || gy < 0 || gy >= GRID_SIZE) return false;
    return this.grid[gy * GRID_SIZE + gx] !== 0;
  }

  classifyPoint(wx: number, wy: number, view: PlayerView): FogState {
    const ship = view.self_ship;
    if (ship.alive && ship.sensor_range > 0) {
      const dx = wx - ship.pos.x;
      const dy = wy - ship.pos.y;
      if (dx * dx + dy * dy <= ship.sensor_range * ship.sensor_range) {
        return 'fov';
      }
    }
    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      const dx = wx - star.pos.x;
      const dy = wy - star.pos.y;
      if (dx * dx + dy * dy <= star.exposure_radius * star.exposure_radius) {
        return 'fov';
      }
    }
    return this.isExplored(wx, wy) ? 'explored' : 'unexplored';
  }
}

/**
 * Computes the visible intersection between the world-space explored mask
 * (covering [-worldExtent, +worldExtent]) and the current camera viewport.
 */
export function computeMaskClipRect(
  worldExtent: number,
  maskSize: number,
  cameraX: number,
  cameraY: number,
  zoom: number,
  viewportW: number,
  viewportH: number,
): MaskClipRect | null {
  if (worldExtent <= 0 || zoom <= 0 || viewportW <= 0 || viewportH <= 0) return null;
  const cx = viewportW * 0.5;
  const cy = viewportH * 0.5;
  const viewMinX = cameraX - cx / zoom;
  const viewMaxX = cameraX + (viewportW - cx) / zoom;
  const viewMinY = cameraY - cy / zoom;
  const viewMaxY = cameraY + (viewportH - cy) / zoom;

  const clipMinX = Math.max(-worldExtent, viewMinX);
  const clipMaxX = Math.min(worldExtent, viewMaxX);
  const clipMinY = Math.max(-worldExtent, viewMinY);
  const clipMaxY = Math.min(worldExtent, viewMaxY);

  if (clipMaxX <= clipMinX || clipMaxY <= clipMinY) return null;

  const span = worldExtent * 2;
  const srcX = ((clipMinX + worldExtent) / span) * maskSize;
  const srcY = ((clipMinY + worldExtent) / span) * maskSize;
  const srcW = ((clipMaxX - clipMinX) / span) * maskSize;
  const srcH = ((clipMaxY - clipMinY) / span) * maskSize;

  const dstX = cx + (clipMinX - cameraX) * zoom;
  const dstY = cy + (clipMinY - cameraY) * zoom;
  const dstW = (clipMaxX - clipMinX) * zoom;
  const dstH = (clipMaxY - clipMinY) * zoom;

  return { srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH };
}

function makeOffscreen(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Offscreen Canvas 2D unavailable');
  return { canvas, ctx };
}

function createUnexploredHatchPattern(targetCtx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = 24;
  const { canvas, ctx } = makeOffscreen(tile, tile);
  // Subtle tactical uncharted shroud diagonal hatch
  ctx.strokeStyle = 'rgba(94, 134, 186, 0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-4, tile + 4);
  ctx.lineTo(tile + 4, -4);
  ctx.moveTo(-4, 4);
  ctx.lineTo(4, -4);
  ctx.moveTo(tile - 4, tile + 4);
  ctx.lineTo(tile + 4, tile - 4);
  ctx.stroke();

  // Faint chart cross-dots inside uncharted shroud
  ctx.fillStyle = 'rgba(110, 152, 204, 0.11)';
  ctx.fillRect(11, 11, 1.5, 1.5);

  return targetCtx.createPattern(canvas, 'repeat');
}

export interface FogOfWarRenderer {
  reset(): void;
  hydrate(view: PlayerView, stamps: readonly FogStamp[]): void;
  sync(view: PlayerView): void;
  classifyPoint(wx: number, wy: number, view: PlayerView): FogState;
  paintFovIllumination(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    sx: (wx: number) => number,
    sy: (wy: number) => number,
    zoom: number,
    width: number,
    height: number,
  ): void;
  paintOverlay(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    cameraX: number,
    cameraY: number,
    zoom: number,
    width: number,
    height: number,
  ): void;
  paintPerimeters(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    sx: (wx: number) => number,
    sy: (wy: number) => number,
    zoom: number,
    width: number,
    height: number,
  ): void;
}

export function createFogOfWarRenderer(): FogOfWarRenderer {
  const memory = new FogMemory();
  const explored = makeOffscreen(MASK_SIZE, MASK_SIZE);
  const fog = makeOffscreen(1, 1);
  const hatchPattern = createUnexploredHatchPattern(fog.ctx);

  function stampExploredCircle(stamp: FogStamp): void {
    const ext = memory.getWorldExtent();
    const scale = MASK_SIZE / (ext * 2);
    const mx = (stamp.x + ext) * scale;
    const my = (stamp.y + ext) * scale;
    const mr = Math.max(1.5, stamp.radius * scale);

    const g = explored.ctx.createRadialGradient(mx, my, mr * 0.86, mx, my, mr);
    g.addColorStop(0, 'rgba(255, 255, 255, 1)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    explored.ctx.fillStyle = g;
    explored.ctx.beginPath();
    explored.ctx.arc(mx, my, mr, 0, TAU);
    explored.ctx.fill();
  }

  function carveSoftCircle(
    target: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    w: number,
    h: number,
  ): void {
    if (r <= 1) return;
    if (x + r < 0 || x - r > w || y + r < 0 || y - r > h) return;
    const inner = Math.max(0, r * 0.92);
    const g = target.createRadialGradient(x, y, inner, x, y, r);
    g.addColorStop(0, 'rgba(255, 255, 255, 1)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    target.fillStyle = g;
    target.beginPath();
    target.arc(x, y, r, 0, TAU);
    target.fill();
  }

  function reset(): void {
    memory.reset();
    explored.ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
  }

  function hydrate(view: PlayerView, stamps: readonly FogStamp[]): void {
    const res = memory.hydrate(view, stamps);
    explored.ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    for (const stamp of res.stamps) {
      stampExploredCircle(stamp);
    }
  }

  function sync(view: PlayerView): void {
    const res = memory.sync(view);
    if (res.reset) {
      explored.ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    }
    for (const stamp of res.stamps) {
      stampExploredCircle(stamp);
    }
  }

  function paintFovIllumination(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    sx: (wx: number) => number,
    sy: (wy: number) => number,
    zoom: number,
    width: number,
    height: number,
  ): void {
    ctx.save();
    const ship = view.self_ship;
    if (ship.alive && ship.sensor_range > 0) {
      const x = sx(ship.pos.x);
      const y = sy(ship.pos.y);
      const r = ship.sensor_range * zoom;
      if (x + r >= 0 && x - r <= width && y + r >= 0 && y - r <= height && r > 1) {
        const g = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
        g.addColorStop(0, 'rgba(116, 226, 242, 0.045)');
        g.addColorStop(0.84, 'rgba(116, 226, 242, 0.068)');
        g.addColorStop(1, 'rgba(116, 226, 242, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
      }
    }

    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const er = star.exposure_radius * zoom;
      if (x + er < 0 || x - er > width || y + er < 0 || y - er > height || er <= 1) continue;
      const g = ctx.createRadialGradient(x, y, er * 0.12, x, y, er);
      g.addColorStop(0, 'rgba(183, 148, 255, 0.09)');
      g.addColorStop(0.84, 'rgba(183, 148, 255, 0.05)');
      g.addColorStop(1, 'rgba(183, 148, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, er, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function paintOverlay(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    cameraX: number,
    cameraY: number,
    zoom: number,
    width: number,
    height: number,
  ): void {
    const fw = Math.max(1, Math.round(width));
    const fh = Math.max(1, Math.round(height));
    if (fog.canvas.width !== fw || fog.canvas.height !== fh) {
      fog.canvas.width = fw;
      fog.canvas.height = fh;
    }

    const fctx = fog.ctx;
    fctx.save();
    fctx.globalCompositeOperation = 'source-over';
    fctx.globalAlpha = 1;
    fctx.clearRect(0, 0, fw, fh);

    // 1. Unexplored shroud base + subtle tactical uncharted hatch
    fctx.fillStyle = 'rgba(2, 5, 11, 0.84)';
    fctx.fillRect(0, 0, fw, fh);
    if (hatchPattern) {
      fctx.fillStyle = hatchPattern;
      fctx.fillRect(0, 0, fw, fh);
    }

    // 2. Carve explored areas cleanly out of the unexplored shroud
    const clip = computeMaskClipRect(
      memory.getWorldExtent(),
      MASK_SIZE,
      cameraX,
      cameraY,
      zoom,
      fw,
      fh,
    );
    if (clip) {
      fctx.globalCompositeOperation = 'destination-out';
      fctx.drawImage(
        explored.canvas,
        clip.srcX,
        clip.srcY,
        clip.srcW,
        clip.srcH,
        clip.dstX,
        clip.dstY,
        clip.dstW,
        clip.dstH,
      );
    }

    // 3. Fill explored fog veil behind remaining unexplored shroud (leaves unexplored dark+hatched,
    //    explored smoothly veiled with no hatch)
    fctx.globalCompositeOperation = 'destination-over';
    fctx.fillStyle = 'rgba(5, 11, 22, 0.42)';
    fctx.fillRect(0, 0, fw, fh);

    // 4. Carve live Current FOV (ship sensors + Rare Pulse Star exposure zones) completely clear
    fctx.globalCompositeOperation = 'destination-out';
    const cx = fw * 0.5;
    const cy = fh * 0.5;
    const ship = view.self_ship;
    if (ship.alive && ship.sensor_range > 0) {
      carveSoftCircle(
        fctx,
        cx + (ship.pos.x - cameraX) * zoom,
        cy + (ship.pos.y - cameraY) * zoom,
        ship.sensor_range * zoom,
        fw,
        fh,
      );
    }
    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      carveSoftCircle(
        fctx,
        cx + (star.pos.x - cameraX) * zoom,
        cy + (star.pos.y - cameraY) * zoom,
        star.exposure_radius * zoom,
        fw,
        fh,
      );
    }
    fctx.restore();

    ctx.drawImage(fog.canvas, 0, 0, width, height);
  }

  function paintPerimeters(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    sx: (wx: number) => number,
    sy: (wy: number) => number,
    zoom: number,
    width: number,
    height: number,
  ): void {
    ctx.save();
    const ship = view.self_ship;
    if (ship.alive && ship.sensor_range > 0) {
      const shipX = sx(ship.pos.x);
      const shipY = sy(ship.pos.y);
      const sensorR = ship.sensor_range * zoom;
      if (shipX + sensorR >= -4 && shipX - sensorR <= width + 4 && shipY + sensorR >= -4 && shipY - sensorR <= height + 4) {
        // Subtle luminous outer halo on the live FOV edge
        ctx.strokeStyle = 'rgba(116, 226, 242, 0.14)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(shipX, shipY, sensorR, 0, TAU);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(116, 226, 242, 0.52)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        ctx.arc(shipX, shipY, sensorR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Rare Pulse Star exposure perimeters (pierces fog of war!)
    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const er = star.exposure_radius * zoom;
      if (x + er < -4 || x - er > width + 4 || y + er < -4 || y - er > height + 4) continue;

      ctx.strokeStyle = 'rgba(183, 148, 255, 0.16)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(x, y, er, 0, TAU);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(183, 148, 255, 0.58)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(x, y, er, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  return {
    reset,
    hydrate,
    sync,
    classifyPoint: (wx, wy, view) => memory.classifyPoint(wx, wy, view),
    paintFovIllumination,
    paintOverlay,
    paintPerimeters,
  };
}
