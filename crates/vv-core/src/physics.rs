use crate::combat::{MiniBlackhole, Torpedo, TORPEDO_TRIGGER_RADIUS};
use crate::math::{impact_fraction, Vec2, TAU};
use crate::ship::{
    HarvestRamp, NavMode, OrbitFollowLock, RouteStop, ShipId, ShipNav, ShipPhysics, HARVEST_EFF_MIN,
};
use crate::world::{
    Galaxy, Planet, Star, PULSAR_BONUS_CAP, PULSAR_RESEARCH_FLUX, WORMHOLE_DETOUR_OVERHEAD,
};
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
/// Star refueling flux in fuel units * km^2 / s (at r=200 km -> ~3.4 fuel/s).
pub const STAR_FUEL_FLUX: f64 = 136_000.0;
/// Smaller pulsar fuel field flux (at r=200 km -> ~0.9 fuel/s) over a tighter radius.
pub const PULSAR_FUEL_FLUX: f64 = 36_000.0;
pub const PULSAR_FUEL_RANGE: f64 = 820.0;
pub const PULSAR_FUEL_RANGE_SQ: f64 = PULSAR_FUEL_RANGE * PULSAR_FUEL_RANGE;
pub const PULSAR_FULL_FUEL_RANGE_SQ: f64 = 560.0 * 560.0;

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

const WORMHOLE_COOLDOWN_SEC: f64 = 1.5;
const MAX_WORMHOLES: usize = 24;

/// Shortest travel distance from `origin` to `dest`, considering 1-hop and multi-hop
/// wormhole travel when `wormhole_stabilized` is true. Returns `(cost, first_entry_wormhole_id)`.
pub fn shortest_path_with_wormholes(
    origin: Vec2,
    dest: Vec2,
    galaxy: &Galaxy,
    wormhole_stabilized: bool,
) -> (f64, Option<u16>) {
    let direct = origin.dist(dest);
    if !wormhole_stabilized || galaxy.wormholes.is_empty() {
        return (direct, None);
    }
    let count = galaxy.wormholes.len().min(MAX_WORMHOLES);
    let origin_outside = galaxy.walls.active && galaxy.walls.is_outside(origin);
    let mut usable = [false; MAX_WORMHOLES];
    let mut any_usable = false;
    for i in 0..count {
        let wh = &galaxy.wormholes[i];
        let Some(partner) = galaxy.wormholes.get(wh.partner_id as usize) else {
            continue;
        };
        let entry_safe = !galaxy.walls.active || origin_outside || !galaxy.walls.is_outside(wh.pos);
        let exit_safe = !galaxy.walls.active || !galaxy.walls.is_outside(partner.pos);
        if entry_safe && exit_safe {
            usable[i] = true;
            any_usable = true;
        }
    }
    if !any_usable {
        return (direct, None);
    }

    let mut best_cost = [f64::INFINITY; MAX_WORMHOLES];
    let mut first_entry = [u16::MAX; MAX_WORMHOLES];
    let mut visited = [false; MAX_WORMHOLES];

    for e in 0..count {
        if !usable[e] {
            continue;
        }
        let exit_idx = galaxy.wormholes[e].partner_id as usize;
        if exit_idx >= count {
            continue;
        }
        let c = origin.dist(galaxy.wormholes[e].pos) + WORMHOLE_DETOUR_OVERHEAD;
        if c < best_cost[exit_idx] {
            best_cost[exit_idx] = c;
            first_entry[exit_idx] = e as u16;
        }
    }

    for _ in 0..count {
        let mut u = usize::MAX;
        let mut u_cost = f64::INFINITY;
        for i in 0..count {
            if !visited[i] && best_cost[i] < u_cost {
                u_cost = best_cost[i];
                u = i;
            }
        }
        if u == usize::MAX || u_cost >= direct {
            break;
        }
        visited[u] = true;
        let u_pos = galaxy.wormholes[u].pos;
        for e in 0..count {
            if !usable[e] || e == u {
                continue;
            }
            let exit_idx = galaxy.wormholes[e].partner_id as usize;
            if exit_idx >= count || visited[exit_idx] {
                continue;
            }
            let next_c = u_cost + u_pos.dist(galaxy.wormholes[e].pos) + WORMHOLE_DETOUR_OVERHEAD;
            if next_c < best_cost[exit_idx] {
                best_cost[exit_idx] = next_c;
                first_entry[exit_idx] = first_entry[u];
            }
        }
    }

    let mut final_cost = direct;
    let mut chosen: Option<u16> = None;
    for exit_idx in 0..count {
        if best_cost[exit_idx].is_finite() {
            let total = best_cost[exit_idx] + galaxy.wormholes[exit_idx].pos.dist(dest);
            if total < final_cost {
                final_cost = total;
                chosen = Some(first_entry[exit_idx]);
            }
        }
    }
    (final_cost, chosen)
}

fn guide_wormhole_entry(
    pos: Vec2,
    vel: Vec2,
    wh_id: u16,
    wh_pos: Vec2,
    gravity: Vec2,
    cruise_speed: f64,
    galaxy: &Galaxy,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> Vec2 {
    let to_wh = wh_pos - pos;
    let dist = to_wh.len();
    let dir = if dist < 1e-3 {
        vel.normalized_or_zero()
    } else {
        let (course, _) = point_course(
            pos,
            vel,
            wh_pos,
            galaxy,
            None,
            blackholes,
            bh_elapsed,
            true,
            Some(wh_id),
        );
        course
    };
    let desired_vel = dir * cruise_speed;
    let accel_cmd = (desired_vel - vel) * 1.45 - gravity;
    let mag = accel_cmd.len();
    if mag > 1e-6 {
        let scale = (mag / ENGINE_ACCELERATION).min(1.0);
        accel_cmd * (scale / mag)
    } else {
        Vec2::ZERO
    }
}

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
    pub star_harvest_efficiency: f64,
    pub star_harvest_ramping: bool,
    pub pulsar_bonus: f64,
    pub star_impact: bool,
    pub planet_impact_damage: f64,
    pub blackhole_impact_damage: f64,
    pub advance_stop: bool,
}

