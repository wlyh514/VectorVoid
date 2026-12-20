import { TAU } from './art.ts';
import { ClippedPath } from './clippedPath.ts';
import type { CivTraceView, PlayerView, Vec2 } from '../protocol.ts';

export interface TracePoint {
  readonly x: number;
  readonly y: number;
  readonly time: number;
}

export interface TraceSegment {
  readonly points: TracePoint[];
}

export interface CivTrace {
  readonly id: number;
  name: string;
  color: string;
  isSelf: boolean;
  readonly segments: TraceSegment[];
  lastObservedTick: number;
  lastObservedTime: number;
  totalPoints: number;
}

const MIN_SAMPLE_DIST = 14;
const MIN_SAMPLE_DIST_SQ = MIN_SAMPLE_DIST * MIN_SAMPLE_DIST;
const GAP_TIME_SEC = 1.6;
const GAP_DIST_KM = 240;
const GAP_DIST_SQ = GAP_DIST_KM * GAP_DIST_KM;
const MAX_POINTS_PER_CIV = 1800;

function computeLayoutFingerprint(view: PlayerView): string {
  const stars = view.stars;
  if (stars.length === 0) return '0';
  const first = stars[0]!;
  const last = stars[stars.length - 1]!;
  return `${stars.length}:${first.id}:${first.seed}:${last.id}:${last.seed}`;
}

/**
 * Pure world-space recorder of historical movement traces for the player's own
 * civilization and any rival civilizations observed through sensors or pulsars.
 *
 * Strictly adheres to Fog of War: only ingests the viewer's own `PlayerView`
 * and splits rival traces into separate segments across unobserved gaps so no
 * fabricated straight lines are ever drawn through fog.
 */
export class MovementTraceMemory {
  private readonly traces = new Map<number, CivTrace>();
  private prevObservedContacts = new Set<number>();
  private initialized = false;
  private lastShipId = -1;
  private lastTick = -1;
  private lastMapHalf = -1;
  private lastLayoutKey = '';
  private lastRevealMap = false;

  reset(): void {
    this.traces.clear();
    this.prevObservedContacts.clear();
    this.initialized = false;
    this.lastShipId = -1;
    this.lastTick = -1;
    this.lastMapHalf = -1;
    this.lastLayoutKey = '';
    this.lastRevealMap = false;
  }

  getTraces(): readonly CivTrace[] {
    return Array.from(this.traces.values());
  }

  getTrace(shipId: number): CivTrace | undefined {
    return this.traces.get(shipId);
  }

  /** Seeds a trace explicitly (useful for static Storybook previews). */
  seedTrace(
    id: number,
    name: string,
    color: string,
    isSelf: boolean,
    segments: readonly (readonly TracePoint[])[],
    lastObservedTick = 0,
  ): void {
    const copiedSegments: TraceSegment[] = [];
    let totalPoints = 0;
    let lastTime = 0;
    for (const seg of segments) {
      if (seg.length === 0) continue;
      const pts = seg.map((p) => ({ x: p.x, y: p.y, time: p.time }));
      copiedSegments.push({ points: pts });
      totalPoints += pts.length;
      lastTime = Math.max(lastTime, pts[pts.length - 1]!.time);
    }
    if (copiedSegments.length === 0) return;
    this.traces.set(id, {
      id,
      name,
      color,
      isSelf,
      segments: copiedSegments,
      lastObservedTick,
      lastObservedTime: lastTime,
      totalPoints,
    });
  }

  /**
   * Reconstruct movement traces directly from authoritative simulation history
   * (used on POV switches, replay timeline seeks, and mid-match snapshots).
   */
  hydrate(view: PlayerView, historyTraces: readonly CivTraceView[], revealMap = false): void {
    this.reset();
    this.initialized = true;
    this.lastShipId = view.self_ship.id;
    this.lastTick = view.tick;
    this.lastMapHalf = view.map_half_size;
    this.lastLayoutKey = computeLayoutFingerprint(view);
    this.lastRevealMap = revealMap;

    const civMeta = new Map<number, { name: string; color: string }>();
    for (const civ of view.civs) {
      civMeta.set(civ.id, { name: civ.name, color: civ.color });
    }
    civMeta.set(view.self_ship.id, { name: view.self_ship.name, color: view.self_ship.color });
    for (const c of view.contacts) {
      civMeta.set(c.id, { name: c.name, color: c.color });
    }

    for (const tr of historyTraces) {
      const meta = civMeta.get(tr.id);
      const segments: TraceSegment[] = [];
      let totalPoints = 0;
      for (const seg of tr.segments) {
        if (seg.points.length === 0) continue;
        const pts = seg.points.map((p) => ({ x: p.x, y: p.y, time: p.time }));
        segments.push({ points: pts });
        totalPoints += pts.length;
      }
      if (segments.length === 0) continue;
      this.traces.set(tr.id, {
        id: tr.id,
        name: meta?.name ?? `Civ ${tr.id}`,
        color: meta?.color ?? '#74e2f2',
        isSelf: tr.is_self,
        segments,
        lastObservedTick: tr.last_observed_tick,
        lastObservedTime: tr.last_observed_time,
        totalPoints,
      });
    }

    for (const c of view.contacts) {
      this.prevObservedContacts.add(c.id);
    }
  }

