export const MIN_ZOOM = 0.015;
export const MAX_ZOOM = 2.1;
export const DEFAULT_SYSTEM_ZOOM = 0.42;
export const TACTICAL_CLOSE_ZOOM = 1.2;

const ZOOM_STEP_TOLERANCE = 1.04;
const PINCH_MIN_DIST_PX = 4;
const PINCH_UNLOCK_PAN_PX = 8;
const TAP_SLOP_PX = 5;
const WAYPOINT_HOLD_MS = 450;

export function computeGalaxyOverviewZoom(width: number, height: number, mapHalf: number): number {
  const safeHalf = Math.max(1000, mapHalf);
  const fit = Math.min(Math.max(1, width), Math.max(1, height)) / (safeHalf * 2.18);
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fit));
}

/**
 * The 3 discrete zoom scale steps for the +/- map scale controls:
 * 0: Full galaxy overview
 * 1: Star system / sector scale
 * 2: Close tactical / orbital scale
 */
export function computeZoomSteps(
  width: number,
  height: number,
  mapHalf: number,
): readonly [number, number, number] {
  const overview = Math.min(0.18, computeGalaxyOverviewZoom(width, height, mapHalf));
  return [overview, DEFAULT_SYSTEM_ZOOM, TACTICAL_CLOSE_ZOOM];
}

export function stepZoomLevel(
  currentZoom: number,
  direction: 1 | -1,
  steps: readonly [number, number, number],
): number {
  if (direction === 1) {
    for (const level of steps) {
      if (level > currentZoom * ZOOM_STEP_TOLERANCE) return level;
    }
    return currentZoom;
  }
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const level = steps[i]!;
    if (level < currentZoom / ZOOM_STEP_TOLERANCE) return level;
  }
  return currentZoom;
}

export function canStepZoomLevel(
  currentZoom: number,
  direction: 1 | -1,
  steps: readonly [number, number, number],
): boolean {
  if (direction === 1) {
    return steps[steps.length - 1]! > currentZoom * ZOOM_STEP_TOLERANCE;
  }
  return steps[0]! < currentZoom / ZOOM_STEP_TOLERANCE;
}

export interface PointerSample {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  readonly pointerType: string;
  readonly shiftKey: boolean;
  readonly timeStamp: number;
}

export interface ChartGestureCallbacks {
  readonly hasView: () => boolean;
  readonly isNearOwnShip: (clientX: number, clientY: number) => boolean;
  readonly isFollowingShip: () => boolean;
  readonly isTargeting?: () => boolean;
  readonly onHover: (clientX: number, clientY: number) => void;
  readonly onHoverLeave: () => void;
  readonly onWaypointClick: (clientX: number, clientY: number) => void;
  readonly onSelectTap: (clientX: number, clientY: number) => void;
  readonly onThrustDrag: (clientX: number, clientY: number) => void;
  readonly onPanBy: (dx: number, dy: number) => void;
  readonly onPinchZoom: (factor: number, anchorX: number, anchorY: number) => void;
}

type DragMode = 'none' | 'thrust' | 'pan' | 'pinch' | 'aim';

interface Point {
  x: number;
  y: number;
}

/**
 * Pure multi-pointer gesture state machine for the star chart canvas:
 * - Single pointer: tap to inspect, drag ship for thrust, drag empty space to pan, hold to append
 * - Two pointers: pinch to zoom smoothly with simultaneous midpoint pan
 */
export class ChartGestureController {
  private readonly pointers = new Map<number, Point>();
  private mode: DragMode = 'none';
  private primaryPointerId: number | null = null;
  private downPos: Point = { x: 0, y: 0 };
  private lastPos: Point = { x: 0, y: 0 };
  private moved = false;
  private downTime = 0;
  private lastPinchDist = 0;
  private lastPinchMid: Point = { x: 0, y: 0 };
  private pinchStartMid: Point = { x: 0, y: 0 };
  private pinchStartA: Point = { x: 0, y: 0 };
  private pinchStartB: Point = { x: 0, y: 0 };
  private pinchPanned = false;
  private readonly cb: ChartGestureCallbacks;

