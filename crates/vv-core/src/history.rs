use std::collections::VecDeque;

use crate::physics::SIM_DT;
use crate::protocol::{CivTraceView, FogStampView, TracePointView, TraceSegmentView, ViewHistory};
use crate::ship::{ShipId, ShipIntel, ShipPhysics, ShipTech, DUST_LV1_VISION_MULT};
use crate::world::Galaxy;

const MIN_PATH_DIST_SQ: f64 = 14.0 * 14.0;
const TELEPORT_SPLIT_DIST_SQ: f32 = 240.0 * 240.0;
const MAX_PATH_SAMPLES: usize = 1800;
const MIN_FOG_MOVE: f64 = 20.0;
const FOG_MOVE_FRAC: f64 = 0.04;
const FOG_RADIUS_GROWTH: f64 = 12.0;

#[derive(Debug, Clone, Copy)]
struct PathSample {
    tick: u64,
    x: f32,
    y: f32,
}

#[derive(Debug, Clone, Copy)]
struct ObservedSpan {
    start_tick: u64,
    end_tick: u64,
    start_x: f32,
    start_y: f32,
    end_x: f32,
    end_y: f32,
}

/// Per-match exploration and trajectory history tracked deterministically inside `GameWorld`.
///
/// Stores each civilization's own fog sweeps and path once, plus compact visibility
/// intervals `(viewer, rival) -> [ObservedSpan]` so rival trails reconstruct faithfully
/// with strict Fog of War compliance and minimal checkpoint cloning overhead.
#[derive(Debug, Clone)]
pub struct WorldHistory {
    ship_count: usize,
    fog_stamps: Vec<Vec<FogStampView>>,
    own_paths: Vec<VecDeque<PathSample>>,
    was_active: Vec<bool>,
    /// Indexed by `viewer * ship_count + rival`.
    observed_spans: Vec<Vec<ObservedSpan>>,
    /// Indexed by `viewer * ship_count + rival`.
    currently_visible: Vec<bool>,
}

impl WorldHistory {
    pub fn new(ship_count: usize) -> Self {
        let pair_count = ship_count * ship_count;
        Self {
            ship_count,
            fog_stamps: vec![Vec::new(); ship_count],
            own_paths: vec![VecDeque::new(); ship_count],
            was_active: vec![false; ship_count],
            observed_spans: vec![Vec::new(); pair_count],
            currently_visible: vec![false; pair_count],
        }
    }

