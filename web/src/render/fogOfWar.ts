import { makeGlow, TAU } from './art.ts';
import type { DustCloud, PlanetView, PlayerView, StarView, WormholeView } from '../protocol.ts';

export type FogState = 'unexplored' | 'explored' | 'fov';

export interface FogStamp {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** `null` = unclipped star-system circle; number = directional dust attenuation mult (defaults to Lv1). */
  readonly dustMult?: number | null;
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

export const DUST_LV1_MULT = 0.1;
export const DUST_LV2_MULT = 0.4;
export const DEFAULT_LV2_MULT = 2.2;
export const WORMHOLE_VISION_FACTOR = 0.8;
export const SYSTEM_REVEAL_GRACE = 160;

export interface WormholeFovSource {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/**
 * Effective sensor radius projected out of `exitWh` when observing from `view.self_ship.pos`
 * through `exitWh`'s partner wormhole (80% remaining sensor distance, respecting cosmic dust).
 */
export function wormholeVisionRadius(
  view: PlayerView,
  exitWh: WormholeView,
  range: number,
  visionMult: number,
): number {
  const wormholes = view.wormholes;
  if (range <= 0 || !wormholes || wormholes.length === 0) return 0;
  const direct = wormholes[exitWh.partner_id];
  const entry =
    direct && direct.id === exitWh.partner_id
      ? direct
      : wormholes.find((w) => w.id === exitWh.partner_id);
  if (!entry) return 0;
  const ship = view.self_ship;
  const dx = entry.pos.x - ship.pos.x;
  const dy = entry.pos.y - ship.pos.y;
  if (dx * dx + dy * dy >= range * range) return 0;
  const dEntry = dustOpticalDistance(
    ship.pos.x,
    ship.pos.y,
    entry.pos.x,
    entry.pos.y,
    visionMult,
    view.dust_clouds ?? [],
  );
  if (dEntry >= range) return 0;
  return (range - dEntry) * WORMHOLE_VISION_FACTOR;
}

export function collectWormholeFovSources(
  view: PlayerView,
  wormholeVision: boolean,
): WormholeFovSource[] {
  const ship = view.self_ship;
  const wormholes = view.wormholes;
  if (!wormholeVision || !ship.alive || ship.sensor_range <= 0 || !wormholes || wormholes.length === 0) {
    return [];
  }
  const out: WormholeFovSource[] = [];
  for (const wh of wormholes) {
    const radius = wormholeVisionRadius(view, wh, ship.sensor_range, DUST_LV1_MULT);
    if (radius > 1) {
      out.push({ id: wh.id, x: wh.pos.x, y: wh.pos.y, radius });
    }
  }
  return out;
}

const GRID_SIZE = 128;
const MASK_SIZE = 512;
const FOG_RESOLUTION_SCALE = 0.5;
const WORLD_EXTENT_FACTOR = 1.35;
const MAX_SEGMENT_STEPS = 24;
const JUMP_DISCONTINUITY_MIN_DIST = 240;
const JUMP_DISCONTINUITY_KM_PER_TICK = 22;
const VIS_RAY_COUNT = 144;

function isWormholeJump(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  wormholes: readonly WormholeView[],
): boolean {
  const direct = Math.hypot(toX - fromX, toY - fromY);
  if (direct < JUMP_DISCONTINUITY_MIN_DIST || wormholes.length === 0) return false;
  for (const entry of wormholes) {
    const directPartner = wormholes[entry.partner_id];
    const exit =
      directPartner && directPartner.id === entry.partner_id
        ? directPartner
        : wormholes.find((w) => w.id === entry.partner_id);
    if (!exit) continue;
    const via =
      Math.hypot(entry.pos.x - fromX, entry.pos.y - fromY) +
      Math.hypot(toX - exit.pos.x, toY - exit.pos.y);
    if (via < direct * 0.5) return true;
  }
  return false;
}

function segmentCircleInterval(
  ox: number,
  oy: number,
  ux: number,
  uy: number,
  segLen: number,
  cx: number,
  cy: number,
  radius: number,
): [number, number] | null {
  const ocx = ox - cx;
  const ocy = oy - cy;
  const b = ocx * ux + ocy * uy;
  const c = ocx * ocx + ocy * ocy - radius * radius;
  const disc = b * b - c;
  if (disc <= 0) return null;
  const root = Math.sqrt(disc);
  const t0 = Math.max(0, -b - root);
  const t1 = Math.min(segLen, -b + root);
  return t1 > t0 ? [t0, t1] : null;
}

/**
 * Exact optical distance along segment `(ox, oy) -> (tx, ty)` through cosmic dust clouds,
 * matching `vv-core::world::Galaxy::dust_optical_distance`.
 */
export function dustOpticalDistance(
  ox: number,
  oy: number,
  tx: number,
  ty: number,
  visionMult: number,
  clouds: readonly DustCloud[],
): number {
  const dx = tx - ox;
  const dy = ty - oy;
  const distSq = dx * dx + dy * dy;
  if (distSq < 1e-12 || clouds.length === 0) return Math.sqrt(distSq);
  const dist = Math.sqrt(distSq);
  const invD = 1 / dist;
  const ux = dx * invD;
  const uy = dy * invD;

  const intervals: [number, number][] = [];
  for (const cloud of clouds) {
    if (!segmentCircleInterval(ox, oy, ux, uy, dist, cloud.center.x, cloud.center.y, cloud.bound_radius)) {
      continue;
    }
    for (const lobe of cloud.lobes) {
      const iv = segmentCircleInterval(ox, oy, ux, uy, dist, lobe.x, lobe.y, lobe.radius);
      if (iv) intervals.push(iv);
    }
  }
  if (intervals.length === 0) return dist;
  intervals.sort((a, b) => a[0] - b[0]);

  let dustLen = 0;
  let curA = intervals[0]![0];
  let curB = intervals[0]![1];
  for (let i = 1; i < intervals.length; i++) {
    const [a, b] = intervals[i]!;
    if (a <= curB) {
      if (b > curB) curB = b;
    } else {
      dustLen += curB - curA;
      curA = a;
      curB = b;
    }
  }
  dustLen += curB - curA;

  const clearLen = Math.max(0, dist - dustLen);
  return clearLen + dustLen / Math.max(0.01, visionMult);
}

/**
 * Computes exact effective sight distance along unit ray `(ux, uy)` from `(ox, oy)`
 * given `baseRange` and dust attenuation multiplier (`0.1` for Lv1, `0.4` for Lv2).
 */
export function dustRayReach(
  ox: number,
  oy: number,
  ux: number,
  uy: number,
  baseRange: number,
  visionMult: number,
  clouds: readonly DustCloud[],
): number {
  if (baseRange <= 0 || clouds.length === 0) return Math.max(0, baseRange);
  const intervals: [number, number][] = [];
  for (const cloud of clouds) {
    if (!segmentCircleInterval(ox, oy, ux, uy, baseRange, cloud.center.x, cloud.center.y, cloud.bound_radius)) {
      continue;
    }
    for (const lobe of cloud.lobes) {
      const iv = segmentCircleInterval(ox, oy, ux, uy, baseRange, lobe.x, lobe.y, lobe.radius);
      if (iv) intervals.push(iv);
    }
  }
  if (intervals.length === 0) return baseRange;
  intervals.sort((a, b) => a[0] - b[0]);

  const invMult = 1 / Math.max(0.01, visionMult);
  let budget = baseRange;
  let pos = 0;
  let idx = 0;
  while (idx < intervals.length) {
    let a = intervals[idx]![0];
    let b = intervals[idx]![1];
    idx += 1;
    while (idx < intervals.length && intervals[idx]![0] <= b) {
      if (intervals[idx]![1] > b) b = intervals[idx]![1];
      idx += 1;
    }
    // Clear space before this dust span
    const clearGap = Math.max(0, a - pos);
    if (budget <= clearGap) {
      return pos + budget;
    }
    budget -= clearGap;
    pos = a;
    // Dust span (each km costs 1/visionMult of budget)
    const dustSpan = Math.max(0, b - pos);
    const dustCost = dustSpan * invMult;
    if (budget <= dustCost) {
      return pos + budget * visionMult;
    }
    budget -= dustCost;
    pos = b;
  }
  return Math.min(baseRange, pos + budget);
}

/**
 * Computes a world-space visibility polygon `[x0, y0, x1, y1, ...]` around `(ox, oy)`
 * if any dust cloud overlaps `baseRange`; returns `null` when space is clear (fast circle path).
 */
export function computeVisibilityPolygon(
  ox: number,
  oy: number,
  baseRange: number,
  visionMult: number,
  clouds: readonly DustCloud[],
  rayCount = VIS_RAY_COUNT,
): Float64Array | null {
  if (baseRange <= 0 || clouds.length === 0) return null;
  let relevant: DustCloud[] | null = null;
  for (const cloud of clouds) {
    const dx = cloud.center.x - ox;
    const dy = cloud.center.y - oy;
    const reach = baseRange + cloud.bound_radius;
    if (dx * dx + dy * dy <= reach * reach) {
      (relevant ??= []).push(cloud);
    }
  }
  if (!relevant) return null;

  const pts = new Float64Array(rayCount * 2);
  let distorted = false;
  for (let i = 0; i < rayCount; i++) {
    const ang = (i / rayCount) * TAU;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    const r = dustRayReach(ox, oy, ux, uy, baseRange, visionMult, relevant);
    if (r < baseRange - 0.5) distorted = true;
    pts[i * 2] = ox + ux * r;
    pts[i * 2 + 1] = oy + uy * r;
  }
  return distorted ? pts : null;
}

/**
 * Returns true if the rectangle [0, width] x [0, height] lies strictly inside
 * the circle centered at (cx, cy) with radius `r`.
 */
export function isViewportInsideCircle(
  cx: number,
  cy: number,
  r: number,
  width: number,
  height: number,
): boolean {
  if (r <= 0 || width <= 0 || height <= 0) return false;
  const maxDx = Math.max(Math.abs(cx), Math.abs(width - cx));
  const maxDy = Math.max(Math.abs(cy), Math.abs(height - cy));
  return maxDx * maxDx + maxDy * maxDy < r * r;
}

/**
 * Returns true if the stroked perimeter of a circle intersects the viewport
 * (accounting for stroke `margin`). Rejects circles both outside the viewport
 * and circles so large that they completely enclose the viewport.
 */
export function circleIntersectsViewport(
  cx: number,
  cy: number,
  r: number,
  width: number,
  height: number,
  margin = 0,
): boolean {
  if (r <= 0 || width <= 0 || height <= 0) return false;
  if (cx + r < -margin || cx - r > width + margin || cy + r < -margin || cy - r > height + margin) {
    return false;
  }
  const innerR = r - margin;
  if (innerR > 0 && isViewportInsideCircle(cx, cy, innerR, width, height)) {
    return false;
  }
  return true;
}

function computeLayoutFingerprint(view: PlayerView): string {
  const stars = view.stars;
  if (stars.length === 0) return '0';
  const first = stars[0]!;
  const last = stars[stars.length - 1]!;
  return `${stars.length}:${first.id}:${first.seed}:${last.id}:${last.seed}`;
}

function effectiveLv2Range(view: PlayerView): number {
  const ship = view.self_ship;
  return ship.sensor_range_lv2 > 0 ? ship.sensor_range_lv2 : ship.sensor_range * DEFAULT_LV2_MULT;
}

/**
 * Computes the "been there" reveal radius of a star system: from the star center out to
 * its furthest orbiting planet plus grace margin (or star radius + 220 km if planetless).
 */
export function starSystemRevealRadius(
  star: StarView,
  planets: readonly PlanetView[],
): number {
  let maxOrbit = 0;
  for (const p of planets) {
    if (p.star_id !== star.id) continue;
    const reach = p.orbit_range + p.radius;
    if (reach > maxOrbit) maxOrbit = reach;
  }
  return Math.max(star.radius + 220, maxOrbit > 0 ? maxOrbit + SYSTEM_REVEAL_GRACE : 0);
}

/**
 * Pure world-space exploration tracker for RTS-style three-state fog of war with Lv1/Lv2 vision:
 * - unexplored: never swept by Lv1 sensors and not part of an Lv2-discovered star system
 * - explored: previously swept by Lv1 flight path, OR any star system revealed by Lv2 vision
 *   (marked from star center to furthest orbiting planet + grace; space between systems stays uncharted)
 * - fov: currently within ship Lv1 sensor reach (attenuated by cosmic dust) or Rare Pulse Star exposure zone
 */
export class FogMemory {
  private readonly grid = new Uint8Array(GRID_SIZE * GRID_SIZE);
  private readonly stampedStars = new Map<number, number>();
  private readonly stampedWormholes = new Map<number, number>();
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
  private hasPrevShip = false;
  private prevShipX = 0;
  private prevShipY = 0;

