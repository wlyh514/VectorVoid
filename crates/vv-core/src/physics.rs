use crate::math::{impact_fraction, Vec2, TAU};
use crate::ship::{NavMode, OrbitFollowLock, RouteStop, ShipId, ShipNav, ShipPhysics};
use crate::world::{Galaxy, Planet, Star, PULSAR_BONUS_CAP, PULSAR_RESEARCH_FLUX};
use serde::{Deserialize, Serialize};

pub const SIM_DT: f64 = 1.0 / 60.0;
pub const SHIP_RADIUS: f64 = 8.0;

pub const GRAVITY_RANGE: f64 = 1650.0;
pub const GRAVITY_RANGE_SQ: f64 = GRAVITY_RANGE * GRAVITY_RANGE;
pub const FULL_GRAVITY_RANGE_SQ: f64 = 1250.0 * 1250.0;

pub const DRIVE_SCALE_FOURTH: f64 = 74.0 * 74.0 * 74.0 * 74.0;
pub const ENGINE_ACCELERATION: f64 = 46.0;
/// Fuel units per second at 100% engine power (base tank = 120 units -> ~25s full burn, matching gravity).
pub const FULL_POWER_FUEL_RATE: f64 = 4.6;
pub const FULL_TANK_DELTA_V_PER_FUEL: f64 = ENGINE_ACCELERATION / FULL_POWER_FUEL_RATE;
/// Star refueling flux in fuel units * km^2 / s (at r=200 km -> ~2.6 fuel/s).
pub const STAR_FUEL_FLUX: f64 = 104_000.0;

const APPROACH_RATE: f64 = 0.36;
const APPROACH_SPEED: f64 = 64.0;
const APPROACH_DISTANCE: f64 = 460.0;
const CRUISE_DISTANCE: f64 = 1350.0;
const RESPONSE: f64 = 0.85;
const WAYPOINT_ARRIVE_RADIUS: f64 = 58.0;

const STAR_ORBIT_POS_TOL: f64 = 14.0;
const STAR_ORBIT_RADIAL_TOL: f64 = 7.0;
const STAR_ORBIT_TANGENT_TOL: f64 = 9.0;

const PLANET_ORBIT_POS_TOL: f64 = 18.0;
const PLANET_ORBIT_VEL_TOL: f64 = 14.0;

const FOLLOW_POS_TOL: f64 = 42.0;
const FOLLOW_VEL_TOL: f64 = 18.0;
const FOLLOW_BASE_FUEL_RATE: f64 = 0.14;

#[derive(Debug, Clone, Copy, Default)]
struct Avoidance {
    dir: Vec2,
    burn: f64,
}

