use crate::combat::{MiniBlackhole, ProjectileKind};
use crate::math::{cos, sin, Vec2, TAU};
use crate::physics::{FULL_GRAVITY_RANGE_SQ, GRAVITY_RANGE_SQ, SHIP_RADIUS};
use crate::ship::{ShipId, ShipPhysics};
use crate::world::{DeathWalls, Galaxy, WarpGate};
use serde::{Deserialize, Serialize};
use std::f64::consts::FRAC_PI_4;

pub type NonCivId = u32;

/// Sentinel `CombatTracer::attacker` value for shots fired by non-civilization entities.
pub const NON_CIV_ATTACKER_SENTINEL: ShipId = ShipId::MAX;

pub const GATE_GUARDIANS_PER_GATE: usize = 2;
pub const GUARDIAN_PATROL_RADIUS: f64 = 270.0;
pub const GUARDIAN_AGGRO_RADIUS: f64 = 860.0;
pub const GUARDIAN_LEASH_RADIUS: f64 = 1280.0;
pub const GUARDIAN_ENDGAME_DETECT_RADIUS: f64 = 1250.0;
/// Distance outside the closed Death Walls at which endgame guardians still
/// engage/hunt ships (matching pulse lance range so ships cannot camp the edge).
pub const GUARDIAN_ENDGAME_WALL_MARGIN: f64 = 760.0;
/// Wingman spacing for coordinated endgame guardian packs (wide enough to avoid
/// single-torpedo multi-hits while keeping the squad tightly grouped).
pub const GUARDIAN_PACK_SPACING: f64 = 190.0;
pub const GUARDIAN_PACK_SEPARATION_RADIUS: f64 = 155.0;
pub const GUARDIAN_ENGAGE_STANDOFF: f64 = 320.0;
const MAX_PACK_MEMBERS: usize = 32;
pub const GUARDIAN_MAX_SPEED: f64 = 96.0;
pub const GUARDIAN_ACCEL: f64 = 52.0;
pub const GUARDIAN_PATROL_ANGULAR_RATE: f64 = 0.24;
pub const GUARDIAN_MAX_HP: f64 = 340.0;
pub const GUARDIAN_DRONE_JAMMING: f64 = 0.28;
pub const GUARDIAN_COLOR: &str = "#ff5e6c";

/// Extensible taxonomy of autonomous non-civilization entities.
/// Future archetypes (e.g., raiders, leviathans, derelict defenses) append variants here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NonCivKind {
    GateGuardian,
}

#[derive(Debug, Clone, Copy)]
pub struct NonCivWeaponSpec {
    pub kind: ProjectileKind,
    pub range: f64,
    pub accuracy: f64,
    pub damage: f64,
    pub cooldown: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct NonCivSpec {
    pub kind: NonCivKind,
    pub max_hp: f64,
    pub drone_jamming: f64,
    pub max_speed: f64,
    pub accel: f64,
    pub weapons: [Option<NonCivWeaponSpec>; 2],
}

const GATE_GUARDIAN_SPEC: NonCivSpec = NonCivSpec {
    kind: NonCivKind::GateGuardian,
    max_hp: GUARDIAN_MAX_HP,
    drone_jamming: GUARDIAN_DRONE_JAMMING,
    max_speed: GUARDIAN_MAX_SPEED,
    accel: GUARDIAN_ACCEL,
    weapons: [
        // Mid-range pulse lance: pressures approaching or kiting ships.
        Some(NonCivWeaponSpec {
            kind: ProjectileKind::Artillery,
            range: 760.0,
            accuracy: 0.74,
            damage: 22.0,
            cooldown: 3.6,
        }),
        // Close-range interceptor swarm: shreds ships attempting to rush the gate dock.
        Some(NonCivWeaponSpec {
            kind: ProjectileKind::DroneBeam,
            range: 420.0,
            accuracy: 0.90,
            damage: 11.0,
            cooldown: 1.4,
        }),
    ],
};

impl NonCivKind {
    #[inline]
    pub const fn spec(self) -> &'static NonCivSpec {
        match self {
            Self::GateGuardian => &GATE_GUARDIAN_SPEC,
        }
    }
}