    pub fn record_tick(
        &mut self,
        tick: u64,
        galaxy: &Galaxy,
        physics: &[ShipPhysics],
        intels: &[ShipIntel],
        techs: &[ShipTech],
    ) {
        let n = self.ship_count;
        debug_assert_eq!(physics.len(), n);
        debug_assert_eq!(intels.len(), n);
        debug_assert_eq!(techs.len(), n);

        // 1. Own ship trajectories & sensor fog sweeps.
        for i in 0..n {
            let phys = &physics[i];
            let active = phys.alive && !phys.extracted;
            let x = phys.pos.x as f32;
            let y = phys.pos.y as f32;

            if active {
                // Fog sweep stamp uses Lv1 travel corridor only; Lv2 reveals star systems
                // directly without marking the empty void between systems as explored.
                let sensor = intels[i].sensor_range;
                if sensor > 0.0 {
                    let stamps = &mut self.fog_stamps[i];
                    let should_stamp = match stamps.last() {
                        None => true,
                        Some(last) => {
                            let dx = phys.pos.x - f64::from(last.x);
                            let dy = phys.pos.y - f64::from(last.y);
                            let thresh = (sensor * FOG_MOVE_FRAC).max(MIN_FOG_MOVE);
                            dx * dx + dy * dy >= thresh * thresh
                                || sensor - f64::from(last.radius) >= FOG_RADIUS_GROWTH
                        }
                    };
                    if should_stamp {
                        stamps.push(FogStampView {
                            x,
                            y,
                            radius: sensor as f32,
                        });
                    }
                    if techs[i].has_wormhole_vision() && !galaxy.wormholes.is_empty() {
                        for exit_wh in &galaxy.wormholes {
                            let exit_r = galaxy.wormhole_vision_radius(
                                phys.pos,
                                exit_wh,
                                sensor,
                                DUST_LV1_VISION_MULT,
                            );
                            if exit_r < 24.0 {
                                continue;
                            }
                            let wx = exit_wh.pos.x as f32;
                            let wy = exit_wh.pos.y as f32;
                            let covered = stamps.iter().rev().any(|s| {
                                (s.x - wx).abs() < 1.0
                                    && (s.y - wy).abs() < 1.0
                                    && f64::from(s.radius) + FOG_RADIUS_GROWTH >= exit_r
                            });
                            if !covered {
                                stamps.push(FogStampView {
                                    x: wx,
                                    y: wy,
                                    radius: exit_r as f32,
                                });
                            }
                        }
                    }
                }

                // Own trajectory sample (matches MovementTraceMemory MIN_SAMPLE_DIST = 14 km).
                let path = &mut self.own_paths[i];
                let should_push = match path.back() {
                    None => true,
                    Some(last) => {
                        let dx = phys.pos.x - f64::from(last.x);
                        let dy = phys.pos.y - f64::from(last.y);
                        dx * dx + dy * dy >= MIN_PATH_DIST_SQ
                    }
                };
                if should_push {
                    push_bounded(path, PathSample { tick, x, y });
                }
            } else if self.was_active[i] {
                // Capture exact final position at death/extraction.
                let path = &mut self.own_paths[i];
                let distinct = path.back().is_none_or(|last| {
                    let dx = phys.pos.x - f64::from(last.x);
                    let dy = phys.pos.y - f64::from(last.y);
                    dx * dx + dy * dy >= 1.0
                });
                if distinct {
                    push_bounded(path, PathSample { tick, x, y });
                }
            }
            self.was_active[i] = active;
        }

        // 2. Per-viewer rival visibility intervals (strictly matches build_view Lv1 predicate + dust + wormhole vision).
        for viewer in 0..n {
            let v_pos = physics[viewer].pos;
            let sensor = intels[viewer].sensor_range;
            let wh_vis = techs[viewer].has_wormhole_vision();
            let row = viewer * n;

            for rival in 0..n {
                if rival == viewer {
                    continue;
                }
                let pair = row + rival;
                let rp = &physics[rival];
                let visible = rp.alive
                    && !rp.extracted
                    && (galaxy.can_see_lv1_ex(v_pos, rp.pos, sensor, wh_vis)
                        || galaxy.is_pulsar_exposed(rp.pos));

                if visible {
                    let rx = rp.pos.x as f32;
                    let ry = rp.pos.y as f32;
                    let jumped = self.currently_visible[pair]
                        && self.observed_spans[pair]
                            .last()
                            .is_some_and(|span| dist_sq_f32(span.end_x, span.end_y, rx, ry) > TELEPORT_SPLIT_DIST_SQ);
                    if self.currently_visible[pair] && !jumped {
                        if let Some(span) = self.observed_spans[pair].last_mut() {
                            span.end_tick = tick;
                            span.end_x = rx;
                            span.end_y = ry;
                        }
                    } else {
                        self.observed_spans[pair].push(ObservedSpan {
                            start_tick: tick,
                            end_tick: tick,
                            start_x: rx,
                            start_y: ry,
                            end_x: rx,
                            end_y: ry,
                        });
                    }
                }
                self.currently_visible[pair] = visible;
            }
        }
    }

    /// Build fog-of-war stamps and movement traces for either Full Galaxy (`target == None`)
    /// or a single civilization's private Fog-of-War POV (`target == Some(viewer)`).
    pub fn build_view(&self, tick: u64, target: Option<ShipId>, map_focus: ShipId) -> ViewHistory {
        let n = self.ship_count;
        match target {
            None => {
                let focus_idx = (map_focus as usize).min(n.saturating_sub(1));
                let mut traces = Vec::with_capacity(n);
                for id in 0..n {
                    if let Some(trace) = self.build_full_trace(id, id == focus_idx) {
                        traces.push(trace);
                    }
                }
                ViewHistory {
                    tick,
                    fog_stamps: Vec::new(),
                    traces,
                }
            }
            Some(viewer) => {
                let v_idx = (viewer as usize).min(n.saturating_sub(1));
                let fog_stamps = self.fog_stamps[v_idx].clone();
                let mut traces = Vec::new();
                if let Some(own) = self.build_full_trace(v_idx, true) {
                    traces.push(own);
                }
                let row = v_idx * n;
                for rival in 0..n {
                    if rival == v_idx {
                        continue;
                    }
                    let spans = &self.observed_spans[row + rival];
                    if spans.is_empty() {
                        continue;
                    }
                    if let Some(trace) = self.build_rival_trace(rival, spans) {
                        traces.push(trace);
                    }
                }
                ViewHistory {
                    tick,
                    fog_stamps,
                    traces,
                }
            }
        }
    }