impl Avoidance {
    #[inline]
    fn reserve(&mut self, burn: f64, dir: Vec2) {
        if burn > self.burn {
            self.burn = burn;
            self.dir = dir;
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct StepOutcome {
    pub fuel_spent: f64,
    pub fuel_refilled: f64,
    pub refueling_star: Option<u16>,
    pub pulsar_bonus: f64,
    pub star_impact: bool,
    pub planet_impact_damage: f64,
    pub advance_stop: bool,
}

#[inline]
fn prograde_penalty(thrust: Vec2, vel: Vec2, speed_sq: f64) -> f64 {
    let forward = thrust.dot(vel);
    if forward > 0.0 {
        forward * speed_sq / (DRIVE_SCALE_FOURTH + speed_sq * speed_sq)
    } else {
        0.0
    }
}

#[inline]
fn compensate_prograde_penalty(thrust: Vec2, vel: Vec2, speed_sq: f64) -> Vec2 {
    let forward = thrust.dot(vel);
    if forward <= 0.0 {
        return thrust;
    }
    let extra = forward * speed_sq / DRIVE_SCALE_FOURTH;
    let compensated = thrust + vel * extra;
    compensated.clamped_len(1.0)
}

#[derive(Debug, Clone, Copy)]
struct BurnSample {
    effective_dir: Vec2,
    penalty_factor: f64,
    throttle: f64,
    power: f64,
    fuel_spent: f64,
}

#[inline]
fn compute_burn(
    thrust: Vec2,
    vel: Vec2,
    speed_sq: f64,
    fuel: f64,
    fuel_eff_mult: f64,
    dt: f64,
) -> BurnSample {
    let penalty = prograde_penalty(thrust, vel, speed_sq);
    let eff = thrust - vel * penalty;
    let raw_power = eff.len();
    let cost = raw_power * FULL_POWER_FUEL_RATE * fuel_eff_mult * dt;
    let spent = fuel.min(cost);
    let throttle = if cost > 1e-12 && spent < cost {
        spent / cost
    } else if fuel <= 0.0 {
        0.0
    } else {
        1.0
    };
    BurnSample {
        effective_dir: eff,
        penalty_factor: penalty,
        throttle,
        power: raw_power * throttle,
        fuel_spent: spent,
    }
}

fn consider_star_avoidance(
    pos: Vec2,
    vel: Vec2,
    star_pos: Vec2,
    star_radius: f64,
    clearance_margin: f64,
    range: f64,
    gravity_mag: f64,
    avoidance: &mut Avoidance,
) {
    let n = (pos - star_pos) * (1.0 / range.max(1.0));
    let radial = vel.dot(n);
    let tangent = vel.y * n.x - vel.x * n.y;
    let limit = (star_radius + clearance_margin - range) * 0.42;
    let outward = tangent * tangent / range.max(1.0) - gravity_mag;
    let burn = RESPONSE * (limit - radial) - 0.42 * radial - outward;
    avoidance.reserve(burn, n);
}

fn consider_planet_avoidance(
    pos: Vec2,
    vel: Vec2,
    planet_pos: Vec2,
    planet_vel: Vec2,
    planet_radius: f64,
    avoidance: &mut Avoidance,
) {
    let d = planet_pos - pos;
    let rel_v = vel - planet_vel;
    let closing = d.dot(rel_v);
    if closing <= 0.0 {
        return;
    }
    let speed_sq = rel_v.len_sq();
    if speed_sq < 1e-6 {
        return;
    }
    let time = closing / speed_sq;
    if time > 4.0 {
        return;
    }
    let inv_speed = 1.0 / speed_sq.sqrt();
    let n = Vec2::new(-rel_v.y * inv_speed, rel_v.x * inv_speed);
    let miss = d.dot(n);
    let clearance = planet_radius * 2.2 + 24.0;
    let burn = 2.0 * (clearance - miss.abs()) / (time * time + 0.8);
    let side = if miss > 0.0 { -1.0 } else { 1.0 };
    avoidance.reserve(burn, n * side);
}

#[inline]
fn apply_avoidance(mut thrust: Vec2, avoidance: Avoidance) -> Vec2 {
    if avoidance.burn > 0.0 {
        let escape = (avoidance.burn / ENGINE_ACCELERATION).min(1.0);
        if thrust.dot(avoidance.dir) < escape {
            let across = thrust.y * avoidance.dir.x - thrust.x * avoidance.dir.y;
            let budget = (1.0 - escape * escape).max(0.0).sqrt();
            let remaining = across.clamp(-budget, budget);
            thrust = Vec2::new(
                escape * avoidance.dir.x - remaining * avoidance.dir.y,
                escape * avoidance.dir.y + remaining * avoidance.dir.x,
            );
        }
    }
    thrust
}

fn guide_orbit_frame(
    rel_pos: Vec2,
    rel_vel: Vec2,
    target_mu: f64,
    radius: f64,
    direction: i8,
    gravity: Vec2,
    cruise_speed: f64,
    fuel_delta_v: f64,
    was_captured: bool,
) -> (Vec2, bool) {
    let range = rel_pos.len().max(1.0);
    let inv_range = 1.0 / range;
    let u = rel_pos * inv_range;
    let radial = rel_vel.dot(u);
    let tangent = rel_vel.y * u.x - rel_vel.x * u.y;
    let gap = range - radius;
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };

    let mix = ((gap - APPROACH_DISTANCE) / (CRUISE_DISTANCE - APPROACH_DISTANCE)).clamp(0.0, 1.0);
    let mut cruise_weight = 0.0;
    let mut radial_burn = -gravity.x * u.x - gravity.y * u.y;
    let mut tangent_burn = gravity.x * u.y - gravity.y * u.x;

    let eff_cruise = cruise_speed.max(APPROACH_SPEED + 6.0);
    if mix > 0.0 {
        let side = (dir_f * radius * inv_range).clamp(-0.98, 0.98);
        let forward = (1.0 - side * side).max(0.0).sqrt();
        let along = tangent * side - radial * forward;
        let across = radial * side + tangent * forward;
        let affordable = (fuel_delta_v + along - across.abs() - (target_mu / radius.max(10.0)).sqrt()) * 0.5;
        let reserve = ((affordable - APPROACH_SPEED) / (eff_cruise - APPROACH_SPEED)).clamp(0.0, 1.0);
        cruise_weight = mix * mix * (3.0 - 2.0 * mix) * reserve;
        radial_burn += cruise_weight * RESPONSE * (-eff_cruise * forward - radial);
        tangent_burn += cruise_weight * RESPONSE * (eff_cruise * side - tangent);
    }

    let captured = if cruise_weight < 1.0 {
        let circular = dir_f * (target_mu * inv_range).sqrt();
        let approach = -gap * APPROACH_RATE;
        let blend = 1.0 / (1.0 + (approach / APPROACH_SPEED).powi(2)).sqrt();
        let spiral_weight = 1.0 - cruise_weight;
        let tangent_error = circular - tangent;
        radial_burn += spiral_weight
            * (RESPONSE * (approach * blend - radial)
                - APPROACH_RATE * radial * blend.powi(3)
                - tangent * tangent * inv_range);
        tangent_burn += spiral_weight
            * (RESPONSE * tangent_error + (tangent - circular * 0.5) * radial * inv_range);

        let tol = if was_captured { 2.0 } else { 1.0 };
        gap.abs() < 10.0 * tol && radial.abs() < 4.5 * tol && tangent_error.abs() < 6.5 * tol
    } else {
        false
    };

    let mag = radial_burn.hypot(tangent_burn).max(ENGINE_ACCELERATION);
    let thrust = Vec2::new(
        (radial_burn * u.x - tangent_burn * u.y) / mag,
        (radial_burn * u.y + tangent_burn * u.x) / mag,
    );
    (thrust, captured)
}

fn guide_point_rendezvous(
    pos: Vec2,
    vel: Vec2,
    target_pos: Vec2,
    target_vel: Vec2,
    stand_off: f64,
    gravity: Vec2,
    cruise_speed: f64,
    stop_on_arrival: bool,
) -> (Vec2, bool) {
    let to_target = target_pos - pos;
    let dist = to_target.len();
    let effective_dist = (dist - stand_off).max(0.0);
    let arrived = effective_dist < WAYPOINT_ARRIVE_RADIUS;

    let desired_rel_vel = if effective_dist < 1e-3 {
        Vec2::ZERO
    } else {
        let dir = to_target * (1.0 / dist);
        let speed = if stop_on_arrival {
            // Smooth braking curve sqrt(2 * a * d) capped by cruise_speed.
            let brake_speed = (2.0 * ENGINE_ACCELERATION * 0.55 * effective_dist).sqrt();
            brake_speed.min(cruise_speed)
        } else {
            // Intermediate waypoint: fly through smoothly.
            cruise_speed
        };
        dir * speed
    };

    let desired_vel = target_vel + desired_rel_vel;
    let accel_cmd = (desired_vel - vel) * 1.35 - gravity;
    let mag = accel_cmd.len();
    let thrust = if mag > 1e-6 {
        let scale = (mag / ENGINE_ACCELERATION).min(1.0);
        accel_cmd * (scale / mag)
    } else {
        Vec2::ZERO
    };
    (thrust, arrived)
}

#[derive(Debug, Clone, Copy)]
struct EnvSample {
    gravity: Vec2,
    refill_rate: f64,
    refueling_star: Option<u16>,
    pulsar_bonus: f64,
}

fn sample_environment(
    pos: Vec2,
    galaxy: &Galaxy,
    time: f64,
    solar_refuel_mult: f64,
) -> EnvSample {
    let mut gravity = Vec2::ZERO;
    let mut refill_rate = 0.0;
    let mut refueling_star: Option<u16> = None;
    let mut best_refuel_flux = 0.0;
    let mut pulsar_bonus = 0.0;

    for star in &galaxy.stars {
        let d = star.pos - pos;
        let r2 = d.len_sq();
        if r2 < GRAVITY_RANGE_SQ {
            let fade =
                ((GRAVITY_RANGE_SQ - r2) / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ)).min(1.0);
            let safe_r2 = r2.max(star.radius * star.radius);
            let range = safe_r2.sqrt();
            let force = (star.mu * fade) / (safe_r2 * range);
            gravity += d * force;

            if star.is_pulsar {
                let bonus = (PULSAR_RESEARCH_FLUX * fade / safe_r2).min(PULSAR_BONUS_CAP);
                if bonus > pulsar_bonus {
                    pulsar_bonus = bonus;
                }
            } else {
                let flux = STAR_FUEL_FLUX * solar_refuel_mult * fade / safe_r2;
                refill_rate += flux;
                if flux > best_refuel_flux && flux > 0.08 {
                    best_refuel_flux = flux;
                    refueling_star = Some(star.id);
                }
            }
        }

        if d.x.abs() < GRAVITY_RANGE + 1300.0 && d.y.abs() < GRAVITY_RANGE + 1300.0 {
            for planet in galaxy.star_planets(star.id) {
                let p_pos = planet.position_at(star.pos, time);
                let pd = p_pos - pos;
                let pr2 = pd.len_sq();
                if pr2 < GRAVITY_RANGE_SQ {
                    let fade = ((GRAVITY_RANGE_SQ - pr2)
                        / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ))
                        .min(1.0);
                    let safe_r2 = pr2.max(planet.radius * planet.radius);
                    let range = safe_r2.sqrt();
                    let force = (planet.mu * fade) / (safe_r2 * range);
                    gravity += pd * force;
                }
            }
        }
    }