/// Tagged behavior state machine for non-civilization entities.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NonCivBehavior {
    GateGuardian {
        gate_id: u8,
        slot: u8,
        patrol_radius: f64,
        aggro_radius: f64,
        leash_radius: f64,
        patrol_angle: f64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NonCivEntity {
    pub id: NonCivId,
    pub kind: NonCivKind,
    pub name: String,
    pub color: String,
    pub pos: Vec2,
    pub vel: Vec2,
    pub heading: f64,
    pub engine_power: f64,
    pub hp: f64,
    pub max_hp: f64,
    pub drone_jamming: f64,
    pub alive: bool,
    pub behavior: NonCivBehavior,
    pub target_ship: Option<ShipId>,
    pub weapon_cooldowns: [f64; 2],
}

/// Shared tactical snapshot computed once per tick when Death Walls have closed in,
/// giving all surviving guardians full vision across the final arena and a unified
/// pack target + formation plan so they stay together and coordinate.
#[derive(Clone, Copy)]
pub struct EndgamePackSnapshot {
    pub count: usize,
    pub members: [(NonCivId, Vec2); MAX_PACK_MEMBERS],
    pub centroid: Vec2,
    pub target_ship: Option<ShipId>,
    pub patrol_anchor: Vec2,
    pub patrol_vel: Vec2,
    pub patrol_angle: f64,
}

impl EndgamePackSnapshot {
    pub fn build(
        entities: &[NonCivEntity],
        dt: f64,
        galaxy: &Galaxy,
        ships: &[ShipPhysics],
    ) -> Option<Self> {
        if !galaxy.walls_closed_in() {
            return None;
        }
        let mut members = [(0 as NonCivId, Vec2::ZERO); MAX_PACK_MEMBERS];
        let mut count = 0usize;
        let mut sum_pos = Vec2::ZERO;
        let mut lead_id = NonCivId::MAX;
        let mut shared_angle = 0.0f64;
        let mut target_votes = [0u8; crate::world::MAX_AI_COUNT + 1];

        for entity in entities {
            if !entity.alive {
                continue;
            }
            let NonCivBehavior::GateGuardian { patrol_angle, .. } = entity.behavior;
            if count < MAX_PACK_MEMBERS {
                members[count] = (entity.id, entity.pos);
                count += 1;
            }
            sum_pos += entity.pos;
            if entity.id < lead_id {
                lead_id = entity.id;
                shared_angle = patrol_angle;
            }
            if let Some(sid) = entity.target_ship {
                let idx = sid as usize;
                if idx < target_votes.len() {
                    target_votes[idx] = target_votes[idx].saturating_add(1);
                }
            }
        }
        if count == 0 {
            return None;
        }

        // Stable ID ordering ensures formation ranks never jitter if another entity dies.
        members[..count].sort_unstable_by_key(|&(id, _)| id);
        let centroid = sum_pos * (1.0 / count as f64);

        let in_edge_margin = |pos: Vec2| {
            galaxy.walls.distance_to_nearest(pos) >= -GUARDIAN_ENDGAME_WALL_MARGIN
        };
        let mut prev_pack_target: Option<ShipId> = None;
        let mut best_votes = 0u8;
        for (i, sp) in ships.iter().enumerate() {
            let votes = if i < target_votes.len() {
                target_votes[i]
            } else {
                0
            };
            if votes > best_votes && sp.alive && !sp.extracted && in_edge_margin(sp.pos) {
                best_votes = votes;
                prev_pack_target = Some(i as ShipId);
            }
        }

        // Priority 1: Full vision across the entire final remaining arena (ignoring sensor
        // distance and cosmic dust). The whole pack focuses on one shared target.
        let mut best_in_arena: Option<(ShipId, f64)> = None;
        for (i, sp) in ships.iter().enumerate() {
            if !sp.alive || sp.extracted || galaxy.walls.is_outside(sp.pos) {
                continue;
            }
            let sid = i as ShipId;
            let stickiness = if Some(sid) == prev_pack_target {
                180.0
            } else {
                0.0
            };
            let score = centroid.dist(sp.pos) - stickiness;
            if best_in_arena.is_none_or(|(_, bs)| score < bs) {
                best_in_arena = Some((sid, score));
            }
        }

        // Priority 2: If no living ship is inside the final arena, maintain retaliation or
        // engage visible ships skimming within weapon range just outside the Death Walls.
        let target_ship = if let Some((sid, _)) = best_in_arena {
            Some(sid)
        } else if let Some(prev) = prev_pack_target {
            Some(prev)
        } else {
            let mut best_edge: Option<(ShipId, f64)> = None;
            for (i, sp) in ships.iter().enumerate() {
                if !sp.alive || sp.extracted || !in_edge_margin(sp.pos) {
                    continue;
                }
                let spotted = galaxy.is_pulsar_exposed(sp.pos)
                    || members[..count].iter().any(|&(_, m_pos)| {
                        galaxy.can_see_lv1_ex(m_pos, sp.pos, GUARDIAN_ENDGAME_DETECT_RADIUS, false)
                    });
                if spotted {
                    let d = centroid.dist(sp.pos);
                    if best_edge.is_none_or(|(_, bd)| d < bd) {
                        best_edge = Some((i as ShipId, d));
                    }
                }
            }
            best_edge.map(|(sid, _)| sid)
        };

        let (patrol_anchor, patrol_vel) =
            endgame_patrol_step(&galaxy.walls, &mut shared_angle, GUARDIAN_MAX_SPEED, dt);

        Some(Self {
            count,
            members,
            centroid,
            target_ship,
            patrol_anchor,
            patrol_vel,
            patrol_angle: shared_angle,
        })
    }

    #[inline]
    fn rank_of(&self, id: NonCivId) -> usize {
        self.members[..self.count]
            .iter()
            .position(|&(mid, _)| mid == id)
            .unwrap_or(0)
    }
}

impl NonCivEntity {
    pub fn new_gate_guardian(id: NonCivId, gate: &WarpGate, slot: u8) -> Self {
        let spec = NonCivKind::GateGuardian.spec();
        let angle = (slot as f64) * (TAU / GATE_GUARDIANS_PER_GATE as f64);
        let radial = Vec2::from_angle(angle);
        let tangent = Vec2::new(-radial.y, radial.x);
        let pos = gate.pos + radial * GUARDIAN_PATROL_RADIUS;
        let patrol_speed = GUARDIAN_PATROL_RADIUS * GUARDIAN_PATROL_ANGULAR_RATE;
        let vel = tangent * patrol_speed;
        let suffix = if slot == 0 { "I" } else { "II" };
        Self {
            id,
            kind: NonCivKind::GateGuardian,
            name: format!("{} Guardian {}", gate.name, suffix),
            color: GUARDIAN_COLOR.to_string(),
            pos,
            vel,
            heading: vel.angle(),
            engine_power: 0.25,
            hp: spec.max_hp,
            max_hp: spec.max_hp,
            drone_jamming: spec.drone_jamming,
            alive: true,
            behavior: NonCivBehavior::GateGuardian {
                gate_id: gate.id,
                slot,
                patrol_radius: GUARDIAN_PATROL_RADIUS,
                aggro_radius: GUARDIAN_AGGRO_RADIUS,
                leash_radius: GUARDIAN_LEASH_RADIUS,
                patrol_angle: angle,
            },
            target_ship: None,
            weapon_cooldowns: [0.0; 2],
        }
    }

    #[inline]
    pub fn anchor_gate_id(&self) -> Option<u8> {
        match self.behavior {
            NonCivBehavior::GateGuardian { gate_id, .. } => Some(gate_id),
        }
    }

    #[inline]
    pub fn spec(&self) -> &'static NonCivSpec {
        self.kind.spec()
    }

    /// Retaliate against a ship that fires at this entity within its active patrol boundary.
    pub fn notify_damaged_by(&mut self, attacker: ShipId, attacker_pos: Vec2, galaxy: &Galaxy) {
        if !self.alive {
            return;
        }
        match self.behavior {
            NonCivBehavior::GateGuardian {
                gate_id,
                leash_radius,
                ..
            } => {
                if galaxy.walls_closed_in() {
                    if galaxy.walls.distance_to_nearest(attacker_pos)
                        >= -GUARDIAN_ENDGAME_WALL_MARGIN
                        && self.target_ship.is_none()
                    {
                        self.target_ship = Some(attacker);
                    }
                    return;
                }
                let Some(gate) = galaxy.gates.get(gate_id as usize) else {
                    return;
                };
                if attacker_pos.dist_sq(gate.pos) <= leash_radius * leash_radius {
                    if self.target_ship.is_none() {
                        self.target_ship = Some(attacker);
                    }
                }
            }
        }
    }

    /// Step autonomous AI target selection, movement, and dynamic mini-blackhole interactions.
    /// Returns any collision damage inflicted by mini-blackholes this tick.
    pub fn step_motion(
        &mut self,
        dt: f64,
        galaxy: &Galaxy,
        ships: &[ShipPhysics],
        blackholes: &[MiniBlackhole],
        endgame_pack: Option<&EndgamePackSnapshot>,
    ) -> f64 {
        if !self.alive {
            return 0.0;
        }
        for cd in &mut self.weapon_cooldowns {
            if *cd > 0.0 {
                *cd = (*cd - dt).max(0.0);
            }
        }

        let spec = self.spec();
        let desired_vel = match (&mut self.behavior, endgame_pack) {
            (
                NonCivBehavior::GateGuardian {
                    patrol_angle,
                    ..
                },
                Some(pack),
            ) => {
                *patrol_angle = pack.patrol_angle;
                self.target_ship = pack.target_ship;

                let rank = pack.rank_of(self.id);
                let centered_idx =
                    (rank as f64) - 0.5 * (pack.count.saturating_sub(1) as f64);

                let mut v = if let Some(tid) = self.target_ship {
                    let target = &ships[tid as usize];
                    let pack_to_target = target.pos - pack.centroid;
                    let pack_dist = pack_to_target.len().max(1.0);

                    if pack_dist <= GUARDIAN_ENGAGE_STANDOFF * 1.75 {
                        // Close-range coordinated crescent: all pack members hold compact angular
                        // slots on the same side of the prey and orbit together in one direction.
                        let from_target = pack.centroid - target.pos;
                        let base_angle = if from_target.len_sq() > 1.0 {
                            from_target.angle()
                        } else {
                            0.0
                        };
                        let slot_arc = (230.0 / GUARDIAN_ENGAGE_STANDOFF)
                            .min(2.2 / (pack.count.max(1) as f64));
                        let slot_angle = base_angle + 0.42 + centered_idx * slot_arc;
                        let slot_pos =
                            target.pos + Vec2::from_angle(slot_angle) * GUARDIAN_ENGAGE_STANDOFF;
                        target.vel * 0.65 + (slot_pos - self.pos) * 0.95
                    } else {
                        // Coordinated pursuit formation: lead the prey together and rally trailing
                        // squadmates so the pack strikes as one unit instead of piecemeal.
                        let lead_t = (pack_dist / spec.max_speed).min(4.0) * 0.55;
                        let predicted = target.pos + target.vel * lead_t;
                        let inset = 60.0;
                        let aim_pos = Vec2::new(
                            predicted
                                .x
                                .clamp(galaxy.walls.min_x + inset, galaxy.walls.max_x - inset),
                            predicted
                                .y
                                .clamp(galaxy.walls.min_y + inset, galaxy.walls.max_y - inset),
                        );
                        let chase_raw = aim_pos - pack.centroid;
                        let chase_dir = if chase_raw.len_sq() > 1.0 {
                            chase_raw.normalized_or_zero()
                        } else {
                            (target.pos - self.pos).normalized_or_zero()
                        };
                        let chase_right = Vec2::new(-chase_dir.y, chase_dir.x);
                        let lat = centered_idx * GUARDIAN_PACK_SPACING;
                        let trail = centered_idx.abs() * (GUARDIAN_PACK_SPACING * 0.35);
                        let slot_pos = aim_pos
                            - chase_dir * (GUARDIAN_ENGAGE_STANDOFF + trail)
                            + chase_right * lat;

                        let to_slot = slot_pos - self.pos;
                        let mut chase_v = if to_slot.len_sq() > 1.0 {
                            to_slot.normalized_or_zero() * spec.max_speed
                        } else {
                            chase_dir * spec.max_speed
                        };

                        if pack.count > 1 {
                            let ahead = (self.pos - pack.centroid).dot(chase_dir);
                            if ahead > 120.0 {
                                // Ease throttle slightly when ahead of squadmates so the pack
                                // regroups tightly while continuing to close on the prey.
                                let regroup_scale =
                                    (1.0 - ((ahead - 120.0) / 420.0) * 0.45).clamp(0.55, 1.0);
                                chase_v = chase_v * regroup_scale;
                                let wing_lane = pack.centroid + chase_right * lat;
                                chase_v += (wing_lane - self.pos) * 0.18;
                            }
                        }
                        chase_v
                    }
                } else {
                    // Cohesive chevron patrol around the shared pack patrol anchor.
                    let fwd = if pack.patrol_vel.len_sq() > 1.0 {
                        pack.patrol_vel.normalized_or_zero()
                    } else {
                        Vec2::new(1.0, 0.0)
                    };
                    let right = Vec2::new(-fwd.y, fwd.x);
                    let lat = centered_idx * GUARDIAN_PACK_SPACING;
                    let trail = centered_idx.abs() * (GUARDIAN_PACK_SPACING * 0.35);
                    let slot_pos = pack.patrol_anchor + right * lat - fwd * trail;
                    pack.patrol_vel + (slot_pos - self.pos) * 0.70
                };

                // Keep pack members cleanly spaced without stacking on a single point.
                for &(other_id, other_pos) in &pack.members[..pack.count] {
                    if other_id == self.id {
                        continue;
                    }
                    let away = self.pos - other_pos;
                    let d2 = away.len_sq();
                    if d2 < GUARDIAN_PACK_SEPARATION_RADIUS * GUARDIAN_PACK_SEPARATION_RADIUS {
                        let d = d2.sqrt();
                        let n = if d > 1e-3 {
                            away * (1.0 / d)
                        } else {
                            Vec2::from_angle((rank as f64) * 2.1)
                        };
                        let strength = ((GUARDIAN_PACK_SEPARATION_RADIUS - d)
                            / GUARDIAN_PACK_SEPARATION_RADIUS)
                            .clamp(0.0, 1.0);
                        v += n * (spec.max_speed * 0.85 * strength);
                    }
                }

                // Keep endgame guardians inside the remaining arena rather than drifting into
                // the Death Wall void while chasing or entering from an outer gate.
                v += wall_containment_push(self.pos, &galaxy.walls, spec.max_speed);
                // Smoothly skirt around star cores when sweeping across the arena.
                v += star_avoidance_push(self.pos, galaxy, spec.max_speed);
                v.clamped_len(spec.max_speed)
            }
            (
                NonCivBehavior::GateGuardian {
                    gate_id,
                    slot,
                    patrol_radius,
                    aggro_radius,
                    leash_radius,
                    patrol_angle,
                },
                None,
            ) => {
                let Some(gate) = galaxy.gates.get(*gate_id as usize) else {
                    return 0.0;
                };
                let gate_pos = gate.pos;
                let aggro_sq = *aggro_radius * *aggro_radius;
                let leash_sq = *leash_radius * *leash_radius;

                // Validate existing target (must stay alive, non-extracted, and within leash).
                let current_valid = self.target_ship.filter(|&sid| {
                    ships.get(sid as usize).is_some_and(|sp| {
                        sp.alive && !sp.extracted && sp.pos.dist_sq(gate_pos) <= leash_sq
                    })
                });

                // Prefer the closest intruder inside the gate's patrol/aggro region.
                let mut best_intruder: Option<(ShipId, f64)> = None;
                for (i, sp) in ships.iter().enumerate() {
                    if !sp.alive || sp.extracted {
                        continue;
                    }
                    let gate_d2 = sp.pos.dist_sq(gate_pos);
                    if gate_d2 <= aggro_sq {
                        let d2 = self.pos.dist_sq(sp.pos);
                        if best_intruder.is_none_or(|(_, bd)| d2 < bd) {
                            best_intruder = Some((i as ShipId, d2));
                        }
                    }
                }

                // Switch to closer intruder if current target wandered outside aggro zone or is gone.
                self.target_ship = match (current_valid, best_intruder) {
                    (Some(cur), Some((intr, intr_d2))) => {
                        let cur_pos = ships[cur as usize].pos;
                        let cur_d2 = self.pos.dist_sq(cur_pos);
                        if cur_pos.dist_sq(gate_pos) > aggro_sq || intr_d2 + 120.0 * 120.0 < cur_d2 {
                            Some(intr)
                        } else {
                            Some(cur)
                        }
                    }
                    (Some(cur), None) => Some(cur),
                    (None, Some((intr, _))) => Some(intr),
                    (None, None) => None,
                };

                *patrol_angle = (*patrol_angle + GUARDIAN_PATROL_ANGULAR_RATE * dt).rem_euclid(TAU);

                if let Some(tid) = self.target_ship {
                    let target = &ships[tid as usize];
                    let to_target = target.pos - self.pos;
                    let dist = to_target.len().max(1.0);
                    let dir = to_target * (1.0 / dist);
                    // Orbit-strafe around the intruder at optimal standoff (inside both weapon ranges)
                    // with opposite flank signs for slot 0 vs slot 1 so the two guardians pincer targets.
                    let flank_sign = if *slot % 2 == 0 { 1.0 } else { -1.0 };
                    let tangent = Vec2::new(-dir.y * flank_sign, dir.x * flank_sign);
                    let radial_err = dist - GUARDIAN_ENGAGE_STANDOFF;
                    let radial_speed = (radial_err * 0.75).clamp(-spec.max_speed * 0.75, spec.max_speed);
                    let strafe_speed = if dist < GUARDIAN_ENGAGE_STANDOFF * 1.4 {
                        spec.max_speed * 0.58
                    } else {
                        spec.max_speed * 0.20
                    };
                    let mut v = dir * radial_speed + tangent * strafe_speed;
                    // Pull back gently if drifting past leash radius from gate.
                    let from_gate = self.pos - gate_pos;
                    let gate_dist = from_gate.len();
                    if gate_dist > *leash_radius * 0.92 {
                        let inward = from_gate * (-1.0 / gate_dist.max(1.0));
                        v += inward * spec.max_speed * 0.65;
                    }
                    v.clamped_len(spec.max_speed)
                } else {
                    // Smooth circular patrol around the assigned warp gate.
                    let radial = Vec2::from_angle(*patrol_angle);
                    let tangent = Vec2::new(-radial.y, radial.x);
                    let anchor = gate_pos + radial * *patrol_radius;
                    let patrol_vel = tangent * (*patrol_radius * GUARDIAN_PATROL_ANGULAR_RATE);
                    let correction = (anchor - self.pos) * 0.65;
                    (patrol_vel + correction).clamped_len(spec.max_speed)
                }
            }
        };

        // Apply dynamic mini-blackhole gravity & collision damage so player/AI abilities affect guardians.
        let mut bh_gravity = Vec2::ZERO;
        let mut bh_damage = 0.0;
        for bh in blackholes {
            let d = bh.pos - self.pos;
            let r2 = d.len_sq();
            if r2 < GRAVITY_RANGE_SQ {
                let fade = ((GRAVITY_RANGE_SQ - r2)
                    / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ))
                    .min(1.0);
                let safe_r2 = r2.max(bh.radius * bh.radius);
                let range = safe_r2.sqrt();
                bh_gravity += d * ((bh.mu * fade) / (safe_r2 * range));
            }
        }

        // Steering acceleration toward desired velocity.
        let steer = (desired_vel - self.vel) * 1.65;
        let accel = steer.clamped_len(spec.accel);
        self.engine_power = (accel.len() / spec.accel).clamp(0.0, 1.0);
        self.vel += (accel + bh_gravity) * dt;
        // Clamp runaway velocity unless slingshotted by blackhole, with mild damping.
        let max_v = spec.max_speed * 1.45;
        if self.vel.len_sq() > max_v * max_v {
            self.vel = self.vel * (1.0 - 0.85 * dt);
        }
        self.pos += self.vel * dt;

        // Mini-blackhole bounce + impact damage (matching ship collision mechanics).
        for bh in blackholes {
            let d = self.pos - bh.pos;
            let safe = bh.radius + SHIP_RADIUS;
            let r2 = d.len_sq();
            if r2 < safe * safe {
                let dist = r2.sqrt().max(1e-3);
                let n = d * (1.0 / dist);
                self.pos = bh.pos + n * safe;
                let impact_speed = (-self.vel.dot(n)).max(0.0);
                self.vel += n * (impact_speed * 1.7 + 42.0);
                bh_damage += 3.0 + 0.04 * impact_speed;
            }
        }

        // Face target when fighting, otherwise face velocity vector.
        if let Some(tid) = self.target_ship {
            if let Some(sp) = ships.get(tid as usize) {
                let aim = sp.pos - self.pos;
                if aim.len_sq() > 1.0 {
                    self.heading = aim.angle();
                }
            }
        } else if self.vel.len_sq() > 4.0 {
            self.heading = self.vel.angle();
        }

        bh_damage
    }
}

