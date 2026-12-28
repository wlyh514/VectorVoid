import type { DeathWalls, PlayerView, Vec2 } from '../protocol.ts';

// Remote publications arrive at 20 Hz, with normally 2–4 simulation ticks between packets.
const SAMPLE_MS = 50;
const MAX_TICK_GAP = 4;
const MAX_RECEIVE_GAP_MS = 2 * SAMPLE_MS;
// Far larger than ordinary motion between publications, including orbital motion.
const SNAP_DISTANCE = 80;
const TAU = 2 * Math.PI;
const WALL_EDGES = ['min_x', 'max_x', 'min_y', 'max_y'] as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface MovingEntity {
  readonly id: number;
  readonly pos: Vec2;
  readonly currently_visible?: boolean;
  readonly heading?: number;
}

interface Translation {
  readonly pos: Mutable<Vec2>;
  readonly from: Vec2;
  readonly dx: number;
  readonly dy: number;
}

interface Rotation {
  readonly entity: { heading?: number };
  readonly from: number;
  readonly delta: number;
}

interface WallMotion {
  readonly walls: Mutable<DeathWalls>;
  readonly from: DeathWalls;
  readonly to: DeathWalls;
}

function angleDelta(from: number, to: number): number {
  const delta = (to - from) % TAU;
  if (delta > Math.PI) return delta - TAU;
  if (delta < -Math.PI) return delta + TAU;
  return delta;
}

/** Smooths remote chart geometry only; the latest publication always defines what is visible. */
export class RenderInterpolator {
  private latest: PlayerView | null = null;
  private receivedAt = 0;
  private frame: PlayerView | null = null;
  private readonly translations: Translation[] = [];
  private readonly rotations: Rotation[] = [];
  private wallMotion: WallMotion | null = null;

  /** Drop continuity across a stream reset or gap, even if simulation ticks look consecutive. */
  reset(): void {
    this.latest = null;
    this.clearFrame();
  }

  push(view: PlayerView, receivedAt: number): void {
    const previous = this.latest;
    const speedScale = Math.max(1, Number.isFinite(view.years_per_second) ? view.years_per_second : 1);
    const maxTickGap = Math.max(MAX_TICK_GAP, Math.ceil(MAX_TICK_GAP * speedScale));
    const snapDistance = SNAP_DISTANCE * speedScale;
    const ticks = previous ? view.tick - previous.tick : 0;
    const consecutive = previous && ticks > 0 && ticks <= maxTickGap &&
      receivedAt - this.receivedAt <= MAX_RECEIVE_GAP_MS &&
      previous.match_state.phase === 'running' && view.match_state.phase === 'running' &&
      previous.self_ship.id === view.self_ship.id;
    // Start at the displayed pose when a slightly early packet interrupts a blend.
    const from = consecutive ? this.sample(receivedAt) : null;
    this.latest = view;
    this.receivedAt = receivedAt;
    this.clearFrame();
    if (!previous || !from) return;

    const self_ship = this.blendEntity(previous.self_ship, from.self_ship, view.self_ship, snapDistance);
    const planets = this.blendEntities(previous.planets, from.planets, view.planets, snapDistance);
    const contacts = this.blendEntities(previous.contacts, from.contacts, view.contacts, snapDistance);
    const entities = this.blendEntities(previous.entities ?? [], from.entities ?? [], view.entities ?? [], snapDistance);
    const torpedoes = this.blendEntities(previous.torpedoes, from.torpedoes, view.torpedoes, snapDistance);
    const debris = this.blendEntities(previous.debris, from.debris, view.debris, snapDistance);
    const walls = this.blendWalls(previous.walls, from.walls, view.walls, snapDistance);
    if (this.translations.length || this.rotations.length || this.wallMotion) {
      this.frame = { ...view, self_ship, planets, contacts, entities, torpedoes, debris, walls };
    }
  }

  /** Draw synchronously; the returned view can change on the next sample. Never use for commands or HUD. */
  sample(now: number): PlayerView | null {
    if (!this.frame) return this.latest;
    const progress = (now - this.receivedAt) / SAMPLE_MS;
    if (progress >= 1) {
      this.clearFrame();
      return this.latest;
    }

    const t = Math.max(0, progress);
    for (const { pos, from, dx, dy } of this.translations) {
      pos.x = from.x + dx * t;
      pos.y = from.y + dy * t;
    }
    for (const { entity, from, delta } of this.rotations) entity.heading = from + delta * t;
    if (this.wallMotion) {
      const { walls, from, to } = this.wallMotion;
      for (const edge of WALL_EDGES) walls[edge] = from[edge] + (to[edge] - from[edge]) * t;
    }
    return this.frame;
  }

  private clearFrame(): void {
    this.frame = null;
    this.translations.length = 0;
    this.rotations.length = 0;
    this.wallMotion = null;
  }

  private blendEntity<T extends MovingEntity>(previous: T, from: T, to: T, snapDistance: number): T {
    if (from === to || previous.currently_visible !== to.currently_visible) return to;
    const stepX = to.pos.x - previous.pos.x;
    const stepY = to.pos.y - previous.pos.y;
    if (stepX * stepX + stepY * stepY > snapDistance * snapDistance) return to;

    const dx = to.pos.x - from.pos.x;
    const dy = to.pos.y - from.pos.y;
    let pos = to.pos;
    if (dx !== 0 || dy !== 0) {
      const moving = { x: from.pos.x, y: from.pos.y };
      this.translations.push({ pos: moving, from: from.pos, dx, dy });
      pos = moving;
    }
    if (from.heading !== undefined && to.heading !== undefined) {
      const delta = angleDelta(from.heading, to.heading);
      if (delta !== 0) {
        const entity = { ...to, pos };
        this.rotations.push({ entity, from: from.heading, delta });
        return entity;
      }
    }
    return pos === to.pos ? to : { ...to, pos };
  }

  private blendEntities<T extends MovingEntity>(
    previous: readonly T[],
    from: readonly T[],
    to: readonly T[],
    snapDistance: number,
  ): readonly T[] {
    if (!previous.length || (previous === to && from === to)) return to;
    let frame: T[] | undefined;
    let previousIndices: Map<number, number> | undefined;
    for (let i = 0; i < to.length; i++) {
      const entity = to[i]!;
      let index = i;
      if (previous[i]?.id !== entity.id) {
        // Common case: ids stay in the same order. Only index the old list when membership or order changes.
        if (!previousIndices) {
          previousIndices = new Map();
          for (let j = 0; j < previous.length; j++) previousIndices.set(previous[j]!.id, j);
        }
        const match = previousIndices.get(entity.id);
        if (match === undefined) continue;
        index = match;
      }
      // A sampled frame always uses the preceding publication's order.
      const blended = this.blendEntity(previous[index]!, from[index]!, entity, snapDistance);
      if (blended !== entity) (frame ??= to.slice())[i] = blended;
    }
    return frame ?? to;
  }

  private blendWalls(previous: DeathWalls, from: DeathWalls, to: DeathWalls, snapDistance: number): DeathWalls {
    if (previous.active !== to.active || from === to) return to;
    let moved = false;
    for (const edge of WALL_EDGES) {
      if (Math.abs(to[edge] - previous[edge]) > snapDistance) return to;
      moved ||= from[edge] !== to[edge];
    }
    if (!moved) return to;
    const walls = { ...to };
    this.wallMotion = { walls, from, to };
    return walls;
  }
}