  getWorldExtent(): number {
    return this.worldExtent;
  }

  reset(mapHalf = 5600): void {
    this.grid.fill(0);
    this.stampedStars.clear();
    this.stampedWormholes.clear();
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
    this.hasPrevShip = false;
    this.prevShipX = 0;
    this.prevShipY = 0;
  }

  private markGridCircle(
    wx: number,
    wy: number,
    radius: number,
    clouds: readonly DustCloud[] = [],
    dustMult: number | null = DUST_LV1_MULT,
  ): void {
    if (radius <= 0) return;
    const ext = this.worldExtent;
    const span = ext * 2;
    const scale = GRID_SIZE / span;
    const cellWorld = span / GRID_SIZE;
    const cx = (wx + ext) * scale;
    const cy = (wy + ext) * scale;
    const rCells = radius * scale;
    const rSq = rCells * rCells;
    const minX = Math.max(0, Math.floor(cx - rCells));
    const maxX = Math.min(GRID_SIZE - 1, Math.ceil(cx + rCells));
    const minY = Math.max(0, Math.floor(cy - rCells));
    const maxY = Math.min(GRID_SIZE - 1, Math.ceil(cy + rCells));

    const hasNearbyDust =
      dustMult !== null &&
      clouds.length > 0 &&
      clouds.some((c) => {
        const dx = c.center.x - wx;
        const dy = c.center.y - wy;
        const reach = radius + c.bound_radius;
        return dx * dx + dy * dy <= reach * reach;
      });

    for (let gy = minY; gy <= maxY; gy++) {
      const dy = gy + 0.5 - cy;
      const dySq = dy * dy;
      const rowOffset = gy * GRID_SIZE;
      const py = -ext + (gy + 0.5) * cellWorld;
      for (let gx = minX; gx <= maxX; gx++) {
        const dx = gx + 0.5 - cx;
        if (dx * dx + dySq <= rSq) {
          if (hasNearbyDust && dustMult !== null) {
            const px = -ext + (gx + 0.5) * cellWorld;
            if (dustOpticalDistance(wx, wy, px, py, dustMult, clouds) > radius) {
              continue;
            }
          }
          this.grid[rowOffset + gx] = 1;
        }
      }
    }
  }