/// Advance the endgame pack's shared patrol anchor along a speed-normalized 2:3 Lissajous
/// sweep inside the closed Death Walls, covering all four corners, edges, and center.
fn endgame_patrol_step(
    walls: &DeathWalls,
    patrol_angle: &mut f64,
    max_speed: f64,
    dt: f64,
) -> (Vec2, Vec2) {
    let center = Vec2::new(
        (walls.min_x + walls.max_x) * 0.5,
        (walls.min_y + walls.max_y) * 0.5,
    );
    let half_x = ((walls.max_x - walls.min_x) * 0.5).max(120.0);
    let half_y = ((walls.max_y - walls.min_y) * 0.5).max(120.0);
    let min_half = half_x.min(half_y);
    let margin = (min_half * 0.20).clamp(150.0, 380.0);
    let extent_x = (half_x - margin).max(120.0);
    let extent_y = (half_y - margin).max(120.0);

    let omega = (max_speed * 0.80) / (extent_x.max(extent_y).max(200.0) * 1.55);
    *patrol_angle = (*patrol_angle + omega * dt).rem_euclid(2.0 * TAU);

    let theta = *patrol_angle;
    let y_arg = 1.5 * theta + FRAC_PI_4;
    let u = cos(theta);
    let v = sin(y_arg);
    let du = -sin(theta) * omega;
    let dv = 1.5 * cos(y_arg) * omega;

    (
        Vec2::new(center.x + extent_x * u, center.y + extent_y * v),
        Vec2::new(extent_x * du, extent_y * dv),
    )
}