  sync(view: PlayerView, revealMap = false): boolean {
    const ship = view.self_ship;
    const layoutKey = computeLayoutFingerprint(view);
    const needsReset =
      !this.initialized ||
      (!revealMap && ship.id !== this.lastShipId) ||
      revealMap !== this.lastRevealMap ||
      view.tick < this.lastTick ||
      view.map_half_size !== this.lastMapHalf ||
      layoutKey !== this.lastLayoutKey;

    if (needsReset) {
      this.reset();
      this.initialized = true;
      this.lastShipId = ship.id;
      this.lastMapHalf = view.map_half_size;
      this.lastLayoutKey = layoutKey;
      this.lastRevealMap = revealMap;
    } else {
      if (revealMap && ship.id !== this.lastShipId) {
        // Switching focused channel civ in Full Galaxy mode keeps all paths intact.
        this.lastShipId = ship.id;
        for (const tr of this.traces.values()) {
          tr.isSelf = tr.id === ship.id;
        }
        this.prevObservedContacts.clear();
        for (const c of view.contacts) {
          this.prevObservedContacts.add(c.id);
        }
      }
      if (view.tick === this.lastTick) {
        return false;
      }
    }

    this.lastTick = view.tick;

    // 1. Record own ship position while active in the galaxy.
    if (ship.alive && !ship.extracted) {
      this.recordPoint(
        ship.id,
        ship.name,
        ship.color,
        true,
        ship.pos.x,
        ship.pos.y,
        view.tick,
        view.time,
        false,
      );
    }

    // 2. Record currently observed rival civilizations from sensors / pulsars.
    const nextObserved = new Set<number>();
    for (const c of view.contacts) {
      nextObserved.add(c.id);
      const justEntered = !this.prevObservedContacts.has(c.id);
      this.recordPoint(
        c.id,
        c.name,
        c.color,
        false,
        c.pos.x,
        c.pos.y,
        view.tick,
        view.time,
        justEntered,
      );
    }
    this.prevObservedContacts = nextObserved;
    return needsReset;
  }

  private recordPoint(
    id: number,
    name: string,
    color: string,
    isSelf: boolean,
    x: number,
    y: number,
    tick: number,
    time: number,
    forceNewSegment: boolean,
  ): void {
    let trace = this.traces.get(id);
    if (!trace) {
      trace = {
        id,
        name,
        color,
        isSelf,
        segments: [{ points: [{ x, y, time }] }],
        lastObservedTick: tick,
        lastObservedTime: time,
        totalPoints: 1,
      };
      this.traces.set(id, trace);
      return;
    }

    trace.name = name;
    trace.color = color;
    trace.isSelf = isSelf;

    const lastSeg = trace.segments[trace.segments.length - 1];
    const lastPt = lastSeg?.points[lastSeg.points.length - 1];
    const dx = lastPt ? x - lastPt.x : 0;
    const dy = lastPt ? y - lastPt.y : 0;
    const distSq = dx * dx + dy * dy;
    const timeGap = time - trace.lastObservedTime;

    trace.lastObservedTick = tick;
    trace.lastObservedTime = time;

    const startNewSegment =
      !lastSeg ||
      !lastPt ||
      forceNewSegment ||
      (!isSelf && timeGap > GAP_TIME_SEC) ||
      distSq > GAP_DIST_SQ;

    if (startNewSegment) {
      // Avoid creating a degenerate 1-point duplicate right on top of the previous point
      // if forceNewSegment fired on the very same spot.
      if (lastSeg && lastPt && distSq < 1 && !forceNewSegment) {
        return;
      }
      trace.segments.push({ points: [{ x, y, time }] });
      trace.totalPoints += 1;
    } else if (distSq >= MIN_SAMPLE_DIST_SQ) {
      lastSeg.points.push({ x, y, time });
      trace.totalPoints += 1;
    }

    // Bound memory by trimming oldest points first.
    while (trace.totalPoints > MAX_POINTS_PER_CIV && trace.segments.length > 0) {
      const oldest = trace.segments[0]!;
      oldest.points.shift();
      trace.totalPoints -= 1;
      if (oldest.points.length === 0) {
        trace.segments.shift();
      }
    }
  }
}