    EnvSample {
        gravity,
        refill_rate,
        refueling_star,
        pulsar_bonus,
    }
}

/// Pre-compute a locked circular orbit around a star.
pub fn build_star_orbit_lock(
    ship_pos: Vec2,
    star: &Star,
    radius: f64,
    direction: i8,
) -> OrbitFollowLock {
    let r = radius.max(star.radius + 55.0);
    let angle = (ship_pos - star.pos).angle().rem_euclid(TAU);
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };
    let orbital_speed = (star.mu / r).sqrt();
    OrbitFollowLock::OrbitStar {
        star_id: star.id,
        radius: r,
        direction: if direction < 0 { -1 } else { 1 },
        angle,
        angular_rate: dir_f * orbital_speed / r,
        fuel_per_sec: 0.0,
    }
}

/// Pre-compute a locked circular orbit around a moving planet, including deterministic
/// tidal station-keeping fuel consumption.
pub fn build_planet_orbit_lock(
    ship_pos: Vec2,
    planet: &Planet,
    star: &Star,
    time: f64,
    radius: f64,
    direction: i8,
) -> OrbitFollowLock {
    let target_r = radius.clamp(planet.radius + 26.0, planet.extract_distance() - 12.0);
    let p_pos = planet.position_at(star.pos, time);
    let angle = (ship_pos - p_pos).angle().rem_euclid(TAU);
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };
    let rel_speed = (planet.mu / target_r).sqrt();
    // RMS tidal perturbation acceleration from the host star across the orbit circle: sqrt(2.5) * mu * r / R^3.
    let r_orbit = planet.orbit_range.max(120.0);
    let tidal_accel = 1.58113883 * (star.mu / (r_orbit * r_orbit * r_orbit)) * target_r;
    let fuel_per_sec =
        ((tidal_accel / ENGINE_ACCELERATION) * FULL_POWER_FUEL_RATE * 0.22).clamp(0.02, 0.28);
    OrbitFollowLock::OrbitPlanet {
        planet_id: planet.id,
        radius: target_r,
        direction: if direction < 0 { -1 } else { 1 },
        angle,
        angular_rate: dir_f * rel_speed / target_r,
        fuel_per_sec,
    }
}

/// Pre-compute a locked formation-following state relative to a live target ship.
pub fn build_follow_ship_lock(
    ship_pos: Vec2,
    target_id: ShipId,
    target_pos: Vec2,
    stand_off: f64,
) -> OrbitFollowLock {
    let bearing = (ship_pos - target_pos).angle().rem_euclid(TAU);
    OrbitFollowLock::FollowShip {
        target_id,
        stand_off: stand_off.max(80.0),
        bearing,
        fuel_per_sec: FOLLOW_BASE_FUEL_RATE,
    }
}

fn guide_planet_orbit_insertion(
    pos: Vec2,
    vel: Vec2,
    planet: &Planet,
    star: &Star,
    time: f64,
    target_r: f64,
    direction: i8,
    gravity: Vec2,
    cruise_speed: f64,
) -> Vec2 {
    let p_pos = planet.position_at(star.pos, time);
    let p_vel = planet.velocity_at(time);
    let rel_pos = pos - p_pos;
    let dist = rel_pos.len();
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };

    if dist > target_r + 140.0 {
        // Phase 1: Lead-intercept moving planet and aim at tangent point on target orbit ring.
        let max_lead = (1.15 / planet.orbit_rate.abs().max(0.05)).min(6.0);
        let lead_t = ((dist - target_r) / cruise_speed.max(40.0)).clamp(0.0, max_lead) * 0.6;
        let lead_pos = planet.position_at(star.pos, time + lead_t);
        let lead_vel = planet.velocity_at(time + lead_t);
        let to_lead = lead_pos - pos;
        let to_lead_dist = to_lead.len().max(1.0);
        let perp = Vec2::new(-to_lead.y, to_lead.x) * (dir_f / to_lead_dist);
        let aim_pos = lead_pos - perp * target_r;

        let to_aim = aim_pos - pos;
        let d_aim = to_aim.len().max(1.0);
        let brake_speed = (2.0 * ENGINE_ACCELERATION * 0.50 * d_aim).sqrt();
        let speed = brake_speed.min(cruise_speed);
        let desired_vel = lead_vel + to_aim * (speed / d_aim);
        let accel_cmd = (desired_vel - vel) * 1.45 - gravity;
        let mag = accel_cmd.len();
        if mag > 1e-6 {
            let scale = (mag / ENGINE_ACCELERATION).min(1.0);
            accel_cmd * (scale / mag)
        } else {
            Vec2::ZERO
        }
    } else {
        // Phase 2: Close orbital insertion with exact tidal feedforward + PD velocity matching.
        let u = if dist > 1e-3 {
            rel_pos * (1.0 / dist)
        } else {
            Vec2::new(1.0, 0.0)
        };
        let t_vec = Vec2::new(-u.y, u.x) * dir_f;
        let rel_orbit_speed = (planet.mu / target_r).sqrt();
        let radial_cmd = ((target_r - dist) * 1.25).clamp(-42.0, 42.0);
        let desired_vel = p_vel + t_vec * rel_orbit_speed + u * radial_cmd;
        let p_accel = (star.pos - p_pos) * (planet.orbit_rate * planet.orbit_rate);
        let feedforward = p_accel + u * (-rel_orbit_speed * rel_orbit_speed / target_r);
        let accel_cmd = feedforward + (desired_vel - vel) * 2.4 - gravity;
        let mag = accel_cmd.len();
        if mag > 1e-6 {
            let scale = (mag / ENGINE_ACCELERATION).min(1.0);
            accel_cmd * (scale / mag)
        } else {
            Vec2::ZERO
        }
    }
}