  private pushStamp(
    stamps: FogStamp[],
    x: number,
    y: number,
    radius: number,
    clouds: readonly DustCloud[] = [],
    dustMult: number | null = DUST_LV1_MULT,
  ): void {
    if (radius <= 0) return;
    this.markGridCircle(x, y, radius, clouds, dustMult);
    stamps.push({ x, y, radius, dustMult });
  }

  private stampSurveyedSystems(view: PlayerView, stamps: FogStamp[]): void {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    const lv2 = effectiveLv2Range(view);
    const lv2Sq = lv2 * lv2;

    for (const star of view.stars) {
      if (star.is_pulsar) continue;
      let revealed = star.surveyed;
      if (!revealed && ship.alive && lv2 > 0) {
        const dx = star.pos.x - ship.pos.x;
        const dy = star.pos.y - ship.pos.y;
        if (
          dx * dx + dy * dy <= lv2Sq &&
          dustOpticalDistance(ship.pos.x, ship.pos.y, star.pos.x, star.pos.y, DUST_LV2_MULT, clouds) <= lv2
        ) {
          revealed = true;
        }
      }
      if (!revealed) continue;
      const sysR = starSystemRevealRadius(star, view.planets);
      const prevR = this.stampedStars.get(star.id) ?? 0;
      if (sysR > prevR + 1) {
        this.stampedStars.set(star.id, sysR);
        this.pushStamp(stamps, star.pos.x, star.pos.y, sysR, [], null);
      }
    }
  }

