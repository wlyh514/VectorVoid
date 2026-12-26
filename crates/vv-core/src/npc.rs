use crate::combat::{MiniBlackhole, ProjectileKind};
use crate::math::{Vec2, TAU};
use crate::physics::{FULL_GRAVITY_RANGE_SQ, GRAVITY_RANGE_SQ, SHIP_RADIUS};
use crate::ship::{ShipId, ShipPhysics};
use crate::world::{Galaxy, WarpGate};
use serde::{Deserialize, Serialize};

pub type NonCivId = u32;

/// Sentinel `CombatTracer::attacker` value for shots fired by non-civilization entities.
pub const NON_CIV_ATTACKER_SENTINEL: ShipId = ShipId::MAX;

pub const GATE_GUARDIANS_PER_GATE: usize = 2;
pub const GUARDIAN_PATROL_RADIUS: f64 = 270.0;
pub const GUARDIAN_AGGRO_RADIUS: f64 = 860.0;
pub const GUARDIAN_LEASH_RADIUS: f64 = 1280.0;
pub const GUARDIAN_ENGAGE_STANDOFF: f64 = 320.0;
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

    /// Retaliate against a ship that fires at this entity within its leash boundary.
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
        let desired_vel = match &mut self.behavior {
            NonCivBehavior::GateGuardian {
                gate_id,
                slot,
                patrol_radius,
                aggro_radius,
                leash_radius,
                patrol_angle,
            } => {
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