  constructor(callbacks: ChartGestureCallbacks) {
    this.cb = callbacks;
  }

  getMode(): DragMode {
    return this.mode;
  }

  reset(): void {
    this.pointers.clear();
    this.mode = 'none';
    this.primaryPointerId = null;
    this.moved = false;
    this.lastPinchDist = 0;
    this.pinchPanned = false;
  }

  private getPinchMetrics(): {
    dist: number;
    midX: number;
    midY: number;
    a: Point;
    b: Point;
  } | null {
    const iter = this.pointers.values();
    const first = iter.next();
    const second = iter.next();
    if (first.done || second.done) return null;
    const a = first.value;
    const b = second.value;
    return {
      dist: Math.hypot(b.x - a.x, b.y - a.y),
      midX: (a.x + b.x) * 0.5,
      midY: (a.y + b.y) * 0.5,
      a,
      b,
    };
  }

  pointerDown(e: PointerSample): boolean {
    if (!this.cb.hasView()) return false;
    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (e.button === 2 && e.shiftKey) this.cb.onWaypointClick(e.clientX, e.clientY);
      return false;
    }

    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 1) {
      this.downTime = e.timeStamp;
      this.primaryPointerId = e.pointerId;
      this.downPos = { x: e.clientX, y: e.clientY };
      this.lastPos = { x: e.clientX, y: e.clientY };
      this.moved = false;
      if (e.pointerType === 'touch' && this.cb.isTargeting?.()) {
        // Touch has no hover: preview while aiming and confirm on release.
        this.mode = 'aim';
        this.cb.onHover(e.clientX, e.clientY);
      } else {
        this.mode = this.cb.isNearOwnShip(e.clientX, e.clientY) ? 'thrust' : 'pan';
      }
      return true;
    }

    // Second (or additional) pointer transitions cleanly into two-finger pinch zoom.
    if (this.mode === 'aim') this.cb.onHoverLeave();
    this.mode = 'pinch';
    this.primaryPointerId = null;
    this.moved = true;
    const metrics = this.getPinchMetrics();
    if (metrics) {
      this.lastPinchDist = metrics.dist;
      this.lastPinchMid = { x: metrics.midX, y: metrics.midY };
      this.pinchStartMid = { x: metrics.midX, y: metrics.midY };
      this.pinchStartA = { x: metrics.a.x, y: metrics.a.y };
      this.pinchStartB = { x: metrics.b.x, y: metrics.b.y };
      this.pinchPanned = !this.cb.isFollowingShip();
    }
    return true;
  }

  pointerMove(e: PointerSample): void {
    if (!this.cb.hasView()) return;
    if (!this.pointers.has(e.pointerId)) {
      if (this.pointers.size === 0 && this.mode === 'none') {
        this.cb.onHover(e.clientX, e.clientY);
      }
      return;
    }

    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.mode === 'pinch') {
      const metrics = this.getPinchMetrics();
      if (!metrics) return;
      if (!this.pinchPanned) {
        const dax = metrics.a.x - this.pinchStartA.x;
        const day = metrics.a.y - this.pinchStartA.y;
        const dbx = metrics.b.x - this.pinchStartB.x;
        const dby = metrics.b.y - this.pinchStartB.y;
        const sharedDirection = dax * dbx + day * dby > 0;
        const midTravel = Math.hypot(
          metrics.midX - this.pinchStartMid.x,
          metrics.midY - this.pinchStartMid.y,
        );
        if (sharedDirection && midTravel > PINCH_UNLOCK_PAN_PX) {
          this.pinchPanned = true;
        }
      }
      if (this.pinchPanned) {
        const dx = metrics.midX - this.lastPinchMid.x;
        const dy = metrics.midY - this.lastPinchMid.y;
        if (dx !== 0 || dy !== 0) {
          this.cb.onPanBy(dx, dy);
        }
      }
      if (this.lastPinchDist >= PINCH_MIN_DIST_PX && metrics.dist >= PINCH_MIN_DIST_PX) {
        const factor = metrics.dist / this.lastPinchDist;
        if (Number.isFinite(factor) && Math.abs(factor - 1) > 1e-4) {
          this.cb.onPinchZoom(factor, metrics.midX, metrics.midY);
        }
      }
      this.lastPinchDist = metrics.dist;
      this.lastPinchMid = { x: metrics.midX, y: metrics.midY };
      return;
    }

    if (e.pointerId !== this.primaryPointerId) return;
    if (this.mode === 'aim') {
      if (this.cb.isTargeting?.()) this.cb.onHover(e.clientX, e.clientY);
      return;
    }

    const dx = e.clientX - this.lastPos.x;
    const dy = e.clientY - this.lastPos.y;
    this.lastPos = { x: e.clientX, y: e.clientY };

    if (Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y) > TAP_SLOP_PX) {
      this.moved = true;
    }

    if (this.mode === 'thrust' && this.moved) {
      this.cb.onThrustDrag(e.clientX, e.clientY);
    } else if (this.mode === 'pan' && this.moved) {
      this.cb.onPanBy(dx, dy);
    }
  }

  pointerEnd(e: PointerSample, cancelled: boolean): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);

    if (this.mode === 'pinch') {
      if (this.pointers.size >= 2) {
        const metrics = this.getPinchMetrics();
        if (metrics) {
          this.lastPinchDist = metrics.dist;
          this.lastPinchMid = { x: metrics.midX, y: metrics.midY };
        }
      } else if (this.pointers.size === 1) {
        // Smoothly hand off the remaining finger to panning without a tap or jump.
        const remaining = this.pointers.entries().next();
        if (!remaining.done) {
          const [id, pt] = remaining.value;
          this.primaryPointerId = id;
          this.downPos = { x: pt.x, y: pt.y };
          this.lastPos = { x: pt.x, y: pt.y };
          this.moved = true;
          this.mode = 'pan';
        }
      } else {
        this.mode = 'none';
        this.primaryPointerId = null;
        this.lastPinchDist = 0;
        this.pinchPanned = false;
      }
      return;
    }

    if (this.mode === 'aim') {
      if (!cancelled && this.cb.hasView() && this.cb.isTargeting?.()) {
        this.cb.onSelectTap(e.clientX, e.clientY);
      }
      this.cb.onHoverLeave();
    } else if (
      !cancelled &&
      !this.moved &&
      this.cb.hasView() &&
      e.pointerId === this.primaryPointerId
    ) {
      if (e.pointerType === 'touch' && e.timeStamp - this.downTime >= WAYPOINT_HOLD_MS) {
        this.cb.onWaypointClick(e.clientX, e.clientY);
      } else {
        this.cb.onSelectTap(e.clientX, e.clientY);
      }
    }
    this.mode = 'none';
    this.primaryPointerId = null;
  }

  pointerLeave(): void {
    if (this.pointers.size === 0) {
      this.cb.onHoverLeave();
    }
  }
}

export function bindChartPointerGestures(
  canvas: HTMLCanvasElement,
  callbacks: ChartGestureCallbacks,
): { reset(): void; dispose(): void } {
  const controller = new ChartGestureController(callbacks);

  const onDown = (e: PointerEvent) => {
    if (controller.pointerDown(e)) {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on synthetic or disconnected pointers.
      }
    }
  };
  const onMove = (e: PointerEvent) => controller.pointerMove(e);
  const onUp = (e: PointerEvent) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    controller.pointerEnd(e, false);
  };
  const onCancel = (e: PointerEvent) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    controller.pointerEnd(e, true);
  };
  const onLeave = () => controller.pointerLeave();

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('pointerleave', onLeave);

  return {
    reset: () => controller.reset(),
    dispose: () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
    },
  };
}