  hydrate(view: PlayerView, stamps: readonly FogStamp[]): FogSyncResult {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    this.reset(view.map_half_size);
    this.initialized = true;
    this.lastShipId = ship.id;
    this.lastTick = view.tick;
    this.lastMapHalf = view.map_half_size;
    this.lastLayoutKey = computeLayoutFingerprint(view);

    const out: FogStamp[] = [];
    for (const stamp of stamps) {
      const dustMult = stamp.dustMult === undefined ? DUST_LV1_MULT : stamp.dustMult;
      this.pushStamp(out, stamp.x, stamp.y, stamp.radius, clouds, dustMult);
    }
    const last = out[out.length - 1];
    if (last) {
      this.hasStampedShip = true;
      this.lastStampX = last.x;
      this.lastStampY = last.y;
      this.lastStampRadius = last.radius;
    }
    const lv1 = ship.sensor_range;
    if (ship.alive && lv1 > 0) {
      if (
        !this.hasStampedShip ||
        Math.hypot(ship.pos.x - this.lastStampX, ship.pos.y - this.lastStampY) >= 4 ||
        lv1 - this.lastStampRadius >= 4
      ) {
        this.pushStamp(out, ship.pos.x, ship.pos.y, lv1, clouds, DUST_LV1_MULT);
        this.hasStampedShip = true;
        this.lastStampX = ship.pos.x;
        this.lastStampY = ship.pos.y;
        this.lastStampRadius = lv1;
      }
    }
    this.hasPrevShip = ship.alive;
    this.prevShipX = ship.pos.x;
    this.prevShipY = ship.pos.y;
    this.stampSurveyedSystems(view, out);
    return { reset: true, stamps: out };
  }

  sync(view: PlayerView, wormholeVision = false): FogSyncResult {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    const wormholes = view.wormholes ?? [];
    const layoutKey = computeLayoutFingerprint(view);
    const needsReset =
      !this.initialized ||
      ship.id !== this.lastShipId ||
      view.tick < this.lastTick ||
      view.map_half_size !== this.lastMapHalf ||
      layoutKey !== this.lastLayoutKey;

    const stamps: FogStamp[] = [];
    const lv1 = ship.sensor_range;

    if (needsReset) {
      this.reset(view.map_half_size);
      this.initialized = true;
      this.lastShipId = ship.id;
      this.lastMapHalf = view.map_half_size;
      this.lastLayoutKey = layoutKey;
    }

    const prevTick = this.lastTick;
    this.lastTick = view.tick;

    // Stamp only Lv1 flight corridor for the ship itself (space between systems stays uncharted).
    if (ship.alive && lv1 > 0) {
      if (!this.hasStampedShip) {
        this.pushStamp(stamps, ship.pos.x, ship.pos.y, lv1, clouds, DUST_LV1_MULT);
        this.hasStampedShip = true;
        this.lastStampX = ship.pos.x;
        this.lastStampY = ship.pos.y;
        this.lastStampRadius = lv1;
      } else {
        const dx = ship.pos.x - this.lastStampX;
        const dy = ship.pos.y - this.lastStampY;
        const dist = Math.hypot(dx, dy);
        const moveThresh = Math.max(20, lv1 * 0.04);
        const radiusGrowth = lv1 - this.lastStampRadius;

        const dtTicks = prevTick >= 0 ? Math.max(1, view.tick - prevTick) : 1;
        const prevStepDist = this.hasPrevShip
          ? Math.hypot(ship.pos.x - this.prevShipX, ship.pos.y - this.prevShipY)
          : dist;
        const maxContinuousStep = Math.max(
          JUMP_DISCONTINUITY_MIN_DIST,
          dtTicks * JUMP_DISCONTINUITY_KM_PER_TICK,
        );
        const jumped =
          prevStepDist > maxContinuousStep ||
          isWormholeJump(this.lastStampX, this.lastStampY, ship.pos.x, ship.pos.y, wormholes);

        if (jumped) {
          // Discontinuous transit (wormhole or phase blink): stamp only at the arrival pose
          // so the straight line across intervening uncharted space is never revealed.
          this.pushStamp(stamps, ship.pos.x, ship.pos.y, lv1, clouds, DUST_LV1_MULT);
          this.lastStampX = ship.pos.x;
          this.lastStampY = ship.pos.y;
          this.lastStampRadius = lv1;
        } else if (dist >= moveThresh || radiusGrowth >= 12) {
          const stepDist = Math.max(32, lv1 * 0.16);
          if (dist > stepDist) {
            const steps = Math.min(MAX_SEGMENT_STEPS, Math.ceil(dist / stepDist));
            for (let s = 1; s <= steps; s++) {
              const t = s / steps;
              const sr = this.lastStampRadius + (lv1 - this.lastStampRadius) * t;
              this.pushStamp(
                stamps,
                this.lastStampX + dx * t,
                this.lastStampY + dy * t,
                sr,
                clouds,
                DUST_LV1_MULT,
              );
            }
          } else {
            this.pushStamp(stamps, ship.pos.x, ship.pos.y, lv1, clouds, DUST_LV1_MULT);
          }
          this.lastStampX = ship.pos.x;
          this.lastStampY = ship.pos.y;
          this.lastStampRadius = lv1;
        }
      }

      if (wormholeVision) {
        for (const src of collectWormholeFovSources(view, true)) {
          const prevR = this.stampedWormholes.get(src.id) ?? 0;
          if (src.radius > prevR + 12) {
            this.stampedWormholes.set(src.id, src.radius);
            this.pushStamp(stamps, src.x, src.y, src.radius, clouds, DUST_LV1_MULT);
          }
        }
      }
    }

    this.hasPrevShip = ship.alive;
    this.prevShipX = ship.pos.x;
    this.prevShipY = ship.pos.y;

    // Stamp each star system revealed by Lv2 vision (up to furthest orbiting planet + grace).
    this.stampSurveyedSystems(view, stamps);

    return { reset: needsReset, stamps };
  }

