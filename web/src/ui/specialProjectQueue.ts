import type { GameEvent } from '../protocol.ts';

export type SpecialProjectCompletedEvent = Extract<
  GameEvent,
  { readonly kind: 'special_project_completed' }
>;

export interface SpecialProjectSyncInput {
  readonly shipId: number;
  readonly events: readonly GameEvent[];
  readonly allowAutoPopup: boolean;
}

export function specialProjectEventKey(ev: SpecialProjectCompletedEvent): string {
  return `${ev.time.toFixed(6)}|${ev.project_kind}`;
}

/**
 * Tracks completed special project events from rolling `PlayerView.events` logs
 * and maintains a FIFO queue of unacknowledged reward popups.
 *
 * - Seeds existing events when attaching to a session or switching perspective
 *   so historical completions never trigger stale popups.
 * - Deduplicates repeated snapshots containing the same event.
 * - Suppresses automatic enqueueing while spectating, replaying, or after
 *   defeat/extraction, while still allowing manual `show(ev)` (e.g. from alerts).
 */
export class SpecialProjectRewardQueue {
  private seededShipId: number | null = null;
  private readonly seenKeys = new Set<string>();
  private readonly queue: SpecialProjectCompletedEvent[] = [];

  get current(): SpecialProjectCompletedEvent | null {
    return this.queue[0] ?? null;
  }

  get remainingCount(): number {
    return Math.max(0, this.queue.length - 1);
  }

  get length(): number {
    return this.queue.length;
  }

  /**
   * Synchronizes with a new snapshot. Returns `true` if the visible popup
   * notice or remaining queue count changed.
   */
  sync(input: SpecialProjectSyncInput): boolean {
    const prevKey = this.queue[0] ? specialProjectEventKey(this.queue[0]) : null;
    const prevLen = this.queue.length;

    if (this.seededShipId !== input.shipId) {
      this.seededShipId = input.shipId;
      this.seenKeys.clear();
      this.queue.length = 0;
      for (const ev of input.events) {
        if (ev.kind === 'special_project_completed') {
          this.seenKeys.add(specialProjectEventKey(ev));
        }
      }
      return prevKey !== null || prevLen !== 0;
    }

    for (const ev of input.events) {
      if (ev.kind !== 'special_project_completed') continue;
      const key = specialProjectEventKey(ev);
      if (this.seenKeys.has(key)) continue;
      this.seenKeys.add(key);
      if (input.allowAutoPopup) {
        this.queue.push(ev);
      }
    }

    const nextKey = this.queue[0] ? specialProjectEventKey(this.queue[0]) : null;
    return prevKey !== nextKey || prevLen !== this.queue.length;
  }

  /**
   * Explicitly surfaces a completion notice (e.g. when clicking an alert bubble).
   * Moves it to the front without duplicating it if already queued.
   */
  show(ev: SpecialProjectCompletedEvent): boolean {
    const key = specialProjectEventKey(ev);
    this.seenKeys.add(key);
    const existingIdx = this.queue.findIndex((item) => specialProjectEventKey(item) === key);
    if (existingIdx === 0) return false;
    if (existingIdx > 0) {
      this.queue.splice(existingIdx, 1);
    }
    this.queue.unshift(ev);
    return true;
  }

  /** Dismisses the currently displayed notice and advances to the next queued one. */
  dismiss(): boolean {
    if (this.queue.length === 0) return false;
    this.queue.shift();
    return true;
  }

  /** Clears all queued notices without forgetting seen event keys. */
  dismissAll(): boolean {
    if (this.queue.length === 0) return false;
    this.queue.length = 0;
    return true;
  }

  /** Full reset for starting or leaving a session. */
  reset(): void {
    this.seededShipId = null;
    this.seenKeys.clear();
    this.queue.length = 0;
  }
}
