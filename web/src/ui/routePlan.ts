import type { RouteSample } from '../protocol.ts';

type Phase = 'turn' | 'accelerate' | 'cruise' | 'decelerate';
interface Segment {
  kind: Phase;
  first: number;
  last: number;
}

function phase(a: RouteSample, b: RouteSample, duration: number): Phase {
  const before = Math.hypot(a.vx, a.vy);
  const after = Math.hypot(b.vx, b.vy);
  const change = after - before;
  // Ignore minor steering corrections. A large change in velocity vector with
  // little change in speed is a turn, even when crossing the ±π bearing seam.
  const threshold = 3 * duration;
  if (Math.hypot(b.vx - a.vx, b.vy - a.vy) > Math.max(threshold, Math.abs(change) * Math.SQRT2)) return 'turn';
  if (Math.abs(change) <= threshold) return 'cruise';
  return change > 0 ? 'accelerate' : 'decelerate';
}

export interface RoutePlan {
  segments: Segment[];
  arrivals: { elapsed: number; lane: number }[];
  duration: number;
}

export function routePlan(samples: readonly RouteSample[]): RoutePlan {
  const segments: Segment[] = [];
  const arrivals: { elapsed: number; lane: number }[] = [];
  const duration = samples.at(-1)?.elapsed ?? 0;
  const laneEnds: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    // A stop indexes the outgoing interval. Only a handoff proves arrival;
    // the forecast may end in flight or continue coasting after the last order.
    if (b.stop > a.stop) {
      // Reserve 24px per marker even on a 200px-wide plot.
      let lane = 0;
      while (lane < laneEnds.length && laneEnds[lane]! > b.elapsed) lane++;
      laneEnds[lane] = b.elapsed + duration * 0.12;
      arrivals[a.stop] = { elapsed: b.elapsed, lane };
    }
    if (b.elapsed <= a.elapsed) continue;
    const kind = phase(a, b, b.elapsed - a.elapsed);
    const last = segments.at(-1);
    if (last?.kind === kind && samples[last.first]!.stop === a.stop) last.last = i;
    else segments.push({ kind, first: i - 1, last: i });
  }
  return { segments, arrivals, duration };
}