    fn build_full_trace(&self, ship_idx: usize, is_self: bool) -> Option<CivTraceView> {
        let path = &self.own_paths[ship_idx];
        let last = path.back()?;
        let mut segments: Vec<TraceSegmentView> = Vec::new();
        let mut current: Vec<TracePointView> = Vec::new();
        for s in path {
            let pt = TracePointView {
                x: s.x,
                y: s.y,
                time: tick_time(s.tick),
            };
            if let Some(prev) = current.last() {
                if dist_sq_f32(prev.x, prev.y, pt.x, pt.y) > TELEPORT_SPLIT_DIST_SQ {
                    segments.push(TraceSegmentView { points: current });
                    current = Vec::new();
                }
            }
            current.push(pt);
        }
        if !current.is_empty() {
            segments.push(TraceSegmentView { points: current });
        }
        Some(CivTraceView {
            id: ship_idx as ShipId,
            is_self,
            segments,
            last_observed_tick: last.tick,
            last_observed_time: tick_time(last.tick),
        })
    }

    fn build_rival_trace(&self, rival_idx: usize, spans: &[ObservedSpan]) -> Option<CivTraceView> {
        let path = &self.own_paths[rival_idx];
        let mut segments: Vec<TraceSegmentView> = Vec::with_capacity(spans.len());
        let mut total_points = 0usize;

        for span in spans {
            let mut pts = Vec::new();
            let start_pt = TracePointView {
                x: span.start_x,
                y: span.start_y,
                time: tick_time(span.start_tick),
            };
            pts.push(start_pt);

            // Binary-search the rival's contiguous path for samples inside [start_tick, end_tick].
            let lo = path.partition_point(|s| s.tick < span.start_tick);
            let hi = path.partition_point(|s| s.tick <= span.end_tick);
            for idx in lo..hi {
                let s = path[idx];
                let prev = pts.last().unwrap();
                if dist_sq_f32(prev.x, prev.y, s.x, s.y) >= MIN_PATH_DIST_SQ as f32 {
                    pts.push(TracePointView {
                        x: s.x,
                        y: s.y,
                        time: tick_time(s.tick),
                    });
                }
            }

            if span.end_tick > span.start_tick {
                let prev = pts.last().unwrap();
                if dist_sq_f32(prev.x, prev.y, span.end_x, span.end_y) >= 1.0 {
                    pts.push(TracePointView {
                        x: span.end_x,
                        y: span.end_y,
                        time: tick_time(span.end_tick),
                    });
                }
            }

            total_points += pts.len();
            segments.push(TraceSegmentView { points: pts });
        }

        // Trim oldest points first to match MAX_PATH_SAMPLES bound.
        while total_points > MAX_PATH_SAMPLES && !segments.is_empty() {
            let excess = total_points - MAX_PATH_SAMPLES;
            let first_len = segments[0].points.len();
            if first_len <= excess {
                total_points -= first_len;
                segments.remove(0);
            } else {
                segments[0].points.drain(0..excess);
                total_points -= excess;
            }
        }

        let last_span = spans.last()?;
        if segments.is_empty() {
            return None;
        }
        Some(CivTraceView {
            id: rival_idx as ShipId,
            is_self: false,
            segments,
            last_observed_tick: last_span.end_tick,
            last_observed_time: tick_time(last_span.end_tick),
        })
    }
}

#[inline]
fn push_bounded(path: &mut VecDeque<PathSample>, sample: PathSample) {
    if path.len() >= MAX_PATH_SAMPLES {
        path.pop_front();
    }
    path.push_back(sample);
}

#[inline]
fn tick_time(tick: u64) -> f32 {
    (tick as f64 * SIM_DT) as f32
}