#[inline]
fn has_active_blackhole_gravity(
    pos: Vec2,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> bool {
    if blackholes.is_empty() {
        return false;
    }
    blackholes
        .iter()
        .any(|bh| bh.remaining > bh_elapsed && bh.pos.dist_sq(pos) < GRAVITY_RANGE_SQ)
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
    // Budget radial braking before entering the high-gravity well, where even full
    // outward thrust may not stop the fall. A settled circular orbit needs no burn.
    let gap = range - (star_radius + clearance_margin);
    let outward = tangent * tangent / range.max(1.0) - gravity_mag;
    let brake = (ENGINE_ACCELERATION * 0.55 + outward).max(8.0);
    let limit = if gap > 0.0 {
        -(2.0 * brake * gap).sqrt()
    } else {
        -gap * 0.65
    };
    let burn = (limit - radial) * 1.45 - outward;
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

    let mag = crate::math::hypot(radial_burn, tangent_burn).max(ENGINE_ACCELERATION);
    let thrust = Vec2::new(
        (radial_burn * u.x - tangent_burn * u.y) / mag,
        (radial_burn * u.y + tangent_burn * u.x) / mag,
    );
    (thrust, captured)
}

// A radial safety burn alone can pin a point-seeking autopilot against the near
// side of a star. Change the intended course before reaching the braking zone.
#[allow(clippy::too_many_arguments)]
fn point_course(
    pos: Vec2,
    vel: Vec2,
    target: Vec2,
    galaxy: &Galaxy,
    planet_host: Option<u16>,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
    avoid_wormholes: bool,
    allow_wormhole: Option<u16>,
) -> (Vec2, bool) {
    let delta = target - pos;
    let dist = delta.len();
    let direct = delta.normalized_or_zero();
    let mut course = direct;
    let mut first = dist.min(1050.0);
    let search_range = first + 350.0;
    let mut detouring = false;
    let mut consider_body = |body_pos: Vec2, body_radius: f64, margin: f64| {
        let rel = pos - body_pos;
        let ahead = -rel.dot(direct);
        if ahead <= 0.0 || ahead > first {
            return;
        }
        let safe = (body_radius + margin)
            .min(target.dist(body_pos) - 12.0)
            .max(body_radius + SHIP_RADIUS + 30.0);
        let miss = rel.cross(direct);
        if miss.abs() >= safe {
            return;
        }
        let range = rel.len().max(1.0);
        let outward = rel * (1.0 / range);
        let tangent = Vec2::new(-outward.y, outward.x);
        // Keep existing angular momentum when either side is similarly short.
        let side = if miss.abs() > safe * 0.45 {
            miss.signum()
        } else if vel.dot(tangent).abs() > 8.0 {
            vel.dot(tangent).signum()
        } else if miss < 0.0 {
            -1.0
        } else {
            1.0
        };
        let side_weight = (safe / range).min(1.0);
        let radial_weight = if range < safe {
            (safe - range).min(95.0) / 95.0
        } else {
            -(1.0 - side_weight * side_weight).sqrt()
        };
        course = outward * radial_weight + tangent * (side_weight * side);
        first = ahead;
        detouring = true;
    };
    galaxy
        .star_grid
        .for_each_in_range(&galaxy.stars, pos, search_range, |star| {
            let margin = if planet_host == Some(star.id) { 96.0 } else { 150.0 };
            consider_body(star.pos, star.radius, margin);
        });
    for bh in blackholes {
        if bh.remaining > bh_elapsed {
            consider_body(bh.pos, bh.radius, 115.0);
        }
    }
    if avoid_wormholes {
        for wh in &galaxy.wormholes {
            if allow_wormhole != Some(wh.id) {
                consider_body(wh.pos, wh.radius, 52.0);
            }
        }
    }
    (course, detouring)
}

#[allow(clippy::too_many_arguments)]
fn guide_point_rendezvous(
    pos: Vec2,
    vel: Vec2,
    target_pos: Vec2,
    target_vel: Vec2,
    stand_off: f64,
    gravity: Vec2,
    cruise_speed: f64,
    stop_on_arrival: bool,
    wormhole_stabilized: bool,
    galaxy: &Galaxy,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> (Vec2, bool) {
    let to_target = target_pos - pos;
    let dist = to_target.len();
    let effective_dist = (dist - stand_off).max(0.0);
    let arrived = effective_dist < WAYPOINT_ARRIVE_RADIUS;
    if arrived && !stop_on_arrival {
        return (Vec2::ZERO, true);
    }

    let desired_rel_vel = if effective_dist < 1e-3 {
        Vec2::ZERO
    } else {
        let (dir, _) = point_course(
            pos,
            vel,
            target_pos,
            galaxy,
            None,
            blackholes,
            bh_elapsed,
            wormhole_stabilized,
            None,
        );
        let speed = if stop_on_arrival {
            // Smooth braking curve sqrt(2 * a * d) capped by cruise_speed.
            let brake_speed = (2.0 * ENGINE_ACCELERATION * 0.55 * effective_dist).sqrt();
            brake_speed.min(cruise_speed)
        } else {
            // Waypoints never request a braking burn.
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

#[inline]
fn star_base_fuel_flux(
    star: &Star,
    r2: f64,
    safe_r2: f64,
    fade: f64,
    solar_refuel_mult: f64,
) -> f64 {
    if star.is_pulsar {
        if r2 < PULSAR_FUEL_RANGE_SQ {
            let pfade = ((PULSAR_FUEL_RANGE_SQ - r2)
                / (PULSAR_FUEL_RANGE_SQ - PULSAR_FULL_FUEL_RANGE_SQ))
                .min(1.0);
            PULSAR_FUEL_FLUX * solar_refuel_mult * pfade / safe_r2
        } else {
            0.0
        }
    } else {
        STAR_FUEL_FLUX * solar_refuel_mult * fade / safe_r2
    }
}

#[derive(Debug, Clone, Copy)]
struct EnvSample {
    gravity: Vec2,
    refill_rate: f64,
    refueling_star: Option<u16>,
    star_harvest_efficiency: f64,
    star_harvest_ramping: bool,
    pulsar_bonus: f64,
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn sample_environment(
    pos: Vec2,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    solar_refuel_mult: f64,
    star_harvest_ramp: &mut HarvestRamp,
    known_planets: Option<&[bool]>,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> EnvSample {
    let mut gravity = Vec2::ZERO;
    let mut total_base_flux = 0.0;
    let mut best_ramp_star: Option<u16> = None;
    let mut best_ramp_r2 = f64::INFINITY;
    let mut ramped_star_flux = 0.0;
    let mut best_other_star: Option<u16> = None;
    let mut best_other_flux = 0.0;
    let mut pulsar_bonus = 0.0;

    galaxy
        .star_grid
        .for_each_in_range(&galaxy.stars, pos, GRAVITY_RANGE + 1300.0, |star| {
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
                }

                let flux = star_base_fuel_flux(star, r2, safe_r2, fade, solar_refuel_mult);
                if flux > 0.0 {
                    total_base_flux += flux;
                    let ramp_d = star.harvest_ramp_distance();
                    if r2 <= ramp_d * ramp_d && r2 < best_ramp_r2 {
                        if let Some(prev_id) = best_ramp_star {
                            if ramped_star_flux > best_other_flux {
                                best_other_flux = ramped_star_flux;
                                best_other_star = Some(prev_id);
                            }
                        }
                        best_ramp_r2 = r2;
                        best_ramp_star = Some(star.id);
                        ramped_star_flux = flux;
                    } else if flux > best_other_flux {
                        best_other_flux = flux;
                        best_other_star = Some(star.id);
                    }
                }
            }

            if d.x.abs() < GRAVITY_RANGE + 1300.0 && d.y.abs() < GRAVITY_RANGE + 1300.0 {
                for planet in galaxy.star_planets(star.id) {
                    if known_planets.is_some_and(|known| !known[planet.id as usize]) {
                        continue;
                    }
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
        });

    for bh in blackholes {
        if bh.remaining <= bh_elapsed {
            continue;
        }
        let d = bh.pos - pos;
        let r2 = d.len_sq();
        if r2 < GRAVITY_RANGE_SQ {
            let fade =
                ((GRAVITY_RANGE_SQ - r2) / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ)).min(1.0);
            let safe_r2 = r2.max(bh.radius * bh.radius);
            let range = safe_r2.sqrt();
            let force = (bh.mu * fade) / (safe_r2 * range);
            gravity += d * force;
        }
    }

    let star_harvest_efficiency = star_harvest_ramp.update(best_ramp_star, dt);
    let star_harvest_ramping = best_ramp_star.is_some();
    let other_flux = (total_base_flux - ramped_star_flux).max(0.0);
    let refill_rate = ramped_star_flux * star_harvest_efficiency + other_flux * HARVEST_EFF_MIN;
    let ramp_eff_flux = ramped_star_flux * star_harvest_efficiency;
    let other_eff_flux = best_other_flux * HARVEST_EFF_MIN;
    let refueling_star = if ramp_eff_flux >= other_eff_flux && ramp_eff_flux > 0.08 {
        best_ramp_star
    } else if other_eff_flux > 0.08 {
        best_other_star
    } else {
        None
    };

    EnvSample {
        gravity,
        refill_rate,
        refueling_star,
        star_harvest_efficiency,
        star_harvest_ramping,
        pulsar_bonus,
    }
}

enum BodyImpact {
    Star,
    Planet { pos: Vec2, vel: Vec2, radius: f64 },
    Blackhole { pos: Vec2, radius: f64 },
}

/// Sweep both ships and ballistic projectiles against the same moving bodies.
/// Predictions can restrict planets to the pilot's survey and advance blackhole expiry.
fn first_body_impact(
    pos: Vec2,
    displacement: Vec2,
    radius: f64,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    known_planets: Option<&[bool]>,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> (f64, Option<BodyImpact>) {
    let disp_len = displacement.len();
    let mut fraction = 1.0;
    let mut hit = None;
    galaxy.star_grid.for_each_in_range(
        &galaxy.stars,
        pos,
        1300.0 + disp_len + 120.0,
        |star| {
            let delta = pos - star.pos;
            let hit_r = star.radius + radius;
            let reach = hit_r + disp_len;
            if delta.x.abs() <= reach && delta.y.abs() <= reach {
                let f = impact_fraction(delta, displacement, hit_r);
                if f <= fraction {
                    fraction = f;
                    hit = Some(BodyImpact::Star);
                }
            }
            if delta.x.abs() >= 1300.0 + disp_len || delta.y.abs() >= 1300.0 + disp_len {
                return;
            }
            for planet in galaxy.star_planets(star.id) {
                if known_planets.is_some_and(|known| !known[planet.id as usize]) {
                    continue;
                }
                let hit_r = planet.radius + radius;
                let start = planet.position_at(star.pos, time);
                let reach = hit_r + disp_len + planet.orbit_speed.abs() * dt;
                if (start.x - pos.x).abs() > reach || (start.y - pos.y).abs() > reach {
                    continue;
                }
                let motion = planet.position_at(star.pos, time + dt) - start;
                let f = impact_fraction(pos - start, displacement - motion, hit_r);
                if f <= fraction {
                    fraction = f;
                    hit = Some(BodyImpact::Planet {
                        pos: start + motion * f,
                        vel: planet.velocity_at(time + dt * f),
                        radius: hit_r,
                    });
                }
            }
        },
    );
    for bh in blackholes {
        if bh.remaining <= bh_elapsed {
            continue;
        }
        let hit_r = bh.radius + radius;
        let reach = hit_r + disp_len;
        if (bh.pos.x - pos.x).abs() <= reach && (bh.pos.y - pos.y).abs() <= reach {
            let f = impact_fraction(pos - bh.pos, displacement, hit_r);
            if f <= fraction {
                fraction = f;
                hit = Some(BodyImpact::Blackhole { pos: bh.pos, radius: hit_r });
            }
        }
    }
    (fraction, hit)
}

/// Advance to the first surface or proximity fuse crossing, never past it.
pub(crate) fn step_torpedo(
    torpedo: &mut Torpedo,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    blackholes: &[MiniBlackhole],
    targets: impl Iterator<Item = Vec2>,
) -> bool {
    let pos = torpedo.pos;
    let mut unused_ramp = HarvestRamp::default();
    let gravity = sample_environment(pos, galaxy, time, 0.0, 0.0, &mut unused_ramp, None, blackholes, 0.0).gravity;
    let displacement = (torpedo.vel + gravity * (dt * 0.5)) * dt;
    let (mut fraction, hit) = first_body_impact(
        pos, displacement, 0.0, galaxy, time, dt, None, blackholes, 0.0,
    );
    let mut detonate = hit.is_some();
    for target in targets {
        let f = impact_fraction(pos - target, displacement, TORPEDO_TRIGGER_RADIUS);
        if f <= fraction {
            fraction = f;
            detonate = true;
        }
    }
    torpedo.pos += displacement * fraction;
    torpedo.vel += gravity * (dt * fraction);
    detonate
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

#[allow(clippy::too_many_arguments)]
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
    wormhole_stabilized: bool,
    galaxy: &Galaxy,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> Vec2 {
    let p_pos = planet.position_at(star.pos, time);
    let p_vel = planet.velocity_at(time);
    let rel_pos = pos - p_pos;
    let dist = rel_pos.len();
    let dir_f = if direction < 0 { -1.0 } else { 1.0 };

    if dist > target_r + 140.0 {
        // Intercept on the outward flank, rather than chasing the planet through its star.
        let max_lead = (1.15 / planet.orbit_rate.abs().max(0.05)).min(6.0);
        let lead_t = ((dist - target_r) / cruise_speed.max(40.0)).clamp(0.0, max_lead) * 0.6;
        let lead_pos = planet.position_at(star.pos, time + lead_t);
        let lead_vel = planet.velocity_at(time + lead_t);
        let aim_pos = lead_pos + (lead_pos - star.pos).normalized_or_zero() * target_r;
        let d_aim = aim_pos.dist(pos);
        let (course, detouring) = point_course(
            pos,
            vel,
            aim_pos,
            galaxy,
            Some(star.id),
            blackholes,
            bh_elapsed,
            wormhole_stabilized,
            None,
        );
        let brake_speed = (2.0 * ENGINE_ACCELERATION * 0.50 * d_aim).sqrt();
        let speed = brake_speed.min(cruise_speed);
        let velocity_match = if detouring { 0.0 } else { (1.0 - d_aim / 850.0).clamp(0.0, 1.0) };
        let desired_vel = lead_vel * velocity_match + course * speed;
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

#[allow(clippy::too_many_arguments)]
fn step_locked_state(
    ship: &mut ShipPhysics,
    nav: &mut ShipNav,
    fuel: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    star_harvest_ramp: &mut HarvestRamp,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    targets: Option<&DynamicTargets<'_>>,
    known_planets: Option<&[bool]>,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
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
            // Dynamic gravitational wells break pre-computed Keplerian orbital rails immediately.
            if has_active_blackhole_gravity(ship.pos, blackholes, bh_elapsed) {
                nav.enter_autopilot();
                return None;
            }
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

            let env = sample_environment(
                ship.pos,
                galaxy,
                time,
                dt,
                solar_refuel_mult,
                star_harvest_ramp,
                known_planets,
                blackholes,
                bh_elapsed,
            );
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
                star_harvest_efficiency: env.star_harvest_efficiency,
                star_harvest_ramping: env.star_harvest_ramping,
                pulsar_bonus: env.pulsar_bonus,
                star_impact: false,
                planet_impact_damage: 0.0,
                blackhole_impact_damage: 0.0,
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
            if has_active_blackhole_gravity(ship.pos, blackholes, bh_elapsed) {
                nav.enter_autopilot();
                return None;
            }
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

            let env = sample_environment(
                ship.pos,
                galaxy,
                time,
                dt,
                solar_refuel_mult,
                star_harvest_ramp,
                known_planets,
                blackholes,
                bh_elapsed,
            );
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
                star_harvest_efficiency: env.star_harvest_efficiency,
                star_harvest_ramping: env.star_harvest_ramping,
                pulsar_bonus: env.pulsar_bonus,
                star_impact: false,
                planet_impact_damage: 0.0,
                blackhole_impact_damage: 0.0,
                advance_stop: false,
            })
        }
        OrbitFollowLock::FollowShip {
            target_id,
            stand_off,
            bearing,
            fuel_per_sec,
        } => {
            let Some(dyn_targets) = targets.filter(|t| t.allow_follow_lock) else {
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

            let mut probe_ramp = *star_harvest_ramp;
            let env = sample_environment(
                next_pos,
                galaxy,
                time,
                dt,
                solar_refuel_mult,
                &mut probe_ramp,
                known_planets,
                blackholes,
                bh_elapsed,
            );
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
            *star_harvest_ramp = probe_ramp;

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
                star_harvest_efficiency: env.star_harvest_efficiency,
                star_harvest_ramping: env.star_harvest_ramping,
                pulsar_bonus: env.pulsar_bonus,
                star_impact: false,
                planet_impact_damage: 0.0,
                blackhole_impact_damage: 0.0,
                advance_stop: false,
            })
        }
    }
}

/// Optional external positions needed when autopilot targets a dynamic entity.
pub struct DynamicTargets<'a> {
    pub ships: &'a [ShipPhysics],
    pub allow_follow_lock: bool,
    pub last_seen_ships: &'a [Option<Vec2>],
    pub debris_positions: &'a [(u32, Vec2, Vec2)],
}

/// Advance one ship's physics by `dt` seconds.
#[allow(clippy::too_many_arguments)]
pub fn step_ship_physics(
    ship: &mut ShipPhysics,
    nav: &mut ShipNav,
    fuel: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    star_harvest_ramp: &mut HarvestRamp,
    wormhole_stabilized: bool,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    targets: Option<&DynamicTargets<'_>>,
    blackholes: &[MiniBlackhole],
) -> StepOutcome {
    step_ship_physics_known(
        ship,
        nav,
        fuel,
        fuel_eff_mult,
        solar_refuel_mult,
        star_harvest_ramp,
        wormhole_stabilized,
        galaxy,
        time,
        dt,
        targets,
        None,
        blackholes,
        0.0,
    )
}

#[allow(clippy::too_many_arguments)]
fn step_ship_physics_known(
    ship: &mut ShipPhysics,
    nav: &mut ShipNav,
    fuel: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    star_harvest_ramp: &mut HarvestRamp,
    wormhole_stabilized: bool,
    galaxy: &Galaxy,
    time: f64,
    dt: f64,
    targets: Option<&DynamicTargets<'_>>,
    known_planets: Option<&[bool]>,
    blackholes: &[MiniBlackhole],
    bh_elapsed: f64,
) -> StepOutcome {
    if ship.wormhole_cooldown > 0.0 {
        ship.wormhole_cooldown = (ship.wormhole_cooldown - dt).max(0.0);
    }

    // Fast path: ship is in a pre-computed locked Orbiting or Following state.
    if let Some(outcome) = step_locked_state(
        ship,
        nav,
        fuel,
        fuel_eff_mult,
        solar_refuel_mult,
        star_harvest_ramp,
        galaxy,
        time,
        dt,
        targets,
        known_planets,
        blackholes,
        bh_elapsed,
    ) {
        return outcome;
    }

    let mut gravity = Vec2::ZERO;
    let mut total_base_flux = 0.0;
    let mut best_ramp_star: Option<u16> = None;
    let mut best_ramp_r2 = f64::INFINITY;
    let mut ramped_star_flux = 0.0;
    let mut best_other_star: Option<u16> = None;
    let mut best_other_flux = 0.0;
    let mut pulsar_bonus = 0.0;
    let mut avoidance = Avoidance::default();

    let active_stop = if nav.mode == NavMode::Autopilot {
        nav.route.first().copied()
    } else {
        None
    };

    // Resolve intermediate bodies to moving flyby points before either capture
    // check. Keep normal obstacle avoidance active and pass outside its margin.
    let flyby = match active_stop {
        Some(RouteStop::OrbitStar { star_id, .. }) if nav.route.len() > 1 => galaxy
            .stars
            .get(star_id as usize)
            .map(|star| (star.pos, star.radius + 150.0)),
        Some(RouteStop::OrbitPlanet { planet_id, .. }) if nav.route.len() > 1 => galaxy
            .planets
            .get(planet_id as usize)
            .map(|planet| {
                let pos = planet.position_at(galaxy.stars[planet.star_id as usize].pos, time);
                (pos, planet.radius + 60.0)
            }),
        _ => None,
    };
    let (active_stop, clearance) = match flyby {
        Some((pos, margin)) => (Some(RouteStop::Waypoint { x: pos.x, y: pos.y }), margin),
        None => (active_stop, 0.0),
    };

    let orbit_star_id = match active_stop {
        Some(RouteStop::OrbitStar { star_id, radius, .. }) => Some((star_id, radius)),
        _ => None,
    };
    let ignore_planet_id = match active_stop {
        Some(RouteStop::OrbitPlanet { planet_id, .. }) => Some(planet_id),
        _ => None,
    };
    let planet_host_star_id = ignore_planet_id
        .and_then(|pid| galaxy.planets.get(pid as usize))
        .map(|p| p.star_id);
    let perturbed_by_bh = has_active_blackhole_gravity(ship.pos, blackholes, bh_elapsed);

    // Check immediate lock transition before burning (only when free of dynamic blackhole gravity).
    if !perturbed_by_bh {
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
                            if let Some(outcome) = step_locked_state(
                                ship,
                                nav,
                                fuel,
                                fuel_eff_mult,
                                solar_refuel_mult,
                                star_harvest_ramp,
                                galaxy,
                                time,
                                dt,
                                targets,
                                known_planets,
                                blackholes,
                                bh_elapsed,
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
                                    star_harvest_ramp,
                                    galaxy,
                                    time,
                                    dt,
                                    targets,
                                    known_planets,
                                    blackholes,
                                    bh_elapsed,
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
    }

    // Accumulate gravity, star/pulsar fuel flux, pulsar research flux, and obstacle avoidance
    // using the static star spatial grid for O(local) cost on large galaxies.
    let ship_pos = ship.pos;
    let ship_vel = ship.vel;
    galaxy
        .star_grid
        .for_each_in_range(&galaxy.stars, ship_pos, GRAVITY_RANGE + 1300.0, |star| {
            let d = star.pos - ship_pos;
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
                }

                let flux = star_base_fuel_flux(star, r2, safe_r2, fade, solar_refuel_mult);
                if flux > 0.0 {
                    total_base_flux += flux;
                    let ramp_d = star.harvest_ramp_distance();
                    if r2 <= ramp_d * ramp_d && r2 < best_ramp_r2 {
                        if let Some(prev_id) = best_ramp_star {
                            if ramped_star_flux > best_other_flux {
                                best_other_flux = ramped_star_flux;
                                best_other_star = Some(prev_id);
                            }
                        }
                        best_ramp_r2 = r2;
                        best_ramp_star = Some(star.id);
                        ramped_star_flux = flux;
                    } else if flux > best_other_flux {
                        best_other_flux = flux;
                        best_other_star = Some(star.id);
                    }
                }

                if active_stop.is_some() && r2 < 1100.0 * 1100.0 {
                    let clearance_margin =
                        if let Some((_, radius)) = orbit_star_id.filter(|(id, _)| *id == star.id) {
                            (radius - star.radius - 22.0).clamp(28.0, 90.0)
                        } else if planet_host_star_id == Some(star.id) {
                            55.0
                        } else {
                            105.0
                        };
                    consider_star_avoidance(
                        ship_pos,
                        ship_vel,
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
                    if known_planets.is_some_and(|known| !known[planet.id as usize]) {
                        continue;
                    }
                    let p_pos = planet.position_at(star.pos, time);
                    let pd = p_pos - ship_pos;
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
                                ship_pos,
                                ship_vel,
                                p_pos,
                                p_vel,
                                planet.radius,
                                &mut avoidance,
                            );
                        }
                    }
                }
            }
        });

    // Dynamic gravitational fields from active mini blackholes.
    for bh in blackholes {
        if bh.remaining <= bh_elapsed {
            continue;
        }
        let d = bh.pos - ship_pos;
        let r2 = d.len_sq();
        if r2 < GRAVITY_RANGE_SQ {
            let fade =
                ((GRAVITY_RANGE_SQ - r2) / (GRAVITY_RANGE_SQ - FULL_GRAVITY_RANGE_SQ)).min(1.0);
            let safe_r2 = r2.max(bh.radius * bh.radius);
            let range = safe_r2.sqrt();
            let force = (bh.mu * fade) / (safe_r2 * range);
            gravity += d * force;

            if active_stop.is_some() && r2 < 950.0 * 950.0 {
                consider_star_avoidance(
                    ship_pos,
                    ship_vel,
                    bh.pos,
                    bh.radius,
                    75.0,
                    range,
                    force * range,
                    &mut avoidance,
                );
            }
        }
    }

    // Autopilot guidance if active.
    let mut advance_stop = false;
    let speed_sq = ship.vel.len_sq();
    if let Some(stop) = active_stop {
        // When Wormhole Stabilization is unlocked, check if a wormhole route is shorter
        // than flying directly to the current stop's destination.
        let shortcut_wh = if wormhole_stabilized && !galaxy.wormholes.is_empty() {
            let dest_pos = match stop {
                RouteStop::Waypoint { x, y } => Some(Vec2::new(x, y)),
                RouteStop::OrbitStar { star_id, .. } => {
                    galaxy.stars.get(star_id as usize).map(|s| s.pos)
                }
                RouteStop::OrbitPlanet { planet_id, .. } => {
                    galaxy.planets.get(planet_id as usize).map(|p| {
                        p.position_at(galaxy.stars[p.star_id as usize].pos, time)
                    })
                }
                RouteStop::DockGate { gate_id } => {
                    galaxy.gates.get(gate_id as usize).map(|g| g.pos)
                }
                RouteStop::FollowShip { target_id, .. } => targets
                    .and_then(|dyn_t| dyn_t.last_seen_ships.get(target_id as usize))
                    .and_then(|o| *o),
                RouteStop::LootDebris { debris_id } => targets.and_then(|dyn_t| {
                    dyn_t
                        .debris_positions
                        .iter()
                        .find(|(id, _, _)| *id == debris_id)
                        .map(|(_, p, _)| *p)
                }),
                RouteStop::EnterWormhole { .. } => None,
            };
            dest_pos.and_then(|dest| {
                shortest_path_with_wormholes(ship.pos, dest, galaxy, true).1
            })
        } else {
            None
        };

        let intentional_wh = shortcut_wh.or(match stop {
            RouteStop::EnterWormhole { wormhole_id } if wormhole_stabilized => Some(wormhole_id),
            _ => None,
        });
        if wormhole_stabilized {
            for wh in &galaxy.wormholes {
                if intentional_wh != Some(wh.id) && ship_pos.dist_sq(wh.pos) < 520.0 * 520.0 {
                    consider_planet_avoidance(
                        ship_pos,
                        ship_vel,
                        wh.pos,
                        Vec2::ZERO,
                        wh.radius,
                        &mut avoidance,
                    );
                }
            }
        }

        let fuel_delta_v = (fuel / fuel_eff_mult.max(0.1)) * FULL_TANK_DELTA_V_PER_FUEL;
        let raw_thrust = if let Some(wh_id) = shortcut_wh {
            nav.orbit_captured = false;
            guide_wormhole_entry(
                ship.pos,
                ship.vel,
                wh_id,
                galaxy.wormholes[wh_id as usize].pos,
                gravity,
                nav.cruise_speed,
                galaxy,
                blackholes,
                bh_elapsed,
            )
        } else {
            match stop {
                RouteStop::Waypoint { x, y } => {
                    let (t, arrived) = guide_point_rendezvous(
                        ship.pos,
                        ship.vel,
                        Vec2::new(x, y),
                        Vec2::ZERO,
                        clearance,
                        gravity,
                        nav.cruise_speed,
                        false,
                        wormhole_stabilized,
                        galaxy,
                        blackholes,
                        bh_elapsed,
                    );
                    advance_stop = arrived;
                    nav.orbit_captured = false;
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
                            wormhole_stabilized,
                            galaxy,
                            blackholes,
                            bh_elapsed,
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
                            wormhole_stabilized,
                            galaxy,
                            blackholes,
                            bh_elapsed,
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
                                    wormhole_stabilized,
                                    galaxy,
                                    blackholes,
                                    bh_elapsed,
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
                                wormhole_stabilized,
                                galaxy,
                                blackholes,
                                bh_elapsed,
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
                RouteStop::EnterWormhole { wormhole_id } => {
                    if !wormhole_stabilized {
                        advance_stop = true;
                        Vec2::ZERO
                    } else if let Some(wh) = galaxy.wormholes.get(wormhole_id as usize) {
                        nav.orbit_captured = false;
                        guide_wormhole_entry(
                            ship.pos,
                            ship.vel,
                            wh.id,
                            wh.pos,
                            gravity,
                            nav.cruise_speed,
                            galaxy,
                            blackholes,
                            bh_elapsed,
                        )
                    } else {
                        advance_stop = true;
                        Vec2::ZERO
                    }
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

    let displacement = (ship.vel + net_accel * (dt * 0.5)) * dt;
    let (fraction, hit) = first_body_impact(
        ship.pos, displacement, SHIP_RADIUS, galaxy, time, dt, known_planets, blackholes, bh_elapsed,
    );
    let hit_star = matches!(hit, Some(BodyImpact::Star));
    let prev_pos = ship.pos;
    let elapsed = dt * fraction;
    ship.pos += displacement * fraction;
    ship.vel += net_accel * elapsed;

    let mut planet_impact_damage = 0.0;
    let mut blackhole_impact_damage = 0.0;
    if let Some(BodyImpact::Planet { pos: p_pos, vel: p_vel, radius: p_hit_r }) = hit {
        // Grazing/colliding with a planet deals light collision damage (80% lower) and bounces outward cleanly.
        let normal = (ship.pos - p_pos).normalized_or_zero();
        let rel_v = ship.vel - p_vel;
        let impact_speed = (-rel_v.dot(normal)).max(0.0);
        planet_impact_damage = 3.6 + impact_speed * 0.09;
        ship.pos = p_pos + normal * (p_hit_r + 3.0);
        ship.vel = p_vel + (rel_v + normal * (impact_speed * 1.45 + 14.0)) * 0.72;
    } else if let Some(BodyImpact::Blackhole { pos: bh_pos, radius: bh_hit_r }) = hit {
        // Colliding with a mini blackhole deals little damage and deflects outward cleanly.
        let normal = (ship.pos - bh_pos).normalized_or_zero();
        let normal = if normal.len_sq() < 0.1 {
            Vec2::new(1.0, 0.0)
        } else {
            normal
        };
        let impact_speed = (-ship.vel.dot(normal)).max(0.0);
        blackhole_impact_damage = 3.0 + impact_speed * 0.04;
        ship.pos = bh_pos + normal * (bh_hit_r + 4.0);
        ship.vel = (ship.vel + normal * (impact_speed * 1.55 + 28.0)) * 0.80;
    }

    // Swept wormhole traversal: ships with Wormhole Stabilization emerge from the paired
    // wormhole with their velocity vector preserved identically.
    if !hit_star
        && wormhole_stabilized
        && ship.wormhole_cooldown <= 0.0
        && !galaxy.wormholes.is_empty()
    {
        let moved = ship.pos - prev_pos;
        let mut best_wh: Option<(usize, f64)> = None;
        for (idx, wh) in galaxy.wormholes.iter().enumerate() {
            let trigger_r = wh.radius + SHIP_RADIUS;
            let f = impact_fraction(prev_pos - wh.pos, moved, trigger_r);
            if f <= 1.0 && best_wh.is_none_or(|(_, bf)| f < bf) {
                best_wh = Some((idx, f));
            }
        }
        if let Some((wh_idx, _)) = best_wh {
            let entry = &galaxy.wormholes[wh_idx];
            if let Some(exit) = galaxy.wormholes.get(entry.partner_id as usize) {
                let out_dir = if ship.vel.len_sq() > 1.0 {
                    ship.vel.normalized_or_zero()
                } else if moved.len_sq() > 1e-6 {
                    moved.normalized_or_zero()
                } else {
                    Vec2::from_angle(ship.heading)
                };
                ship.pos = exit.pos + out_dir * (exit.radius + SHIP_RADIUS + 4.0);
                ship.wormhole_cooldown = WORMHOLE_COOLDOWN_SEC;
                if matches!(nav.mode, NavMode::Orbiting | NavMode::Following) {
                    nav.enter_autopilot();
                }
                if matches!(
                    active_stop,
                    Some(RouteStop::EnterWormhole { wormhole_id }) if wormhole_id == entry.id
                ) {
                    advance_stop = true;
                }
            }
        }
    }

    if ship.thrust.len_sq() > 1e-6 {
        ship.heading = ship.thrust.angle();
    } else if ship.vel.len_sq() > 1.0 {
        ship.heading = ship.vel.angle();
    }

    let fuel_spent = burn.map(|b| b.fuel_spent * fraction).unwrap_or(0.0);
    let star_harvest_efficiency = star_harvest_ramp.update(best_ramp_star, elapsed);
    let star_harvest_ramping = best_ramp_star.is_some();
    let other_flux = (total_base_flux - ramped_star_flux).max(0.0);
    let refill_rate = ramped_star_flux * star_harvest_efficiency + other_flux * HARVEST_EFF_MIN;
    let ramp_eff_flux = ramped_star_flux * star_harvest_efficiency;
    let other_eff_flux = best_other_flux * HARVEST_EFF_MIN;
    let refueling_star = if ramp_eff_flux >= other_eff_flux && ramp_eff_flux > 0.08 {
        best_ramp_star
    } else if other_eff_flux > 0.08 {
        best_other_star
    } else {
        None
    };
    let fuel_refilled = refill_rate * elapsed;
    let remaining_fuel = (fuel - fuel_spent + fuel_refilled).max(0.0);

    // Transition Autopilot into pre-computed Orbiting / Following state once position & velocity match.
    if hit.is_none()
        && !perturbed_by_bh
        && nav.mode == NavMode::Autopilot
    {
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
                    if remaining_fuel > 0.25 {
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
                        if let Some(dyn_targets) = targets.filter(|t| t.allow_follow_lock) {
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
        star_harvest_efficiency,
        star_harvest_ramping,
        pulsar_bonus,
        star_impact: hit_star,
        planet_impact_damage,
        blackhole_impact_damage,
        advance_stop,
    }
}

/// Short, allocation-free rollout for a pilot's safety check. Unlike the live
/// integrator this cannot react to planets or blackholes that the pilot has not observed.
pub(crate) struct SafetyForecast<'a> {
    pub galaxy: &'a Galaxy,
    pub known_planets: &'a [bool],
    pub visible_blackholes: &'a [MiniBlackhole],
    pub time: f64,
    pub fuel: f64,
    pub fuel_cap: f64,
    pub fuel_eff_mult: f64,
    pub solar_refuel_mult: f64,
    pub star_harvest_ramp: HarvestRamp,
    pub wormhole_stabilized: bool,
    pub facility_upkeep: f64,
}

impl SafetyForecast<'_> {
    pub const HORIZON: f64 = 6.0;

    /// Returns the star and time of first impact, if one is forecast.
    pub fn star_impact(
        &self,
        mut ship: ShipPhysics,
        nav: &mut ShipNav,
        targets: Option<&DynamicTargets<'_>>,
    ) -> Option<(u16, f64)> {
        const DT: f64 = 0.2;
        let mut fuel = self.fuel;
        let mut star_ramp = self.star_harvest_ramp;
        for step in 0..(Self::HORIZON / DT) as usize {
            let bh_elapsed = step as f64 * DT;
            if nav.mode == NavMode::Orbiting
                && nav.lock_matches_route()
                && fuel > 3.0
                && !has_active_blackhole_gravity(ship.pos, self.visible_blackholes, bh_elapsed)
            {
                return None;
            }
            let out = step_ship_physics_known(
                &mut ship,
                nav,
                fuel,
                self.fuel_eff_mult,
                self.solar_refuel_mult,
                &mut star_ramp,
                self.wormhole_stabilized,
                self.galaxy,
                self.time + bh_elapsed,
                DT,
                targets,
                Some(self.known_planets),
                self.visible_blackholes,
                bh_elapsed,
            );
            if out.star_impact {
                return self
                    .galaxy
                    .stars
                    .iter()
                    .min_by(|a, b| {
                        let gap =
                            |star: &Star| (ship.pos.dist(star.pos) - star.radius - SHIP_RADIUS).abs();
                        gap(a).total_cmp(&gap(b))
                    })
                    .map(|star| (star.id, (step + 1) as f64 * DT));
            }
            if out.advance_stop && !nav.route.is_empty() {
                nav.route.remove(0);
                if nav.route.is_empty() {
                    nav.enter_manual();
                    ship.thrust = Vec2::ZERO;
                } else {
                    nav.enter_autopilot();
                }
            }
            fuel = (fuel + out.fuel_refilled - out.fuel_spent - self.facility_upkeep * DT)
                .clamp(0.0, self.fuel_cap);
        }
        None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteSample {
    pub elapsed: f64,
    pub fuel: f64,
    pub stop: u32,
    pub vx: f64,
    pub vy: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoutePreview {
    pub samples: Vec<RouteSample>,
    /// Flattened [x0, y0, x1, y1, ...] world positions.
    pub points: Vec<f64>,
    pub estimated_time: f64,
    pub estimated_fuel_cost: f64,
    pub fuel_after: f64,
    pub runs_out_of_fuel: bool,
    pub impact_hazard: bool,
}

/// Predicts the ship's future course and fuel cost using the exact live physics integrator,
/// honoring time-varying dynamic gravitational fields (mini blackholes expiring over time).
#[allow(clippy::too_many_arguments)]
pub fn predict_route(
    ship: &ShipPhysics,
    nav: &ShipNav,
    fuel: f64,
    fuel_cap: f64,
    fuel_eff_mult: f64,
    solar_refuel_mult: f64,
    star_harvest_ramp: HarvestRamp,
    wormhole_stabilized: bool,
    galaxy: &Galaxy,
    start_time: f64,
    targets: Option<&DynamicTargets<'_>>,
    visible_blackholes: &[MiniBlackhole],
    max_seconds: f64,
) -> RoutePreview {
    let mut probe = *ship;
    let mut probe_nav = nav.clone();
    let mut probe_fuel = fuel;
    let mut probe_star_ramp = star_harvest_ramp;
    let mut total_spent = 0.0;
    let mut runs_out = false;
    let mut impact_hazard = false;

    let sub_dt = 1.0 / 30.0;
    let sample_every = 4usize; // sample every ~0.133s
    let total_steps = ((max_seconds / sub_dt) as usize).min(1500);
    let mut points = Vec::with_capacity((total_steps / sample_every + 2) * 2);
    points.push(probe.pos.x);
    points.push(probe.pos.y);

    // Coarser than the chart polyline; also sample at each handoff so maneuvers
    // never straddle two orders. The stop index applies to the outgoing interval.
    let mut samples = Vec::new();
    if !nav.route.is_empty() {
        samples.reserve(total_steps / 15 + nav.route.len() + 2);
        samples.push(RouteSample {
            elapsed: 0.0,
            fuel,
            stop: 0,
            vx: ship.vel.x,
            vy: ship.vel.y,
        });
    }

    let mut t = start_time;
    let mut elapsed = 0.0;

    let started_locked = matches!(nav.mode, NavMode::Orbiting | NavMode::Following);
    let mut locked_elapsed = 0.0;

    for step in 0..total_steps {
        let out = step_ship_physics_known(
            &mut probe,
            &mut probe_nav,
            probe_fuel,
            fuel_eff_mult,
            solar_refuel_mult,
            &mut probe_star_ramp,
            wormhole_stabilized,
            galaxy,
            t,
            sub_dt,
            targets,
            None,
            visible_blackholes,
            elapsed,
        );
        total_spent += out.fuel_spent;
        probe_fuel = (probe_fuel - out.fuel_spent + out.fuel_refilled).clamp(0.0, fuel_cap);
        if probe_fuel <= 0.01 && probe.thrust.len_sq() > 1e-4 {
            runs_out = true;
        }
        if out.advance_stop && !probe_nav.route.is_empty() {
            probe_nav.route.remove(0);
            if probe_nav.route.is_empty() {
                probe_nav.enter_manual();
                probe.thrust = Vec2::ZERO;
            } else {
                probe_nav.enter_autopilot();
            }
        }
        t += sub_dt;
        elapsed += sub_dt;

        if !samples.is_empty() && ((step + 1) % 15 == 0 || out.advance_stop) {
            samples.push(RouteSample {
                elapsed,
                fuel: probe_fuel,
                stop: (nav.route.len() - probe_nav.route.len()) as u32,
                vx: probe.vel.x,
                vy: probe.vel.y,
            });
        }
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

    if samples.last().is_some_and(|s| s.elapsed < elapsed) {
        samples.push(RouteSample {
            elapsed,
            fuel: probe_fuel,
            stop: (nav.route.len() - probe_nav.route.len()) as u32,
            vx: probe.vel.x,
            vy: probe.vel.y,
        });
    }
    RoutePreview {
        samples,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::{
        DeathWalls, GateStatus, PlanetKind, StarSpatialGrid, StarStyle, WarpGate, WALL_MIN_HALF,
    };

    fn system() -> Galaxy {
        let stars = vec![Star {
            id: 0,
            name: String::new(),
            pos: Vec2::ZERO,
            radius: 90.0,
            mu: 1_200_000.0,
            style: StarStyle::Gold,
            is_pulsar: false,
            exposure_radius: 0.0,
            seed: 0,
            planet_start: 0,
            planet_count: 0,
        }];
        let star_grid = StarSpatialGrid::build(&stars, 5600.0);
        Galaxy {
            seed: 0,
            map_half_size: 5600.0,
            wall_min_half: WALL_MIN_HALF,
            stars,
            planets: Vec::new(),
            gates: Vec::new(),
            wormholes: Vec::new(),
            dust_clouds: Vec::new(),
            special_projects: Vec::new(),
            walls: DeathWalls::default(),
            spawn_star_ids: Vec::new(),
            star_grid,
        }
    }

    fn torpedo(pos: Vec2, vel: Vec2) -> Torpedo {
        Torpedo { id: 1, owner: 0, pos, vel, lifetime: crate::combat::TORPEDO_LIFETIME }
    }

    #[test]
    fn torpedo_curves_in_stellar_gravity_and_detonates_at_the_surface() {
        let galaxy = system();
        let mut t = torpedo(Vec2::new(200.0, 0.0), Vec2::new(0.0, 120.0));
        assert!(!step_torpedo(&mut t, &galaxy, 0.0, SIM_DT, &[], std::iter::empty()));
        assert_eq!(t.vel, Vec2::new(-0.5, 120.0));
        assert!(t.pos.x < 200.0);
        // Sweep across the whole star in one step; detonate at entry, not exit.
        let mut t = torpedo(Vec2::new(100.0, 0.0), Vec2::new(-240.0, 0.0));
        assert!(step_torpedo(&mut t, &galaxy, 0.0, 1.0, &[], std::iter::empty()));
        assert!((t.pos.x - galaxy.stars[0].radius).abs() < 1e-9);
    }

    #[test]
    fn torpedo_feels_planet_gravity_and_hits_a_moving_planet() {
        let mut galaxy = system();
        galaxy.stars[0].planet_count = 1;
        galaxy.planets.push(Planet {
            id: 0, star_id: 0, name: String::new(), kind: PlanetKind::Rocky,
            radius: 20.0, mu: 20_000.0, orbit_range: 350.0, orbit_phase: 0.0,
            orbit_speed: 70.0, orbit_rate: 0.2, seed: 0,
        });
        let mut t = torpedo(Vec2::new(350.0, 40.0), Vec2::new(10.0, 0.0));
        assert!(!step_torpedo(&mut t, &galaxy, 0.0, SIM_DT, &[], std::iter::empty()));
        assert!(t.vel.y < -12.5 * SIM_DT);
        // Tangential shot misses a stationary planet, but the orbit crosses its path.
        let mut t = torpedo(Vec2::new(350.0, 21.0), Vec2::new(10.0, 0.0));
        assert!(step_torpedo(&mut t, &galaxy, 0.0, SIM_DT, &[], std::iter::empty()));
        assert!(t.pos.y > 20.0);
    }

    #[test]
    fn torpedo_is_pulled_into_a_blackhole_instead_of_bouncing() {
        let galaxy = system();
        let bh = MiniBlackhole {
            id: 2, owner: 0, pos: Vec2::new(3000.0, 0.0), radius: 28.0,
            mu: 1_638_000.0, remaining: 4.0, max_lifetime: 4.0,
        };
        let mut t = torpedo(bh.pos + Vec2::new(30.0, 0.0), Vec2::new(-60.0, 0.0));
        assert!(!step_torpedo(&mut t, &galaxy, 0.0, SIM_DT, &[bh], std::iter::empty()));
        assert!(t.vel.x < -60.0);
        assert!(step_torpedo(&mut t, &galaxy, SIM_DT, SIM_DT, &[bh], std::iter::empty()));
        assert!((t.pos.dist(bh.pos) - bh.radius).abs() < 1e-9);
    }

    fn ship(pos: Vec2, vel: Vec2) -> ShipPhysics {
        ShipPhysics {
            pos,
            vel,
            thrust: Vec2::ZERO,
            heading: 0.0,
            engine_power: 0.0,
            gravity: Vec2::ZERO,
            drive_penalty: Vec2::ZERO,
            net_accel: Vec2::ZERO,
            alive: true,
            extracted: false,
            death_reason: None,
            wormhole_cooldown: 0.0,
        }
    }

    #[test]
    fn final_waypoint_flies_through_at_cruise_speed() {
        let galaxy = system();
        let mut ship = ship(Vec2::new(4000.0, 0.0), Vec2::new(100.0, 0.0));
        let mut nav = ShipNav {
            cruise_speed: 100.0,
            route: vec![RouteStop::Waypoint { x: 4090.0, y: 0.0 }],
            ..ShipNav::default()
        };
        nav.enter_autopilot();
        let mut ramp = HarvestRamp::default();
        for step in 0..60 {
            let out = step_ship_physics(
                &mut ship, &mut nav, 120.0, 1.0, 1.0, &mut ramp, false, &galaxy,
                step as f64 * SIM_DT, SIM_DT, None, &[],
            );
            assert!(ship.vel.x > 99.9);
            if out.advance_stop {
                assert!(!nav.orbit_captured);
                return;
            }
        }
        panic!("waypoint not consumed");
    }

    #[test]
    fn intermediate_star_cannot_capture_even_in_a_circular_orbit() {
        let galaxy = system();
        let star = &galaxy.stars[0];
        let radius = 205.0;
        let mut ship = ship(star.pos + Vec2::new(radius, 0.0), Vec2::new(0.0, (star.mu / radius).sqrt()));
        let mut nav = ShipNav {
            route: vec![
                RouteStop::OrbitStar { star_id: 0, radius, direction: 1 },
                RouteStop::Waypoint { x: 700.0, y: 50.0 },
            ],
            ..ShipNav::default()
        };
        nav.enter_autopilot();
        let mut ramp = HarvestRamp::default();
        let out = step_ship_physics(
            &mut ship, &mut nav, 120.0, 1.0, 1.0, &mut ramp, false, &galaxy, 0.0, SIM_DT, None, &[],
        );
        assert!(out.advance_stop);
        assert!(nav.lock.is_none());
    }

    #[test]
    fn autopilot_reaches_gate_behind_star() {
        let mut galaxy = system();
        let gate_pos = Vec2::new(-700.0, 0.0);
        galaxy.gates.push(WarpGate {
            id: 0,
            name: String::new(),
            pos: gate_pos,
            status: GateStatus::Active { closes_at_tick: 1800 },
        });
        let mut ship = ship(Vec2::new(650.0, 0.0), Vec2::new(-95.0, 0.0));
        let mut nav = ShipNav {
            cruise_speed: 88.0,
            route: vec![RouteStop::DockGate { gate_id: 0 }],
            ..ShipNav::default()
        };
        nav.enter_autopilot();
        let mut fuel = 120.0;
        let mut ramp = HarvestRamp::default();
        for step in 0..2700 {
            let out = step_ship_physics(
                &mut ship,
                &mut nav,
                fuel,
                1.0,
                1.0,
                &mut ramp,
                false,
                &galaxy,
                step as f64 * SIM_DT,
                SIM_DT,
                None,
                &[],
            );
            assert!(!out.star_impact);
            fuel = (fuel - out.fuel_spent + out.fuel_refilled).min(120.0);
            if ship.pos.dist(gate_pos) < crate::world::GATE_EXTRACT_RADIUS {
                return;
            }
        }
        panic!("Autopilot did not reach the gate; stopped at {:?}", ship.pos);
    }

    #[test]
    fn pilot_rollout_does_not_use_unsurveyed_planet_gravity_or_collision() {
        let mut galaxy = system();
        galaxy.stars[0].planet_count = 1;
        galaxy.planets.push(Planet {
            id: 0,
            star_id: 0,
            name: String::new(),
            kind: PlanetKind::Rocky,
            radius: 20.0,
            mu: 20_000.0,
            orbit_range: 350.0,
            orbit_phase: 0.0,
            orbit_speed: 0.0,
            orbit_rate: 0.0,
            seed: 0,
        });
        let initial = ship(Vec2::new(380.0, 0.0), Vec2::new(-120.0, 0.0));
        let mut surveyed = initial;
        let mut unsurveyed = initial;
        let mut nav = ShipNav::default();
        let mut ramp1 = HarvestRamp::default();
        let known = step_ship_physics_known(
            &mut surveyed,
            &mut nav,
            0.0,
            1.0,
            1.0,
            &mut ramp1,
            false,
            &galaxy,
            0.0,
            0.2,
            None,
            Some(&[true]),
            &[],
            0.0,
        );
        let mut ramp2 = HarvestRamp::default();
        let hidden = step_ship_physics_known(
            &mut unsurveyed,
            &mut nav,
            0.0,
            1.0,
            1.0,
            &mut ramp2,
            false,
            &galaxy,
            0.0,
            0.2,
            None,
            Some(&[false]),
            &[],
            0.0,
        );
        assert!(known.planet_impact_damage > 0.0);
        // Planet collision damage was reduced by 80% (3.6 + 0.09 * v instead of 18 + 0.45 * v).
        assert!(
            known.planet_impact_damage < 20.0,
            "expected low planet collision damage after 80% reduction, got {}",
            known.planet_impact_damage
        );
        assert_eq!(hidden.planet_impact_damage, 0.0);
        let star_gravity = -galaxy.stars[0].mu / initial.pos.len_sq();
        assert!((unsurveyed.vel.x - (initial.vel.x + 0.2 * star_gravity)).abs() < 1e-10);
    }
}