fn wall_containment_push(pos: Vec2, walls: &DeathWalls, max_speed: f64) -> Vec2 {
    let push_axis = |p: f64, lo: f64, hi: f64| -> f64 {
        let pad = 90.0;
        if p < lo + pad {
            (((lo + pad) - p) / pad).clamp(0.0, 1.4)
        } else if p > hi - pad {
            -(((p - (hi - pad)) / pad).clamp(0.0, 1.4))
        } else {
            0.0
        }
    };
    Vec2::new(
        push_axis(pos.x, walls.min_x, walls.max_x),
        push_axis(pos.y, walls.min_y, walls.max_y),
    ) * max_speed
}

fn star_avoidance_push(pos: Vec2, galaxy: &Galaxy, max_speed: f64) -> Vec2 {
    let mut push = Vec2::ZERO;
    galaxy
        .star_grid
        .for_each_in_range(&galaxy.stars, pos, 260.0, |star| {
            let clear = star.radius + 85.0;
            let away = pos - star.pos;
            let d2 = away.len_sq();
            if d2 < clear * clear {
                let d = d2.sqrt();
                let n = if d > 1e-3 {
                    away * (1.0 / d)
                } else {
                    Vec2::new(1.0, 0.0)
                };
                let strength = ((clear - d) / clear).clamp(0.0, 1.0);
                let tangent = Vec2::new(-n.y, n.x);
                push += (n * 1.15 + tangent * 0.45) * (max_speed * strength);
            }
        });
    push
}