fn check_star_orbit_capture(
    pos: Vec2,
    vel: Vec2,
    star: &Star,
    radius: f64,
    direction: i8,
) -> bool {
    let target_r = radius.max(star.radius + 55.0);
    let rel = pos - star.pos;
    let range = rel.len();
    if (range - target_r).abs() > STAR_ORBIT_POS_TOL {
        return false;
    }
    let u = rel * (1.0 / range.max(1.0));
    let radial = vel.dot(u);
    let tangent = vel.y * u.x - vel.x * u.y;
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };
    let circular = dir_f * (star.mu / target_r).sqrt();
    radial.abs() <= STAR_ORBIT_RADIAL_TOL && (tangent - circular).abs() <= STAR_ORBIT_TANGENT_TOL
}

fn check_planet_orbit_capture(
    pos: Vec2,
    vel: Vec2,
    planet: &Planet,
    star: &Star,
    time: f64,
    radius: f64,
    direction: i8,
) -> bool {
    let target_r = radius.clamp(planet.radius + 26.0, planet.extract_distance() - 12.0);
    let p_pos = planet.position_at(star.pos, time);
    let p_vel = planet.velocity_at(time);
    let rel = pos - p_pos;
    let range = rel.len();
    if (range - target_r).abs() > PLANET_ORBIT_POS_TOL {
        return false;
    }
    let u = rel * (1.0 / range.max(1.0));
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };
    let t_vec = Vec2::new(-u.y, u.x) * dir_f;
    let rel_speed = (planet.mu / target_r).sqrt();
    let desired_rel_vel = t_vec * rel_speed;
    ((vel - p_vel) - desired_rel_vel).len() <= PLANET_ORBIT_VEL_TOL
}

fn step_locked_state(
    ship: &mut ShipPhysics,
    nav: &mut ShipNav,
    fuel: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    targets: Option<&DynamicTargets<'_>>,
) -> Option<StepOutcome> {
    if !matches!(nav.mode, NavMode::Orbiting | NavMode::Following) {
        return None;
    }
    if !nav.lock_matches_route() {
        if nav.route.is_empty() {
            nav.enter_manual();
        } else {
            nav.enter_autopilot();
        }
        return None;
    }

    let lock = nav.lock?;
    match lock {
        OrbitFollowLock::OrbitStar {
            star_id,
            radius,
            direction,
            angle,
            angular_rate,
            fuel_per_sec,
        } => {
            let Some(star) = galaxy.stars.get(star_id as usize) else {
                nav.enter_autopilot();
                return None;
            };
            let needed = fuel_per_sec * fuel_eff_mult * dt;
            if needed > 0.0 && fuel < needed * 0.5 {
                nav.enter_autopilot();
                return None;
            }
            let next_angle = (angle + angular_rate * dt).rem_euclid(TAU);
            let u = Vec2::from_angle(next_angle);
            let dir_f = if direction < 0 { -1.0 } else { 1.0 };
            let orbital_speed = (star.mu / radius).sqrt();
            ship.pos = star.pos + u * radius;
            ship.vel = Vec2::new(-u.y, u.x) * (dir_f * orbital_speed);
            ship.heading = ship.vel.angle();

            let env = sample_environment(ship.pos, galaxy, time, solar_refuel_mult);
            ship.gravity = env.gravity;
            ship.thrust = Vec2::ZERO;
            ship.drive_penalty = Vec2::ZERO;
            ship.net_accel = u * (-star.mu / (radius * radius));
            ship.engine_power = 0.0;

            nav.lock = Some(OrbitFollowLock::OrbitStar {
                star_id,
                radius,
                direction,
                angle: next_angle,
                angular_rate,
                fuel_per_sec,
            });
            nav.orbit_captured = true;

            Some(StepOutcome {
                fuel_spent: needed,
                fuel_refilled: env.refill_rate * dt,
                refueling_star: env.refueling_star,
                pulsar_bonus: env.pulsar_bonus,
                star_impact: false,
                planet_impact_damage: 0.0,
                advance_stop: false,
            })
        }
        OrbitFollowLock::OrbitPlanet {
            planet_id,
            radius,
            direction,
            angle,
            angular_rate,
            fuel_per_sec,
        } => {
            let Some(planet) = galaxy.planets.get(planet_id as usize) else {
                nav.enter_autopilot();
                return None;
            };
            let needed = fuel_per_sec * fuel_eff_mult * dt;
            if needed > 0.0 && fuel < needed * 0.5 {
                nav.enter_autopilot();
                return None;
            }
            let star = &galaxy.stars[planet.star_id as usize];
            let next_angle = (angle + angular_rate * dt).rem_euclid(TAU);
            let p_pos = planet.position_at(star.pos, time);
            let p_vel = planet.velocity_at(time);
            let u = Vec2::from_angle(next_angle);
            let dir_f = if direction < 0 { -1.0 } else { 1.0 };
            let rel_speed = (planet.mu / radius).sqrt();

            ship.pos = p_pos + u * radius;
            ship.vel = p_vel + Vec2::new(-u.y, u.x) * (dir_f * rel_speed);
            ship.heading = ship.vel.angle();

            let env = sample_environment(ship.pos, galaxy, time, solar_refuel_mult);
            let p_accel = (star.pos - p_pos) * (planet.orbit_rate * planet.orbit_rate);
            let rel_centripetal = u * (-rel_speed * rel_speed / radius);
            let net_accel = p_accel + rel_centripetal;
            let power = (fuel_per_sec * fuel_eff_mult / FULL_POWER_FUEL_RATE).clamp(0.0, 1.0);
            let station_dir = (net_accel - env.gravity).normalized_or_zero();

            ship.gravity = env.gravity;
            ship.thrust = station_dir * power;
            ship.drive_penalty = Vec2::ZERO;
            ship.net_accel = net_accel;
            ship.engine_power = power;

            nav.lock = Some(OrbitFollowLock::OrbitPlanet {
                planet_id,
                radius,
                direction,
                angle: next_angle,
                angular_rate,
                fuel_per_sec,
            });
            nav.orbit_captured = true;

            Some(StepOutcome {
                fuel_spent: needed,
                fuel_refilled: env.refill_rate * dt,
                refueling_star: env.refueling_star,
                pulsar_bonus: env.pulsar_bonus,
                star_impact: false,
                planet_impact_damage: 0.0,
                advance_stop: false,
            })
        }
        OrbitFollowLock::FollowShip {
            target_id,
            stand_off,
            bearing,
            fuel_per_sec,
        } => {
            let Some(dyn_targets) = targets else {
                nav.enter_autopilot();
                return None;
            };
            let idx = target_id as usize;
            let Some(target_ship) = dyn_targets.ships.get(idx) else {
                nav.enter_autopilot();
                return None;
            };
            if !target_ship.alive || target_ship.extracted {
                nav.enter_autopilot();
                return None;
            }
            let Some(last_pos) = dyn_targets.last_seen_ships.get(idx).and_then(|o| *o) else {
                nav.enter_autopilot();
                return None;
            };
            let max_live_drift = target_ship.vel.len() * dt + 8.0;
            if last_pos.dist_sq(target_ship.pos) > max_live_drift * max_live_drift {
                // Target slipped out of live sensor coverage; resume autopilot pursuit.
                nav.enter_autopilot();
                return None;
            }

            let offset = Vec2::from_angle(bearing) * stand_off;
            let next_pos = target_ship.pos + offset;
            // Ensure formation position does not drag us into a star.
            let near_star_hazard = galaxy.stars.iter().any(|s| {
                let safe = s.radius + SHIP_RADIUS + 26.0;
                s.pos.dist_sq(next_pos) < safe * safe
            });
            if near_star_hazard {
                nav.enter_autopilot();
                return None;
            }

            let env = sample_environment(next_pos, galaxy, time, solar_refuel_mult);
            let req_accel = target_ship.net_accel - env.gravity;
            let req_mag = req_accel.len();
            if req_mag > ENGINE_ACCELERATION * 1.15 {
                nav.enter_autopilot();
                return None;
            }

            let rate = fuel_per_sec
                + (req_mag / ENGINE_ACCELERATION).min(1.0) * FULL_POWER_FUEL_RATE * 0.65;
            let needed = rate * fuel_eff_mult * dt;
            if needed > 0.0 && fuel < needed * 0.5 {
                nav.enter_autopilot();
                return None;
            }

            ship.pos = next_pos;
            ship.vel = target_ship.vel;
            ship.heading = if ship.vel.len_sq() > 1.0 {
                ship.vel.angle()
            } else {
                (-offset).angle()
            };
            let power = (rate * fuel_eff_mult / FULL_POWER_FUEL_RATE).clamp(0.0, 1.0);
            ship.gravity = env.gravity;
            ship.thrust = req_accel.normalized_or_zero() * power;
            ship.drive_penalty = Vec2::ZERO;
            ship.net_accel = target_ship.net_accel;
            ship.engine_power = power;
            nav.orbit_captured = true;

            Some(StepOutcome {
                fuel_spent: needed,
                fuel_refilled: env.refill_rate * dt,
                refueling_star: env.refueling_star,
                pulsar_bonus: env.pulsar_bonus,
                star_impact: false,
                planet_impact_damage: 0.0,
                advance_stop: false,
            })
        }
    }
}