const ALPHA_TIERS = [0.22, 0.36, 0.52, 0.68, 0.86] as const;

export function paintMovementTraces(
  ctx: CanvasRenderingContext2D,
  memory: MovementTraceMemory,
  view: PlayerView,
  sx: (wx: number) => number,
  sy: (wy: number) => number,
  zoom: number,
  width: number,
  height: number,
): void {
  const traces = memory.getTraces();
  if (traces.length === 0) return;
  const path = new ClippedPath();

  const liveContactPos = new Map<number, Vec2>();
  for (const c of view.contacts) {
    liveContactPos.set(c.id, c.pos);
  }
  const pad = 48;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const trace of traces) {
    if (trace.segments.length === 0) continue;

    const livePos: Vec2 | null = trace.isSelf
      ? view.self_ship.alive && !view.self_ship.extracted
        ? view.self_ship.pos
        : null
      : liveContactPos.get(trace.id) ?? null;

    // Count total polyline vertices so opacity smoothly graduates oldest -> newest.
    const totalPts = Math.max(1, trace.totalPoints);
    let globalIndex = 0;

    ctx.strokeStyle = trace.color;
    ctx.lineWidth = trace.isSelf ? 1.85 : 1.5;
    ctx.setLineDash(trace.isSelf ? [] : [6, 4]);

    for (let sIdx = 0; sIdx < trace.segments.length; sIdx += 1) {
      const seg = trace.segments[sIdx]!;
      const pts = seg.points;
      const isLastSeg = sIdx === trace.segments.length - 1;
      const effectiveLen = pts.length + (isLastSeg && livePos ? 1 : 0);

      if (effectiveLen < 2) {
        globalIndex += pts.length;
        continue;
      }

      // Draw each segment in opacity tiers so travel direction is visually clear.
      let tierStart = 0;
      const getTier = (idx: number) => {
        const frac = Math.min(0.999, (globalIndex + idx) / totalPts);
        return Math.floor(frac * ALPHA_TIERS.length);
      };

      let curTier = getTier(0);
      const flushChunk = (fromIdx: number, toIdx: number, tier: number) => {
        if (toIdx <= fromIdx) return;
        ctx.globalAlpha = ALPHA_TIERS[tier] ?? 0.7;
        const first = pts[fromIdx]!;
        path.begin(sx(first.x), sy(first.y), width, height, trace.isSelf ? 0 : 10);
        for (let i = fromIdx + 1; i <= toIdx; i += 1) {
          const p = i < pts.length ? pts[i]! : livePos!;
          path.lineTo(ctx, sx(p.x), sy(p.y));
        }
        path.stroke(ctx);
      };

      for (let i = 1; i < effectiveLen; i += 1) {
        const nextTier = getTier(i);
        if (nextTier !== curTier) {
          flushChunk(tierStart, i, curTier);
          tierStart = i;
          curTier = nextTier;
        }
      }
      flushChunk(tierStart, effectiveLen - 1, curTier);
      globalIndex += pts.length;
    }

    ctx.setLineDash([]);

    // Origin dot at start of trace
    const firstPt = trace.segments[0]?.points[0];
    if (firstPt) {
      const ox = sx(firstPt.x);
      const oy = sy(firstPt.y);
      if (ox >= -pad && ox <= width + pad && oy >= -pad && oy <= height + pad) {
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = trace.color;
        ctx.beginPath();
        ctx.arc(ox, oy, 2.6, 0, TAU);
        ctx.fill();
      }
    }

    // For previously observed rivals now outside vision, mark last observed position.
    if (!trace.isSelf && !livePos) {
      const lastSeg = trace.segments[trace.segments.length - 1];
      const lastPt = lastSeg?.points[lastSeg.points.length - 1];
      if (lastPt) {
        const lx = sx(lastPt.x);
        const ly = sy(lastPt.y);
        if (lx >= -pad && lx <= width + pad && ly >= -pad && ly <= height + pad) {
          ctx.globalAlpha = 0.85;
          ctx.strokeStyle = trace.color;
          ctx.fillStyle = '#07101ecc';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(lx, ly - 5);
          ctx.lineTo(lx + 5, ly);
          ctx.lineTo(lx, ly + 5);
          ctx.lineTo(lx - 5, ly);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          if (zoom > 0.08) {
            ctx.font = '600 10px "Space Grotesk", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#060c18';
            ctx.fillText(trace.name, lx + 1, ly - 8);
            ctx.fillStyle = trace.color;
            ctx.fillText(trace.name, lx, ly - 9);
          }
        }
      }
    }
  }

  ctx.restore();
}