#[inline]
fn dist_sq_f32(ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let dx = ax - bx;
    let dy = ay - by;
    dx * dx + dy * dy
}

#[cfg(test)]
mod tests {
    use crate::{Command, GameWorld, MatchConfig, Playback, RecordedMatch, RouteStop, Vec2};

    #[test]
    fn history_respects_fog_of_war_and_splits_rival_segments() {
        let mut w = GameWorld::new(MatchConfig {
            ai_count: 1,
            pulsar_count: 0,
            wall_close_speed: 0.0,
            ..MatchConfig::default()
        });
        // Keep ship 1 stationary far outside sensor range initially.
        w.metas[1].is_human = true;
        w.metas[1].personality = None;
        w.apply_command(0, Command::ClearRoute);
        w.apply_command(1, Command::ClearRoute);
        w.physics[0].vel = Vec2::ZERO;
        w.physics[1].vel = Vec2::ZERO;
        w.physics[0].pos = Vec2::new(-3000.0, 0.0);
        w.physics[1].pos = Vec2::new(3000.0, 0.0);
        // Reset history to clean positions
        w.step_ticks(30);
        let hidden = w.build_view_history(Some(0), 0);
        assert!(hidden.fog_stamps.len() >= 1);
        assert!(hidden.traces.iter().any(|t| t.id == 0 && t.is_self));
        assert!(
            !hidden.traces.iter().any(|t| t.id == 1),
            "unseen rival must never appear in private POV history"
        );

        // Full galaxy view exposes both ships and no fog stamps, with map_focus anchoring is_self.
        let map_hist = w.build_view_history(None, 1);
        assert!(map_hist.fog_stamps.is_empty());
        assert_eq!(map_hist.traces.len(), 2);
        assert!(map_hist.traces.iter().any(|t| t.id == 1 && t.is_self));
        assert!(map_hist.traces.iter().any(|t| t.id == 0 && !t.is_self));
        assert_eq!(w.build_map_inspector_view(1).self_ship.id, 1);

        // Move rival inside ship 0's sensor range, then out, then back in -> 2 segments.
        w.physics[1].pos = Vec2::new(-2600.0, 0.0);
        w.physics[1].vel = Vec2::new(0.0, 40.0);
        w.step_ticks(20);
        w.physics[1].pos = Vec2::new(3000.0, 0.0);
        w.physics[1].vel = Vec2::ZERO;
        w.step_ticks(10);
        w.physics[1].pos = Vec2::new(-2500.0, 200.0);
        w.step_ticks(15);

        let seen = w.build_view_history(Some(0), 0);
        let rival = seen.traces.iter().find(|t| t.id == 1).expect("rival observed");
        assert_eq!(rival.segments.len(), 2, "fog gap must split rival trace into 2 segments");
    }

    #[test]
    fn replay_seek_reconstructs_exact_fog_and_path_history() {
        let mut live = RecordedMatch::new(MatchConfig {
            ai_count: 1,
            map_half_size: 3200.0,
            wall_close_speed: 30.0,
            pulsar_count: 0,
            ..MatchConfig::default()
        });
        live.set_ship_controller(1, true);
        live.apply_command(
            0,
            Command::SetRoute {
                stops: vec![RouteStop::Waypoint { x: 1600.0, y: 0.0 }],
            },
        );
        live.step_ticks(600);
        let mid_tick = live.world().tick;
        let mid_hist_0 = live.world().build_view_history(Some(0), 0);
        let mid_hist_map = live.world().build_view_history(None, 1);
        assert!(mid_hist_0.fog_stamps.len() > 2);
        assert!(mid_hist_0.traces[0].segments[0].points.len() > 5);

        live.step_ticks(12_000);
        assert!(live.world().is_finished());
        let bytes = live.recording_bytes().expect("finished match produces recording");

        let mut playback = Playback::from_bytes(&bytes).unwrap();
        playback.seek(playback.end_tick());
        // Seek backward past checkpoint and compare exact fog + traces.
        playback.seek(mid_tick);
        assert_eq!(playback.world().build_view_history(Some(0), 0), mid_hist_0);
        assert_eq!(playback.world().build_view_history(None, 1), mid_hist_map);
    }
}