/// Optional external positions needed when autopilot targets a dynamic entity.
pub struct DynamicTargets<'a> {
    pub ships: &'a [ShipPhysics],
    pub last_seen_ships: &'a [Option<Vec2>],
    pub debris_positions: &'a [(u32, Vec2, Vec2)],
}

/// Advance one ship's physics by `dt` seconds.
pub fn step_ship_physics(
    ship: &mut ShipPhysics,
    nav: &mut ShipNav,
    fuel: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    targets: Option<&DynamicTargets<'_>>,
) -> StepOutcome {
    // Fast path: ship is in a pre-computed locked Orbiting or Following state.
    if let Some(outcome) = step_locked_state(
        ship,
        nav,
        fuel,
        fuel_eff_mult,
        solar_refuel_mult,
        galaxy,
        time,
        dt,
        targets,
    ) {
        return outcome;
    }

    let mut gravity = Vec2::ZERO;
    let mut refill_rate = 0.0;
    let mut refueling_star: Option<u16> = None;
    let mut best_refuel_flux = 0.0;
    let mut pulsar_bonus = 0.0;
    let mut avoidance = Avoidance::default();

    let active_stop = if nav.mode == NavMode::Autopilot {
        nav.route.first().copied()
    } else {
        None
    };

    let ignore_star_id = match active_stop {
        Some(RouteStop::OrbitStar { star_id, .. }) => Some(star_id),
        _ => None,
    };
    let ignore_planet_id = match active_stop {
        Some(RouteStop::OrbitPlanet { planet_id, .. }) => Some(planet_id),
        _ => None,
    };
    let planet_host_star_id = ignore_planet_id
        .and_then(|pid| galaxy.planets.get(pid as usize))
        .map(|p| p.star_id);

    // Check immediate lock transition before burning (e.g. ship spawned or already arrived at exact orbit).
    if let Some(stop) = active_stop {
        match stop {
            RouteStop::OrbitStar {
                star_id,
                radius,
                direction,
            } => {
                if let Some(star) = galaxy.stars.get(star_id as usize) {
                    if check_star_orbit_capture(ship.pos, ship.vel, star, radius, direction) {
                        nav.enter_lock(build_star_orbit_lock(ship.pos, star, radius, direction));
                        if let Some(outcome) = step_locked_state(
                            ship,
                            nav,
                            fuel,
                            fuel_eff_mult,
                            solar_refuel_mult,
                            galaxy,
                            time,
                            dt,
                            targets,
                        ) {
                            return outcome;
                        }
                    }
                }
            }
            RouteStop::OrbitPlanet {
                planet_id,
                radius,
                direction,
            } => {
                if fuel > 0.05 {
                    if let Some(planet) = galaxy.planets.get(planet_id as usize) {
                        let star = &galaxy.stars[planet.star_id as usize];
                        if check_planet_orbit_capture(
                            ship.pos, ship.vel, planet, star, time, radius, direction,
                        ) {
                            nav.enter_lock(build_planet_orbit_lock(
                                ship.pos, planet, star, time, radius, direction,
                            ));
                            if let Some(outcome) = step_locked_state(
                                ship,
                                nav,
                                fuel,
                                fuel_eff_mult,
                                solar_refuel_mult,
                                galaxy,
                                time,
                                dt,
                                targets,
                            ) {
                                return outcome;
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }

    // Accumulate gravity, star fuel flux, pulsar research flux, and obstacle avoidance.
    for star in &galaxy.stars {
        let d = star.pos - ship.pos;
        let r2 = d.len_sq();
        if r2 < GRAVITY_RANGE_SQ {
            let fade =
                ((GRAVITY_RANGE_SQ - r2) / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ)).min(1.0);
            let safe_r2 = r2.max(star.radius * star.radius);
            let range = safe_r2.sqrt();
            let force = (star.mu * fade) / (safe_r2 * range);
            gravity += d * force;

            if star.is_pulsar {
                // Rare Pulse Star: bonus research ~ 1/r^2 capped, NO fuel!
                let bonus = (PULSAR_RESEARCH_FLUX * fade / safe_r2).min(PULSAR_BONUS_CAP);
                if bonus > pulsar_bonus {
                    pulsar_bonus = bonus;
                }
            } else {
                let flux = STAR_FUEL_FLUX * solar_refuel_mult * fade / safe_r2;
                refill_rate += flux;
                if flux > best_refuel_flux && flux > 0.08 {
                    best_refuel_flux = flux;
                    refueling_star = Some(star.id);
                }
            }

            if active_stop.is_some() && r2 < 1100.0 * 1100.0 && ignore_star_id != Some(star.id) {
                // Use a tighter safety clearance around the host star of a target planet so
                // inner-planet orbits (orbit_range ~ 215 km) aren't pushed away by star avoidance.
                let clearance_margin = if planet_host_star_id == Some(star.id) {
                    42.0
                } else {
                    185.0
                };
                consider_star_avoidance(
                    ship.pos,
                    ship.vel,
                    star.pos,
                    star.radius,
                    clearance_margin,
                    range,
                    force * range,
                    &mut avoidance,
                );
            }
        }

        // Planets of nearby stars.
        if d.x.abs() < GRAVITY_RANGE + 1300.0 && d.y.abs() < GRAVITY_RANGE + 1300.0 {
            for planet in galaxy.star_planets(star.id) {
                let p_pos = planet.position_at(star.pos, time);
                let pd = p_pos - ship.pos;
                let pr2 = pd.len_sq();
                if pr2 < GRAVITY_RANGE_SQ {
                    let fade = ((GRAVITY_RANGE_SQ - pr2)
                        / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ))
                        .min(1.0);
                    let safe_r2 = pr2.max(planet.radius * planet.radius);
                    let range = safe_r2.sqrt();
                    let force = (planet.mu * fade) / (safe_r2 * range);
                    gravity += pd * force;

                    if active_stop.is_some()
                        && pr2 < 900.0 * 900.0
                        && ignore_planet_id != Some(planet.id)
                    {
                        let p_vel = planet.velocity_at(time);
                        consider_planet_avoidance(
                            ship.pos,
                            ship.vel,
                            p_pos,
                            p_vel,
                            planet.radius,
                            &mut avoidance,
                        );
                    }
                }
            }
        }
    }

    // Autopilot guidance if active.
    let mut advance_stop = false;
    let speed_sq = ship.vel.len_sq();
    if let Some(stop) = active_stop {
        let fuel_delta_v = (fuel / fuel_eff_mult.max(0.1)) * FULL_TANK_DELTA_V_PER_FUEL;
        let is_last_stop = nav.route.len() <= 1;
        let raw_thrust = match stop {
            RouteStop::Waypoint { x, y } => {
                let (t, arrived) = guide_point_rendezvous(
                    ship.pos,
                    ship.vel,
                    Vec2::new(x, y),
                    Vec2::ZERO,
                    0.0,
                    gravity,
                    nav.cruise_speed,
                    is_last_stop,
                );
                if arrived && !is_last_stop {
                    advance_stop = true;
                }
                nav.orbit_captured = arrived && is_last_stop && ship.vel.len() < 8.0;
                t
            }
            RouteStop::OrbitStar {
                star_id,
                radius,
                direction,
            } => {
                if let Some(star) = galaxy.stars.get(star_id as usize) {
                    let (t, cap) = guide_orbit_frame(
                        ship.pos - star.pos,
                        ship.vel,
                        star.mu,
                        radius.max(star.radius + 55.0),
                        direction,
                        gravity,
                        nav.cruise_speed,
                        fuel_delta_v,
                        nav.orbit_captured,
                    );
                    nav.orbit_captured = cap;
                    t
                } else {
                    advance_stop = true;
                    Vec2::ZERO
                }
            }
            RouteStop::OrbitPlanet {
                planet_id,
                radius,
                direction,
            } => {
                if let Some(planet) = galaxy.planets.get(planet_id as usize) {
                    let star = &galaxy.stars[planet.star_id as usize];
                    let target_r =
                        radius.clamp(planet.radius + 26.0, planet.extract_distance() - 12.0);
                    nav.orbit_captured = false;
                    guide_planet_orbit_insertion(
                        ship.pos,
                        ship.vel,
                        planet,
                        star,
                        time,
                        target_r,
                        direction,
                        gravity,
                        nav.cruise_speed,
                    )
                } else {
                    advance_stop = true;
                    Vec2::ZERO
                }
            }
            RouteStop::DockGate { gate_id } => {
                if let Some(gate) = galaxy.gates.get(gate_id as usize) {
                    let (t, arrived) = guide_point_rendezvous(
                        ship.pos,
                        ship.vel,
                        gate.pos,
                        Vec2::ZERO,
                        0.0,
                        gravity,
                        nav.cruise_speed,
                        true,
                    );
                    nav.orbit_captured = arrived && ship.vel.len() < 12.0;
                    t
                } else {
                    advance_stop = true;
                    Vec2::ZERO
                }
            }
            RouteStop::FollowShip {
                target_id,
                stand_off,
            } => {
                if let Some(dyn_targets) = targets {
                    let idx = target_id as usize;
                    if let Some(target_ship) = dyn_targets.ships.get(idx) {
                        if !target_ship.alive || target_ship.extracted {
                            advance_stop = true;
                            Vec2::ZERO
                        } else if let Some(last_pos) =
                            dyn_targets.last_seen_ships.get(idx).and_then(|o| *o)
                        {
                            let is_live = last_pos.dist_sq(target_ship.pos) < 1.0;
                            let target_vel = if is_live { target_ship.vel } else { Vec2::ZERO };
                            let (t, arrived) = guide_point_rendezvous(
                                ship.pos,
                                ship.vel,
                                last_pos,
                                target_vel,
                                stand_off.max(80.0),
                                gravity,
                                nav.cruise_speed,
                                true,
                            );
                            nav.orbit_captured = arrived;
                            t
                        } else {
                            advance_stop = true;
                            Vec2::ZERO
                        }
                    } else {
                        advance_stop = true;
                        Vec2::ZERO
                    }
                } else {
                    Vec2::ZERO
                }
            }
            RouteStop::LootDebris { debris_id } => {
                if let Some(dyn_targets) = targets {
                    if let Some((_, d_pos, d_vel)) = dyn_targets
                        .debris_positions
                        .iter()
                        .find(|(id, _, _)| *id == debris_id)
                    {
                        let (t, arrived) = guide_point_rendezvous(
                            ship.pos,
                            ship.vel,
                            *d_pos,
                            *d_vel,
                            24.0,
                            gravity,
                            nav.cruise_speed,
                            true,
                        );
                        nav.orbit_captured = arrived;
                        t
                    } else {
                        advance_stop = true;
                        Vec2::ZERO
                    }
                } else {
                    Vec2::ZERO
                }
            }
        };

        let avoided = apply_avoidance(raw_thrust, avoidance);
        ship.thrust = compensate_prograde_penalty(avoided, ship.vel, speed_sq);
    }

    let burn = if fuel > 0.0 && ship.thrust.len_sq() > 1e-10 {
        Some(compute_burn(
            ship.thrust,
            ship.vel,
            speed_sq,
            fuel,
            fuel_eff_mult,
            dt,
        ))
    } else {
        None
    };

    let scale = burn.map(|b| b.throttle * ENGINE_ACCELERATION).unwrap_or(0.0);
    let eff_thrust_accel = burn.map(|b| b.effective_dir * scale).unwrap_or(Vec2::ZERO);
    let penalty_accel = burn
        .map(|b| ship.vel * (-b.penalty_factor * scale))
        .unwrap_or(Vec2::ZERO);
    let net_accel = gravity + eff_thrust_accel;

    ship.gravity = gravity;
    ship.drive_penalty = penalty_accel;
    ship.net_accel = net_accel;
    ship.engine_power = burn.map(|b| b.power).unwrap_or(0.0);

    // Swept integration & collision check against stars and planets.
    let displacement = (ship.vel + net_accel * (dt * 0.5)) * dt;
    let disp_len = displacement.len();
    let mut fraction = 1.0;
    let mut hit_star = false;
    let mut hit_planet_pos: Option<(Vec2, Vec2, f64)> = None;

    for star in &galaxy.stars {
        let hit_r = star.radius + SHIP_RADIUS;
        let reach = hit_r + disp_len;
        if (star.pos.x - ship.pos.x).abs() <= reach && (star.pos.y - ship.pos.y).abs() <= reach {
            let f = impact_fraction(ship.pos - star.pos, displacement, hit_r);
            if f <= fraction {
                fraction = f;
                hit_star = true;
                hit_planet_pos = None;
            }
        }
        // Check orbiting planets
        if (star.pos.x - ship.pos.x).abs() < 1300.0 + disp_len
            && (star.pos.y - ship.pos.y).abs() < 1300.0 + disp_len
        {
            for planet in galaxy.star_planets(star.id) {
                let p_hit_r = planet.radius + SHIP_RADIUS;
                let start_p = planet.position_at(star.pos, time);
                let reach_p = p_hit_r + disp_len + planet.orbit_speed.abs() * dt;
                if (start_p.x - ship.pos.x).abs() > reach_p
                    || (start_p.y - ship.pos.y).abs() > reach_p
                {
                    continue;
                }
                let end_p = planet.position_at(star.pos, time + dt);
                let rel_disp = displacement - (end_p - start_p);
                let f = impact_fraction(ship.pos - start_p, rel_disp, p_hit_r);
                if f <= fraction {
                    fraction = f;
                    hit_star = false;
                    hit_planet_pos = Some((start_p + (end_p - start_p) * f, planet.velocity_at(time + dt * f), p_hit_r));
                }
            }
        }
    }

    let elapsed = dt * fraction;
    ship.pos += displacement * fraction;
    ship.vel += net_accel * elapsed;

    let mut planet_impact_damage = 0.0;
    if let Some((p_pos, p_vel, p_hit_r)) = hit_planet_pos {
        // Grazing/colliding with a planet deals collision damage and bounces outward cleanly.
        let normal = (ship.pos - p_pos).normalized_or_zero();
        let rel_v = ship.vel - p_vel;
        let impact_speed = (-rel_v.dot(normal)).max(0.0);
        planet_impact_damage = 18.0 + impact_speed * 0.45;
        ship.pos = p_pos + normal * (p_hit_r + 3.0);
        ship.vel = p_vel + (rel_v + normal * (impact_speed * 1.45 + 14.0)) * 0.72;
    }

    if ship.thrust.len_sq() > 1e-6 {
        ship.heading = ship.thrust.angle();
    } else if ship.vel.len_sq() > 1.0 {
        ship.heading = ship.vel.angle();
    }

    let fuel_spent = burn.map(|b| b.fuel_spent * fraction).unwrap_or(0.0);
    let fuel_refilled = refill_rate * elapsed;
    let remaining_fuel = (fuel - fuel_spent + fuel_refilled).max(0.0);

    // Transition Autopilot into pre-computed Orbiting / Following state once position & velocity match.
    if !hit_star && hit_planet_pos.is_none() && nav.mode == NavMode::Autopilot {
        if let Some(stop) = active_stop {
            match stop {
                RouteStop::OrbitStar {
                    star_id,
                    radius,
                    direction,
                } => {
                    if let Some(star) = galaxy.stars.get(star_id as usize) {
                        if check_star_orbit_capture(ship.pos, ship.vel, star, radius, direction) {
                            nav.enter_lock(build_star_orbit_lock(
                                ship.pos, star, radius, direction,
                            ));
                        }
                    }
                }
                RouteStop::OrbitPlanet {
                    planet_id,
                    radius,
                    direction,
                } => {
                    if remaining_fuel > 0.05 {
                        if let Some(planet) = galaxy.planets.get(planet_id as usize) {
                            let star = &galaxy.stars[planet.star_id as usize];
                            if check_planet_orbit_capture(
                                ship.pos,
                                ship.vel,
                                planet,
                                star,
                                time + elapsed,
                                radius,
                                direction,
                            ) {
                                nav.enter_lock(build_planet_orbit_lock(
                                    ship.pos,
                                    planet,
                                    star,
                                    time + elapsed,
                                    radius,
                                    direction,
                                ));
                            }
                        }
                    }
                }
                RouteStop::FollowShip {
                    target_id,
                    stand_off,
                } => {
                    if remaining_fuel > 0.05 {
                        if let Some(dyn_targets) = targets {
                            let idx = target_id as usize;
                            if let Some(target_ship) = dyn_targets.ships.get(idx) {
                                if target_ship.alive && !target_ship.extracted {
                                    if let Some(last_pos) =
                                        dyn_targets.last_seen_ships.get(idx).and_then(|o| *o)
                                    {
                                        let is_live = last_pos.dist_sq(target_ship.pos) < 1.0;
                                        let eff_stand_off = stand_off.max(80.0);
                                        let dist = ship.pos.dist(target_ship.pos);
                                        let rel_v = (ship.vel - target_ship.vel).len();
                                        if is_live
                                            && (dist - eff_stand_off).abs() <= FOLLOW_POS_TOL
                                            && rel_v <= FOLLOW_VEL_TOL
                                        {
                                            nav.enter_lock(build_follow_ship_lock(
                                                ship.pos,
                                                target_id,
                                                target_ship.pos,
                                                eff_stand_off,
                                            ));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }

    StepOutcome {
        fuel_spent,
        fuel_refilled,
        refueling_star,
        pulsar_bonus,
        star_impact: hit_star,
        planet_impact_damage,
        advance_stop,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoutePreview {
    /// Flattened [x0, y0, x1, y1, ...] world positions.
    pub points: Vec<f64>,
    pub estimated_time: f64,
    pub estimated_fuel_cost: f64,
    pub fuel_after: f64,
    pub runs_out_of_fuel: bool,
    pub impact_hazard: bool,
}

/// Predicts the ship's future course and fuel cost using the exact live physics integrator.
pub fn predict_route(
    ship: &ShipPhysics,
    nav: &ShipNav,
    fuel: f64,
    fuel_cap: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    galaxy: &Galaxy,
    start_time: f64,
    targets: Option<&DynamicTargets<'_>>,
    max_seconds: f64,
) -> RoutePreview {
    let mut probe = *ship;
    let mut probe_nav = nav.clone();
    let mut probe_fuel = fuel;
    let mut total_spent = 0.0;
    let mut runs_out = false;
    let mut impact_hazard = false;

    let sub_dt = 1.0 / 30.0;
    let sample_every = 4usize; // sample every ~0.133s
    let total_steps = ((max_seconds / sub_dt) as usize).min(1500);
    let mut points = Vec::with_capacity((total_steps / sample_every + 2) * 2);
    points.push(probe.pos.x);
    points.push(probe.pos.y);

    let mut t = start_time;
    let mut elapsed = 0.0;

    let started_locked = matches!(nav.mode, NavMode::Orbiting | NavMode::Following);
    let mut locked_elapsed = 0.0;

    for step in 0..total_steps {
        let out = step_ship_physics(
            &mut probe,
            &mut probe_nav,
            probe_fuel,
            fuel_eff_mult,
            solar_refuel_mult,
            galaxy,
            t,
            sub_dt,
            targets,
        );
        total_spent += out.fuel_spent;
        probe_fuel = (probe_fuel - out.fuel_spent + out.fuel_refilled).clamp(0.0, fuel_cap);
        if probe_fuel <= 0.01 && probe.thrust.len_sq() > 1e-4 {
            runs_out = true;
        }
        if out.advance_stop && !probe_nav.route.is_empty() {
            probe_nav.route.remove(0);
        }
        t += sub_dt;
        elapsed += sub_dt;

        if step % sample_every == 0 || out.star_impact {
            points.push(probe.pos.x);
            points.push(probe.pos.y);
        }
        if out.star_impact {
            impact_hazard = true;
            break;
        }
        if matches!(probe_nav.mode, NavMode::Orbiting | NavMode::Following)
            && probe_nav.route.len() <= 1
        {
            locked_elapsed += sub_dt;
            let stop_after = if started_locked { 10.0 } else { 1.5 };
            if locked_elapsed >= stop_after {
                break;
            }
        } else if probe_nav.mode == NavMode::Autopilot
            && probe_nav.route.len() <= 1
            && probe_nav.orbit_captured
            && elapsed > 12.0
        {
            break;
        }
    }

    RoutePreview {
        points,
        estimated_time: elapsed,
        estimated_fuel_cost: total_spent,
        fuel_after: probe_fuel,
        runs_out_of_fuel: runs_out,
        impact_hazard,
    }
}

/// Helper to pick a clean default orbit radius and direction for a star.
pub fn default_star_orbit(ship: &ShipPhysics, star_pos: Vec2, star_radius: f64) -> (f64, i8) {
    let rel = ship.pos - star_pos;
    let ang_mom = rel.cross(ship.vel);
    let dir = if ang_mom < 0.0 { -1 } else { 1 };
    let dist = rel.len();
    let radius = if dist < 460.0 {
        (star_radius + 95.0).max(165.0)
    } else {
        (star_radius + 175.0).min(280.0)
    };
    (radius, dir)
}

/// Helper to pick a clean default orbit radius and direction for a planet.
pub fn default_planet_orbit(ship_pos: Vec2, ship_vel: Vec2, p_pos: Vec2, p_vel: Vec2, p_radius: f64) -> (f64, i8) {
    let rel = ship_pos - p_pos;
    let rel_v = ship_vel - p_vel;
    let ang_mom = rel.cross(rel_v);
    let dir = if ang_mom < 0.0 { -1 } else { 1 };
    let radius = (p_radius * 2.1 + 28.0).clamp(48.0, 96.0);
    (radius, dir)
}

#[allow(dead_code)]
pub fn _check_ship_id(_id: ShipId) {}