  isExplored(wx: number, wy: number): boolean {
    const ext = this.worldExtent;
    const gx = Math.floor(((wx + ext) / (ext * 2)) * GRID_SIZE);
    const gy = Math.floor(((wy + ext) / (ext * 2)) * GRID_SIZE);
    if (gx < 0 || gx >= GRID_SIZE || gy < 0 || gy >= GRID_SIZE) return false;
    return this.grid[gy * GRID_SIZE + gx] !== 0;
  }

  classifyPoint(wx: number, wy: number, view: PlayerView, wormholeVision = false): FogState {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    if (ship.alive && ship.sensor_range > 0) {
      const dx = wx - ship.pos.x;
      const dy = wy - ship.pos.y;
      if (
        dx * dx + dy * dy <= ship.sensor_range * ship.sensor_range &&
        dustOpticalDistance(ship.pos.x, ship.pos.y, wx, wy, DUST_LV1_MULT, clouds) <= ship.sensor_range
      ) {
        return 'fov';
      }
      if (wormholeVision) {
        for (const src of collectWormholeFovSources(view, true)) {
          const wdx = wx - src.x;
          const wdy = wy - src.y;
          if (
            wdx * wdx + wdy * wdy <= src.radius * src.radius &&
            dustOpticalDistance(src.x, src.y, wx, wy, DUST_LV1_MULT, clouds) <= src.radius
          ) {
            return 'fov';
          }
        }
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

  ctx.fillStyle = 'rgba(110, 152, 204, 0.11)';
  ctx.fillRect(11, 11, 1.5, 1.5);

  return targetCtx.createPattern(canvas, 'repeat');
}

export interface FogOfWarRenderer {
  reset(): void;
  hydrate(view: PlayerView, stamps: readonly FogStamp[]): void;
  sync(view: PlayerView, wormholeVision?: boolean): void;
  classifyPoint(wx: number, wy: number, view: PlayerView, wormholeVision?: boolean): FogState;
  paintFovIllumination(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    sx: (wx: number) => number,
    sy: (wy: number) => number,
    zoom: number,
    width: number,
    height: number,
    wormholeVision?: boolean,
  ): void;
  paintOverlay(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    cameraX: number,
    cameraY: number,
    zoom: number,
    width: number,
    height: number,
    wormholeVision?: boolean,
  ): void;
  paintPerimeters(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    sx: (wx: number) => number,
    sy: (wy: number) => number,
    zoom: number,
    width: number,
    height: number,
    wormholeVision?: boolean,
  ): void;
}

export function createFogOfWarRenderer(): FogOfWarRenderer {
  const memory = new FogMemory();
  const explored = makeOffscreen(MASK_SIZE, MASK_SIZE);
  const fog = makeOffscreen(1, 1);
  const shroud = makeOffscreen(1, 1);
  const hatchPattern = createUnexploredHatchPattern(shroud.ctx);
  const softCarveSprite = makeGlow('255,255,255', [
    [0, 1],
    [0.92, 1],
    [1, 0],
  ]);
  const shipFovGlow = makeGlow('116,226,242', [
    [0, 0.045],
    [0.15, 0.045],
    [0.84, 0.068],
    [1, 0],
  ]);
  const pulsarFovGlow = makeGlow('183,148,255', [
    [0, 0.09],
    [0.12, 0.09],
    [0.84, 0.05],
    [1, 0],
  ]);

  let exploredVersion = 0;
  let cachedFogValid = false;
  let cachedVersion = -1;
  let cachedFw = 0;
  let cachedFh = 0;
  let cachedCamX = NaN;
  let cachedCamY = NaN;
  let cachedZoom = NaN;
  let cachedShipAlive = false;
  let cachedShipX = NaN;
  let cachedShipY = NaN;
  let cachedShipR = NaN;
  let cachedWormholeVision = false;

  // Cached Lv1 dust-attenuated visibility polygon for current ship position.
  let polyShipX = NaN;
  let polyShipY = NaN;
  let polyLv1R = NaN;
  let polyCloudCount = -1;
  let cachedLv1Poly: Float64Array | null = null;

  function ensureLv1Poly(view: PlayerView): Float64Array | null {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    const lv1R = ship.sensor_range;
    if (
      ship.pos.x === polyShipX &&
      ship.pos.y === polyShipY &&
      lv1R === polyLv1R &&
      clouds.length === polyCloudCount
    ) {
      return cachedLv1Poly;
    }
    polyShipX = ship.pos.x;
    polyShipY = ship.pos.y;
    polyLv1R = lv1R;
    polyCloudCount = clouds.length;
    cachedLv1Poly =
      ship.alive && lv1R > 0
        ? computeVisibilityPolygon(ship.pos.x, ship.pos.y, lv1R, DUST_LV1_MULT, clouds)
        : null;
    return cachedLv1Poly;
  }

  function traceWorldPoly(
    target: CanvasRenderingContext2D,
    poly: Float64Array,
    tx: (wx: number) => number,
    ty: (wy: number) => number,
  ): void {
    target.beginPath();
    target.moveTo(tx(poly[0]!), ty(poly[1]!));
    for (let i = 2; i < poly.length; i += 2) {
      target.lineTo(tx(poly[i]!), ty(poly[i + 1]!));
    }
    target.closePath();
  }

  function stampExploredRegion(stamp: FogStamp, clouds: readonly DustCloud[]): void {
    const ext = memory.getWorldExtent();
    const scale = MASK_SIZE / (ext * 2);
    const dustMult = stamp.dustMult === undefined ? DUST_LV1_MULT : stamp.dustMult;
    const poly =
      dustMult !== null && clouds.length > 0
        ? computeVisibilityPolygon(stamp.x, stamp.y, stamp.radius, dustMult, clouds, 96)
        : null;
    if (poly) {
      explored.ctx.fillStyle = 'rgba(255, 255, 255, 1)';
      traceWorldPoly(
        explored.ctx,
        poly,
        (wx) => (wx + ext) * scale,
        (wy) => (wy + ext) * scale,
      );
      explored.ctx.fill();
      return;
    }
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
    target.drawImage(softCarveSprite, x - r, y - r, r * 2, r * 2);
  }

  function reset(): void {
    memory.reset();
    explored.ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    exploredVersion += 1;
    cachedFogValid = false;
    polyCloudCount = -1;
  }

  function hydrate(view: PlayerView, stamps: readonly FogStamp[]): void {
    const clouds = view.dust_clouds ?? [];
    const res = memory.hydrate(view, stamps);
    explored.ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    for (const stamp of res.stamps) {
      stampExploredRegion(stamp, clouds);
    }
    exploredVersion += 1;
    cachedFogValid = false;
    polyCloudCount = -1;
  }

  function sync(view: PlayerView, wormholeVision = false): void {
    const clouds = view.dust_clouds ?? [];
    const res = memory.sync(view, wormholeVision);
    if (res.reset) {
      explored.ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    }
    for (const stamp of res.stamps) {
      stampExploredRegion(stamp, clouds);
    }
    if (res.reset || res.stamps.length > 0) {
      exploredVersion += 1;
      cachedFogValid = false;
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
    wormholeVision = false,
  ): void {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    if (ship.alive && ship.sensor_range > 0) {
      const x = sx(ship.pos.x);
      const y = sy(ship.pos.y);
      const r = ship.sensor_range * zoom;
      if (x + r >= 0 && x - r <= width && y + r >= 0 && y - r <= height && r > 1) {
        const lv1 = ensureLv1Poly(view);
        if (lv1) {
          ctx.save();
          traceWorldPoly(ctx, lv1, sx, sy);
          ctx.clip();
          ctx.drawImage(shipFovGlow, x - r, y - r, r * 2, r * 2);
          ctx.restore();
        } else {
          ctx.drawImage(shipFovGlow, x - r, y - r, r * 2, r * 2);
        }
      }

      if (wormholeVision) {
        for (const src of collectWormholeFovSources(view, true)) {
          const wx = sx(src.x);
          const wy = sy(src.y);
          const wr = src.radius * zoom;
          if (wx + wr < 0 || wx - wr > width || wy + wr < 0 || wy - wr > height || wr <= 1) continue;
          const whPoly = computeVisibilityPolygon(src.x, src.y, src.radius, DUST_LV1_MULT, clouds, 96);
          if (whPoly) {
            ctx.save();
            traceWorldPoly(ctx, whPoly, sx, sy);
            ctx.clip();
            ctx.drawImage(shipFovGlow, wx - wr, wy - wr, wr * 2, wr * 2);
            ctx.restore();
          } else {
            ctx.drawImage(shipFovGlow, wx - wr, wy - wr, wr * 2, wr * 2);
          }
        }
      }
    }

    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const er = star.exposure_radius * zoom;
      if (x + er < 0 || x - er > width || y + er < 0 || y - er > height || er <= 1) continue;
      ctx.drawImage(pulsarFovGlow, x - er, y - er, er * 2, er * 2);
    }
  }

  function paintOverlay(
    ctx: CanvasRenderingContext2D,
    view: PlayerView,
    cameraX: number,
    cameraY: number,
    zoom: number,
    width: number,
    height: number,
    wormholeVision = false,
  ): void {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    const shipAlive = ship.alive && ship.sensor_range > 0;
    const shipSx = shipAlive ? cx + (ship.pos.x - cameraX) * zoom : 0;
    const shipSy = shipAlive ? cy + (ship.pos.y - cameraY) * zoom : 0;
    const shipSr = shipAlive ? ship.sensor_range * zoom : 0;
    const sensorVisible = shipAlive && shipSx + shipSr >= 0 && shipSx - shipSr <= width &&
      shipSy + shipSr >= 0 && shipSy - shipSr <= height;
    const lv1Poly = sensorVisible ? ensureLv1Poly(view) : null;
    const whSources = shipAlive && wormholeVision ? collectWormholeFovSources(view, true) : [];

    // Fast path: if there's no dust distortion AND entire viewport sits inside live Lv1 circle or pulsar.
    if (
      shipAlive &&
      !lv1Poly &&
      isViewportInsideCircle(shipSx, shipSy, shipSr * 0.92, width, height)
    ) {
      return;
    }
    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      const er = star.exposure_radius * zoom;
      if (
        isViewportInsideCircle(
          cx + (star.pos.x - cameraX) * zoom,
          cy + (star.pos.y - cameraY) * zoom,
          er * 0.92,
          width,
          height,
        )
      ) {
        return;
      }
    }

    const fw = Math.max(1, Math.round(width * FOG_RESOLUTION_SCALE));
    const fh = Math.max(1, Math.round(height * FOG_RESOLUTION_SCALE));
    if (fog.canvas.width !== fw || fog.canvas.height !== fh) {
      fog.canvas.width = fw;
      fog.canvas.height = fh;
      // The uncharted hatch is screen-aligned and independent of camera and intel.
      shroud.canvas.width = fw;
      shroud.canvas.height = fh;
      const base = shroud.ctx;
      base.setTransform(fw / width, 0, 0, fh / height, 0, 0);
      base.fillStyle = 'rgba(2, 5, 11, 0.84)';
      base.fillRect(0, 0, width, height);
      if (hatchPattern) {
        base.fillStyle = hatchPattern;
        base.fillRect(0, 0, width, height);
      }
      cachedFogValid = false;
    }

    const needsRedraw =
      !cachedFogValid ||
      cachedVersion !== exploredVersion ||
      cachedFw !== fw ||
      cachedFh !== fh ||
      cachedCamX !== cameraX ||
      cachedCamY !== cameraY ||
      cachedZoom !== zoom ||
      cachedShipAlive !== shipAlive ||
      cachedWormholeVision !== wormholeVision ||
      (shipAlive &&
        (cachedShipX !== ship.pos.x ||
          cachedShipY !== ship.pos.y ||
          cachedShipR !== ship.sensor_range));

    if (needsRedraw) {
      const fctx = fog.ctx;
      const sxLocal = (wx: number) => cx + (wx - cameraX) * zoom;
      const syLocal = (wy: number) => cy + (wy - cameraY) * zoom;

      fctx.save();
      fctx.globalCompositeOperation = 'copy';
      fctx.drawImage(shroud.canvas, 0, 0);
      fctx.setTransform(fw / width, 0, 0, fh / height, 0, 0);

      // 2. Carve explored areas (Lv1 travel path + Lv2-revealed star systems) out of unexplored shroud
      fctx.globalCompositeOperation = 'destination-out';
      const clip = computeMaskClipRect(
        memory.getWorldExtent(),
        MASK_SIZE,
        cameraX,
        cameraY,
        zoom,
        width,
        height,
      );
      if (clip) {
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

      // 3. Fill "been there" smooth veil behind remaining unexplored shroud
      fctx.globalCompositeOperation = 'destination-over';
      fctx.fillStyle = 'rgba(5, 11, 22, 0.42)';
      fctx.fillRect(0, 0, width, height);

      // 4. Carve live Lv1 FOV (dust-attenuated) + cross-wormhole FOV + Rare Pulse Star exposure zones
      fctx.globalCompositeOperation = 'destination-out';
      if (sensorVisible) {
        if (lv1Poly) {
          fctx.fillStyle = '#ffffff';
          traceWorldPoly(fctx, lv1Poly, sxLocal, syLocal);
          fctx.fill();
        } else {
          carveSoftCircle(fctx, shipSx, shipSy, shipSr, width, height);
        }
      }
      for (const src of whSources) {
        const wx = sxLocal(src.x);
        const wy = syLocal(src.y);
        const wr = src.radius * zoom;
        if (wx + wr < 0 || wx - wr > width || wy + wr < 0 || wy - wr > height || wr <= 1) continue;
        const whPoly = computeVisibilityPolygon(src.x, src.y, src.radius, DUST_LV1_MULT, clouds, 96);
        if (whPoly) {
          fctx.fillStyle = '#ffffff';
          traceWorldPoly(fctx, whPoly, sxLocal, syLocal);
          fctx.fill();
        } else {
          carveSoftCircle(fctx, wx, wy, wr, width, height);
        }
      }
      for (const star of view.stars) {
        if (!star.is_pulsar || star.exposure_radius <= 0) continue;
        carveSoftCircle(
          fctx,
          cx + (star.pos.x - cameraX) * zoom,
          cy + (star.pos.y - cameraY) * zoom,
          star.exposure_radius * zoom,
          width,
          height,
        );
      }
      fctx.restore();

      cachedFogValid = true;
      cachedVersion = exploredVersion;
      cachedFw = fw;
      cachedFh = fh;
      cachedCamX = cameraX;
      cachedCamY = cameraY;
      cachedZoom = zoom;
      cachedShipAlive = shipAlive;
      cachedWormholeVision = wormholeVision;
      cachedShipX = ship.pos.x;
      cachedShipY = ship.pos.y;
      cachedShipR = ship.sensor_range;
    }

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
    wormholeVision = false,
  ): void {
    const ship = view.self_ship;
    const clouds = view.dust_clouds ?? [];
    let saved = false;
    const ensureSaved = () => {
      if (!saved) {
        ctx.save();
        saved = true;
      }
    };

    if (ship.alive && ship.sensor_range > 0) {
      const shipX = sx(ship.pos.x);
      const shipY = sy(ship.pos.y);

      // Lv1 live tactical FOV perimeter (bright cyan glow + dashed contour, bends around dust)
      const sensorR = ship.sensor_range * zoom;
      // A dust-distorted rim can enter the viewport even when the full circle surrounds it.
      const reach = sensorR + 6;
      const lv1Poly = shipX + reach >= 0 && shipX - reach <= width &&
        shipY + reach >= 0 && shipY - reach <= height ? ensureLv1Poly(view) : null;
      if (lv1Poly || circleIntersectsViewport(shipX, shipY, sensorR, width, height, 6)) {
        ensureSaved();
        ctx.strokeStyle = 'rgba(116, 226, 242, 0.14)';
        ctx.lineWidth = 4;
        if (lv1Poly) {
          traceWorldPoly(ctx, lv1Poly, sx, sy);
        } else {
          ctx.beginPath();
          ctx.arc(shipX, shipY, sensorR, 0, TAU);
        }
        ctx.stroke();

        ctx.strokeStyle = 'rgba(116, 226, 242, 0.56)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([7, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (wormholeVision) {
        for (const src of collectWormholeFovSources(view, true)) {
          const wx = sx(src.x);
          const wy = sy(src.y);
          const wr = src.radius * zoom;
          const wReach = wr + 6;
          const whPoly =
            wx + wReach >= 0 && wx - wReach <= width && wy + wReach >= 0 && wy - wReach <= height
              ? computeVisibilityPolygon(src.x, src.y, src.radius, DUST_LV1_MULT, clouds, 96)
              : null;
          if (whPoly || circleIntersectsViewport(wx, wy, wr, width, height, 6)) {
            ensureSaved();
            ctx.strokeStyle = 'rgba(167, 139, 250, 0.16)';
            ctx.lineWidth = 3.5;
            if (whPoly) {
              traceWorldPoly(ctx, whPoly, sx, sy);
            } else {
              ctx.beginPath();
              ctx.arc(wx, wy, wr, 0, TAU);
            }
            ctx.stroke();

            ctx.strokeStyle = 'rgba(134, 212, 250, 0.62)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([5, 5]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }
    }

    // Rare Pulse Star exposure perimeters (pierces fog of war & dust)
    for (const star of view.stars) {
      if (!star.is_pulsar || star.exposure_radius <= 0) continue;
      const x = sx(star.pos.x);
      const y = sy(star.pos.y);
      const er = star.exposure_radius * zoom;
      if (!circleIntersectsViewport(x, y, er, width, height, 6)) continue;

      ensureSaved();
      ctx.strokeStyle = 'rgba(183, 148, 255, 0.16)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(x, y, er, 0, TAU);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(183, 148, 255, 0.58)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (saved) ctx.restore();
  }

  return {
    reset,
    hydrate,
    sync,
    classifyPoint: (wx, wy, view, wormholeVision = false) =>
      memory.classifyPoint(wx, wy, view, wormholeVision),
    paintFovIllumination,
    paintOverlay,
    paintPerimeters,
  };
}
