use crate::catalog::{
    BlueprintId, FacilityKind, ResourceKind, SpecialProjectKind, SpecialProjectQueue, TechId,
};
use crate::combat::{DebrisField, MiniBlackhole, SalvageItem, SalvageItemKind};
use crate::engine::BIOMASS_PER_ACTIVE_POP_SEC;
use crate::math::{Rng, Vec2};
use crate::npc::{NonCivEntity, NonCivId, GUARDIAN_AGGRO_RADIUS};
use crate::physics::{
    default_planet_orbit, default_star_orbit, shortest_path_with_wormholes, DynamicTargets,
    SafetyForecast, SHIP_RADIUS, SIM_DT,
};
use crate::protocol::Command;
use crate::ship::{
    AiPersonality, FacilityMode, FacilitySlot, NavMode, OrbitFollowLock, RouteStop,
    ShipCombat, ShipEconomy, ShipHull, ShipId, ShipIntel, ShipMeta, ShipNav, ShipPhysics, ShipTech,
};
use crate::world::{
    Galaxy, GateStatus, PlanetKind, ProjectHost, GATE_ACTIVATE_TIME, GATE_DOCK_RADIUS,
    GATE_EXTRACT_RADIUS, WALL_DPS, WALL_GRACE_TIME, WORMHOLE_VISION_DISTANCE_FACTOR,
};

mod tactics;
use tactics::{Contacts, Mission, Plan, Rival};

/// Homogeneous AI decision engine: inspects ONLY what the AI ship itself can observe
/// (strict Lv1/Lv2 Fog of War + cosmic dust clouds + pulsar exposure) and emits the exact
/// same `Command`s as a human player.
pub struct AiContext<'a> {
    pub ship_id: ShipId,
    pub personality: AiPersonality,
    pub time: f64,
    pub galaxy: &'a Galaxy,
    pub metas: &'a [ShipMeta],
    pub physics: &'a [ShipPhysics],
    pub hulls: &'a [ShipHull],
    pub economies: &'a [ShipEconomy],
    pub techs: &'a [ShipTech],
    pub navs: &'a [ShipNav],
    pub combats: &'a [ShipCombat],
    pub intels: &'a [ShipIntel],
    pub entities: &'a [NonCivEntity],
    pub debris: &'a [DebrisField],
    pub visible_blackholes: &'a [MiniBlackhole],
}

fn next_research(tech: &ShipTech, goal: TechId) -> Option<TechId> {
    if tech.has(goal) || !goal.spec().researchable {
        return None;
    }
    let spec = goal.spec();
    for parent in [spec.prereq_a, spec.prereq_b].into_iter().flatten() {
        if let Some(project) = next_research(tech, parent) {
            return Some(project);
        }
    }
    Some(goal)
}

fn tech_priority(personality: AiPersonality) -> &'static [TechId] {
    match personality {
        AiPersonality::Warlord => &[
            TechId::IonInjectors,
            TechId::RailBallistics,
            TechId::CompositeHull,
            TechId::PhaseFolding,
            TechId::WormholeStabilization,
            TechId::SingularityForge,
            TechId::SwarmGuidance,
            TechId::SolarCollectors,
        ],
        AiPersonality::Archivist => &[
            TechId::WidebandSensors,
            TechId::DeepScanArray,
            TechId::AncientCipher,
            TechId::WormholeStabilization,
            TechId::QuantumOptics,
            TechId::CompositeHull,
            TechId::RailBallistics,
            TechId::PhaseFolding,
            TechId::SolarCollectors,
        ],
        AiPersonality::Nomad => &[
            TechId::ClosedLoopBio,
            TechId::WidebandSensors,
            TechId::WormholeStabilization,
            TechId::IonInjectors,
            TechId::PhaseFolding,
            TechId::SwarmGuidance,
            TechId::CompositeHull,
            TechId::DeepScanArray,
            TechId::SolarCollectors,
        ],
        AiPersonality::Sentinel => &[
            TechId::CoreDrills,
            TechId::CompositeHull,
            TechId::ProximityTorpedoes,
            TechId::RailBallistics,
            TechId::PhaseFolding,
            TechId::SingularityForge,
            TechId::WidebandSensors,
            TechId::SolarCollectors,
        ],
        AiPersonality::Fabricator => &[
            TechId::CoreDrills,
            TechId::CompositeHull,
            TechId::RailBallistics,
            TechId::ProximityTorpedoes,
            TechId::PhaseFolding,
            TechId::SingularityForge,
            TechId::SolarCollectors,
            TechId::WidebandSensors,
        ],
        AiPersonality::Opportunist => &[
            TechId::WidebandSensors,
            TechId::DeepScanArray,
            TechId::WormholeStabilization,
            TechId::IonInjectors,
            TechId::PhaseFolding,
            TechId::RailBallistics,
            TechId::CompositeHull,
            TechId::AncientCipher,
            TechId::SolarCollectors,
        ],
    }
}

fn personality_targets(
    personality: AiPersonality,
) -> &'static [(FacilityKind, usize, BlueprintId, BlueprintId)] {
    // 6-slot hulls: each personality focuses on a tight, distinct loadout.
    match personality {
        AiPersonality::Warlord => &[
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 1, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::BlackholeGenerator, 1, BlueprintId::SingularityGenerator, BlueprintId::SingularityGenerator),
            (FacilityKind::Research, 1, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Archivist => &[
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Artillery, 1, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 1, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
        ],
        AiPersonality::Nomad => &[
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Artillery, 1, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Research, 1, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Sentinel => &[
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::TorpedoLauncher, 1, BlueprintId::TorpedoLauncher, BlueprintId::TorpedoLauncher),
            (FacilityKind::Drones, 1, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::BlackholeGenerator, 1, BlueprintId::SingularityGenerator, BlueprintId::SingularityGenerator),
            (FacilityKind::Research, 1, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Fabricator => &[
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 1, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::BlackholeGenerator, 1, BlueprintId::SingularityGenerator, BlueprintId::SingularityGenerator),
            (FacilityKind::Research, 1, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Opportunist => &[
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Artillery, 1, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 1, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
        ],
    }
}

/// Evaluate combat readiness against formidable non-civ gate guardians.
/// Returns `(power_score, longest_direct_weapon_range)`, including powered-down mounts.
fn combat_readiness(econ: &ShipEconomy, hull: &ShipHull) -> (f64, f64) {
    let mut weapon_score = 0.0;
    let mut range = 0.0f64;
    let mut has_repair = false;
    let mut has_torpedo = false;
    let mut has_bh = false;
    let has_ammo = econ.resources.mineral >= 6.0;
    for slot in &econ.slots {
        if let FacilitySlot::Active { module, .. } = slot {
            let spec = module.blueprint.spec();
            match spec.kind {
                FacilityKind::Artillery => {
                    let ammo_mult = if has_ammo { 1.0 } else { 0.2 };
                    weapon_score += ammo_mult
                        * if spec.tier >= 2 { 2.1 } else { 1.1 };
                    if has_ammo {
                        if let Some(w) = spec.weapon {
                            range = range.max(w.range);
                        }
                    }
                }
                FacilityKind::Drones => {
                    weapon_score += if spec.tier >= 2 { 1.5 } else { 0.8 };
                    if let Some(w) = spec.weapon {
                        range = range.max(w.range);
                    }
                }
                FacilityKind::Repair => has_repair = has_ammo,
                FacilityKind::TorpedoLauncher => has_torpedo = true,
                FacilityKind::BlackholeGenerator => has_bh = true,
                _ => {}
            }
        }
    }
    if has_repair {
        weapon_score += 1.2;
    }
    if has_torpedo {
        weapon_score += 0.8;
    }
    if has_bh {
        weapon_score += 0.9;
    }
    let hp_factor = (hull.hp / 180.0).min(1.6);
    (weapon_score * hp_factor, range)
}

/// Visible hostile non-civ entity summary observed through strict Lv1 FoW.
#[derive(Clone, Copy, Default)]
struct VisibleEntity {
    id: NonCivId,
    phys_dist: f64,
    pos: Vec2,
    vel: Vec2,
    hp: f64,
    anchor_gate_id: Option<u8>,
}

fn desired_blueprint(
    personality: AiPersonality,
    econ: &ShipEconomy,
    tech: &ShipTech,
    hull_damaged: bool,
) -> Option<BlueprintId> {
    let count_kind = |kind: FacilityKind| -> usize {
        let equipped = econ
            .slots
            .iter()
            .filter(|s| match s {
                FacilitySlot::Active { module, .. }
                | FacilitySlot::Equipping { module, .. }
                | FacilitySlot::Unequipping { module, .. } => {
                    module.blueprint.spec().kind == kind
                }
                FacilitySlot::Empty => false,
            })
            .count();
        let inv = econ
            .inventory
            .iter()
            .filter(|m| m.blueprint.spec().kind == kind)
            .count();
        equipped + inv
    };

    // Build a Repair Bay immediately if damaged and unlocked!
    if hull_damaged
        && count_kind(FacilityKind::Repair) == 0
        && tech.blueprint_unlocked(BlueprintId::RepairBay)
    {
        return Some(BlueprintId::RepairBay);
    }

    for &(kind, want, t2, t1) in personality_targets(personality) {
        if count_kind(kind) < want {
            if tech.blueprint_unlocked(t2) {
                return Some(t2);
            }
            if tech.blueprint_unlocked(t1) {
                return Some(t1);
            }
        }
    }

    None
}

fn module_priority_score(bp: BlueprintId, personality: AiPersonality) -> i32 {
    let spec = bp.spec();
    let base = i32::from(spec.tier) * 20;
    let role_bonus = match (personality, spec.kind) {
        (_, FacilityKind::Teleporter) => 35,
        (_, FacilityKind::BlackholeGenerator) => 34,
        (_, FacilityKind::Repair) => 26,
        (AiPersonality::Warlord, FacilityKind::Artillery | FacilityKind::Drones) => 24,
        (AiPersonality::Archivist, FacilityKind::Research) => 28,
        (AiPersonality::Fabricator, FacilityKind::Artillery) => 22,
        (AiPersonality::Sentinel, FacilityKind::TorpedoLauncher | FacilityKind::Artillery) => 25,
        (AiPersonality::Nomad, FacilityKind::Drones) => 22,
        (AiPersonality::Opportunist, FacilityKind::Research | FacilityKind::Drones) => 22,
        _ => 12,
    };
    base + role_bonus
}

fn arrival_clearance(ctx: &AiContext<'_>, pos: Vec2, travel_time: f64) -> f64 {
    let mut walls = ctx.galaxy.walls;
    let closing_time = (travel_time - (WALL_GRACE_TIME - ctx.time).max(0.0)).max(0.0);
    walls.step(ctx.time + travel_time, closing_time, ctx.galaxy.wall_min_half);
    walls.distance_to_nearest(pos)
}

/// Estimate total wall DPS damage if flying straight from `ship_pos` to `target` over `travel_time`
/// plus remaining at `target` for `hold_time`.
fn estimate_wall_damage(
    ctx: &AiContext<'_>,
    ship_pos: Vec2,
    target: Vec2,
    travel_time: f64,
    hold_time: f64,
) -> f64 {
    let total = (travel_time + hold_time).max(0.1);
    let samples = 6usize;
    let dt = total / samples as f64;
    let mut dmg = 0.0;
    for s in 1..=samples {
        let t = s as f64 * dt;
        let frac = if travel_time > 0.05 {
            (t / travel_time).min(1.0)
        } else {
            1.0
        };
        let p = ship_pos + (target - ship_pos) * frac;
        if arrival_clearance(ctx, p, t) < 0.0 {
            dmg += WALL_DPS * dt;
        }
    }
    dmg
}

/// Estimate total wall DPS damage along a direct or wormhole-routed path from `ship_pos`
/// to `target`, plus remaining at `target` for `hold_time`.
fn estimate_wall_damage_routed(
    ctx: &AiContext<'_>,
    ship_pos: Vec2,
    target: Vec2,
    cruise: f64,
    hold_time: f64,
    wh_travel: bool,
) -> f64 {
    let eff_speed = (cruise * 0.82).max(20.0);
    if wh_travel {
        if let (_, Some(entry_id)) = shortest_path_with_wormholes(ship_pos, target, ctx.galaxy, true) {
            if let Some(entry) = ctx.galaxy.wormholes.get(entry_id as usize) {
                if let Some(exit) = ctx.galaxy.wormholes.get(entry.partner_id as usize) {
                    let leg1_t = ship_pos.dist(entry.pos) / eff_speed + 2.0;
                    let leg2_t = exit.pos.dist(target) / eff_speed + 2.0;
                    let sample_leg = |from: Vec2, to: Vec2, t_start: f64, dur: f64| -> f64 {
                        let samples = 4usize;
                        let dt = dur.max(0.1) / samples as f64;
                        let mut d = 0.0;
                        for s in 1..=samples {
                            let frac = s as f64 / samples as f64;
                            let p = from + (to - from) * frac;
                            if arrival_clearance(ctx, p, t_start + s as f64 * dt) < 0.0 {
                                d += WALL_DPS * dt;
                            }
                        }
                        d
                    };
                    let mut dmg = sample_leg(ship_pos, entry.pos, 0.0, leg1_t)
                        + sample_leg(exit.pos, target, leg1_t, leg2_t);
                    if hold_time > 0.05 {
                        dmg += sample_leg(target, target, leg1_t + leg2_t, hold_time);
                    }
                    return dmg;
                }
            }
        }
    }
    let travel_time = ship_pos.dist(target) / eff_speed + 4.0;
    estimate_wall_damage(ctx, ship_pos, target, travel_time, hold_time)
}

/// Find a nearby wormhole that provides a clean tactical escape from Death Walls or a pursuer.
fn pick_escape_wormhole(
    ctx: &AiContext<'_>,
    cruise: f64,
    threat_pos: Option<Vec2>,
    max_entry_dist: f64,
) -> Option<RouteStop> {
    let i = ctx.ship_id as usize;
    if !ctx.techs[i].has_wormhole_travel() || ctx.galaxy.wormholes.is_empty() {
        return None;
    }
    let ship = ctx.physics[i];
    let cur_clearance = arrival_clearance(ctx, ship.pos, 4.0);
    let mut best: Option<(f64, u16)> = None;

    for wh in &ctx.galaxy.wormholes {
        let Some(exit) = ctx.galaxy.wormholes.get(wh.partner_id as usize) else {
            continue;
        };
        let entry_dist = ship.pos.dist(wh.pos);
        if entry_dist > max_entry_dist {
            continue;
        }
        let entry_eta = entry_dist / (cruise * 0.85).max(20.0) + 2.0;
        let exit_clearance = arrival_clearance(ctx, exit.pos, entry_eta + 12.0);
        if exit_clearance < 260.0 {
            continue;
        }
        if let Some(threat) = threat_pos {
            // Combat escape: exit must put plenty of distance between us and the pursuer,
            // and we must reach the entrance before the pursuer cuts us off.
            if exit.pos.dist(threat) < 1300.0 {
                continue;
            }
            if threat.dist(wh.pos) < entry_dist * 0.85 {
                continue;
            }
        } else {
            // Wall emergency escape: exit must be much deeper inside safe space than current pos.
            if exit_clearance < cur_clearance + 450.0 {
                continue;
            }
        }
        let score = entry_dist - exit_clearance * 0.15;
        if best.is_none_or(|(b, _)| score < b) {
            best = Some((score, wh.id));
        }
    }
    best.map(|(_, wormhole_id)| RouteStop::EnterWormhole { wormhole_id })
}

/// For AIs with Deep Scan Array, pick a safe vantage near a wormhole entrance to scan
/// unknown Warp Gates or unsurveyed systems on the paired side at 80% remaining range.
fn pick_wormhole_recon_stop(
    ctx: &AiContext<'_>,
    cruise: f64,
    upkeep: f64,
) -> Option<RouteStop> {
    let i = ctx.ship_id as usize;
    if !ctx.techs[i].has_wormhole_vision() || ctx.galaxy.wormholes.is_empty() {
        return None;
    }
    let ship = ctx.physics[i];
    let econ = &ctx.economies[i];
    let intel = &ctx.intels[i];
    let lv1_cross_max = (intel.sensor_range - 200.0).max(0.0) * WORMHOLE_VISION_DISTANCE_FACTOR;
    let lv2_cross_max = (intel.sensor_range_lv2 - 200.0).max(0.0) * WORMHOLE_VISION_DISTANCE_FACTOR;

    let mut best: Option<(f64, Vec2)> = None;
    for entry in &ctx.galaxy.wormholes {
        let Some(exit) = ctx.galaxy.wormholes.get(entry.partner_id as usize) else {
            continue;
        };
        let dist = ship.pos.dist(entry.pos);
        // Only detour to a reasonably nearby entrance that we aren't already scanning through.
        if dist < 260.0 || dist > 2200.0 {
            continue;
        }
        let travel = dist / (cruise * 0.82) + 4.0;
        if arrival_clearance(ctx, entry.pos, travel + 14.0) < 340.0 {
            continue;
        }
        if econ.resources.fuel < 26.0 + upkeep * travel {
            continue;
        }

        // Check if peeking through `entry -> exit` would reveal an unseen Warp Gate or unsurveyed star.
        let reveals_gate = ctx.galaxy.gates.iter().any(|g| {
            !is_lv1_visible(ctx, ship.pos, g.pos)
                && exit.pos.dist_sq(g.pos) <= lv1_cross_max * lv1_cross_max
        });
        let reveals_star = ctx.galaxy.stars.iter().any(|s| {
            !s.is_pulsar
                && !intel.discovered_stars.get(s.id as usize).copied().unwrap_or(false)
                && exit.pos.dist_sq(s.pos) <= lv2_cross_max * lv2_cross_max
        });
        if !reveals_gate && !reveals_star {
            continue;
        }
        let priority_bias = if reveals_gate { 0.6 } else { 1.0 };
        let score = dist * priority_bias;
        if best.is_none_or(|(b, _)| score < b) {
            // Stop slightly outside the wormhole rim so we scan across without accidentally jumping.
            let standoff_dir = (ship.pos - entry.pos).normalized_or_zero();
            let standoff = if standoff_dir.len_sq() < 0.1 {
                Vec2::new(1.0, 0.0)
            } else {
                standoff_dir
            };
            best = Some((score, entry.pos + standoff * (entry.radius + 140.0)));
        }
    }
    best.map(|(_, pt)| RouteStop::Waypoint { x: pt.x, y: pt.y })
}

fn same_destination(a: RouteStop, b: RouteStop) -> bool {
    match (a, b) {
        (
            RouteStop::OrbitStar { star_id: a, radius: ar, .. },
            RouteStop::OrbitStar { star_id: b, radius: br, .. },
        ) => a == b && (ar - br).abs() < 35.0,
        (RouteStop::OrbitPlanet { planet_id: a, .. }, RouteStop::OrbitPlanet { planet_id: b, .. }) => {
            a == b
        }
        (RouteStop::DockGate { gate_id: a }, RouteStop::DockGate { gate_id: b }) => a == b,
        (RouteStop::FollowShip { target_id: a, .. }, RouteStop::FollowShip { target_id: b, .. }) => {
            a == b
        }
        (RouteStop::LootDebris { debris_id: a }, RouteStop::LootDebris { debris_id: b }) => a == b,
        (
            RouteStop::EnterWormhole { wormhole_id: a },
            RouteStop::EnterWormhole { wormhole_id: b },
        ) => a == b,
        (RouteStop::Waypoint { x: ax, y: ay }, RouteStop::Waypoint { x: bx, y: by }) => {
            crate::math::hypot(ax - bx, ay - by) < 280.0
        }
        _ => false,
    }
}

fn is_lv1_visible(ctx: &AiContext<'_>, ship_pos: Vec2, target: Vec2) -> bool {
    let idx = ctx.ship_id as usize;
    let sensor = ctx.intels[idx].sensor_range;
    let wh_vis = ctx.techs[idx].has_wormhole_vision();
    ctx.galaxy.can_see_lv1_ex(ship_pos, target, sensor, wh_vis)
        || ctx.galaxy.is_pulsar_exposed(target)
}

fn is_orbiting_host(ctx: &AiContext<'_>, host: ProjectHost) -> bool {
    let i = ctx.ship_id as usize;
    let pos = ctx.physics[i].pos;
    match host {
        ProjectHost::Star { star_id } => {
            if matches!(
                ctx.navs[i].lock,
                Some(OrbitFollowLock::OrbitStar { star_id: s, .. }) if s == star_id
            ) {
                return true;
            }
            let star = &ctx.galaxy.stars[star_id as usize];
            let r = star.radius + 360.0;
            pos.dist_sq(star.pos) <= r * r
        }
        ProjectHost::Planet { planet_id } => {
            if matches!(
                ctx.navs[i].lock,
                Some(OrbitFollowLock::OrbitPlanet { planet_id: p, .. }) if p == planet_id
            ) {
                return true;
            }
            let planet = &ctx.galaxy.planets[planet_id as usize];
            let star = &ctx.galaxy.stars[planet.star_id as usize];
            let p_pos = planet.position_at(star.pos, ctx.time);
            let z = planet.extract_distance();
            pos.dist_sq(p_pos) <= z * z
        }
    }
}

fn find_ready_ability(
    econ: &ShipEconomy,
    combat: &ShipCombat,
    kind: FacilityKind,
) -> Option<(usize, crate::catalog::AbilityStats)> {
    let (slot, bp) = combat.ready_slot(econ, kind)?;
    let ability = bp.spec().ability?;
    (econ.resources.fuel >= ability.fuel_cost).then_some((slot, ability))
}

fn safe_blink_point(ctx: &AiContext<'_>, desired: Vec2, origin: Vec2, max_range: f64) -> Option<Vec2> {
    let raw = desired - origin;
    if raw.len_sq() < 16.0 {
        return None;
    }
    let candidate = origin + raw.clamped_len(max_range);
    let inside_star = ctx.galaxy.stars.iter().any(|s| {
        let safe = s.radius + SHIP_RADIUS + 26.0;
        s.pos.dist_sq(candidate) < safe * safe
    });
    (!inside_star).then_some(candidate)
}

fn has_installed_facility(econ: &ShipEconomy, kind: FacilityKind) -> bool {
    econ.slots.iter().any(|s| match s {
        FacilitySlot::Active { module, .. } => module.blueprint.spec().kind == kind,
        _ => false,
    })
}

fn pick_best_special_project(
    ctx: &AiContext<'_>,
    cruise: f64,
    upkeep: f64,
    only_gate_cipher: bool,
) -> Option<(u32, ProjectHost, RouteStop, bool)> {
    let i = ctx.ship_id as usize;
    let ship = ctx.physics[i];
    let econ = &ctx.economies[i];
    let tech = &ctx.techs[i];
    let intel = &ctx.intels[i];
    let wh_travel = tech.has_wormhole_travel();
    let needs_gate_key = !tech.has(TechId::WarpGateActivation);
    let has_labs = has_installed_facility(econ, FacilityKind::Research);

    let desire_range = match ctx.personality {
        AiPersonality::Archivist | AiPersonality::Fabricator => 5200.0,
        AiPersonality::Nomad | AiPersonality::Opportunist => 4600.0,
        AiPersonality::Warlord | AiPersonality::Sentinel => 4000.0,
    };

    let mut best: Option<(f64, u32, ProjectHost, RouteStop, bool)> = None;
    for sp in &ctx.galaxy.special_projects {
        if sp.completed {
            continue;
        }
        let is_cipher = sp.kind == SpecialProjectKind::GateCipher;
        if (only_gate_cipher && !is_cipher) || (is_cipher && !needs_gate_key) {
            continue;
        }
        let discovered = match sp.host {
            ProjectHost::Star { star_id } => {
                ctx.galaxy.stars[star_id as usize].is_pulsar
                    || intel.discovered_stars.get(star_id as usize).copied().unwrap_or(false)
            }
            ProjectHost::Planet { planet_id } => {
                intel.discovered_planets.get(planet_id as usize).copied().unwrap_or(false)
            }
        };
        if !discovered {
            continue;
        }
        let spec = sp.kind.spec();
        if spec.queue == SpecialProjectQueue::Research && !has_labs {
            continue;
        }
        let is_active = econ.active_special_project == Some(sp.id);
        let progress = sp.progress_by_ship.get(i).copied().unwrap_or(0.0);
        let remaining_frac = ((spec.work_required - progress) / spec.work_required.max(1.0)).clamp(0.0, 1.0);
        let host_pos = ctx.galaxy.project_host_position(sp.host, ctx.time);
        let (dist, _) = shortest_path_with_wormholes(ship.pos, host_pos, ctx.galaxy, wh_travel);
        let effective_range = if is_cipher {
            // Gate Cipher projects are essential to unlock gate activation: pursue across the galaxy!
            ctx.galaxy.map_half_size * 2.8
        } else if progress > 1.0 {
            desire_range * 1.4
        } else {
            desire_range
        };
        if dist > effective_range && !is_active {
            continue;
        }
        let travel = if is_active && is_orbiting_host(ctx, sp.host) {
            0.0
        } else {
            dist / (cruise * 0.82) + 4.0
        };
        let wall_margin = if is_active {
            160.0
        } else if matches!(sp.host, ProjectHost::Planet { .. }) {
            250.0
        } else {
            210.0
        };
        let hold_margin = (remaining_frac * if is_cipher { 22.0 } else { 18.0 } + 4.0).max(4.0);
        if arrival_clearance(ctx, host_pos, travel + hold_margin) < wall_margin {
            continue;
        }
        // Star hosts refuel the ship on arrival; active projects need minimal reserve to finish.
        let is_star_host = matches!(sp.host, ProjectHost::Star { .. });
        let min_fuel = if is_active {
            5.0
        } else if is_star_host {
            10.0 + upkeep * travel * 0.65
        } else {
            15.0 + upkeep * travel * 0.85
        };
        if econ.resources.fuel < min_fuel {
            continue;
        }

        // Priority scoring: Gate Ciphers heavily outrank ordinary anomalies when we lack the key,
        // and any in-progress / partially worked special project is strongly favored to finish.
        let mut score = dist.max(120.0);
        if is_cipher {
            score *= 0.18;
            if !is_active && progress == 0.0 && tactics::occupied(ctx, host_pos) {
                match ctx.personality {
                    AiPersonality::Nomad if !is_orbiting_host(ctx, sp.host) => continue,
                    AiPersonality::Warlord => score *= 0.65,
                    AiPersonality::Archivist | AiPersonality::Fabricator => score *= 1.6,
                    _ => {}
                }
            }
        }
        if is_active {
            score *= 0.12;
        } else if progress > 1.0 {
            score *= 0.35 + 0.35 * remaining_frac;
        }
        if ctx.personality == AiPersonality::Archivist && spec.queue == SpecialProjectQueue::Research
        {
            score *= 0.7;
        }
        if ctx.personality == AiPersonality::Fabricator
            && spec.queue == SpecialProjectQueue::Manufacture
        {
            score *= 0.7;
        }

        let stop = match sp.host {
            ProjectHost::Star { star_id } => {
                let s = &ctx.galaxy.stars[star_id as usize];
                let (radius, direction) = default_star_orbit(&ship, s.pos, s.radius);
                RouteStop::OrbitStar {
                    star_id,
                    radius: radius.min(s.radius + 260.0),
                    direction,
                }
            }
            ProjectHost::Planet { planet_id } => {
                let p = &ctx.galaxy.planets[planet_id as usize];
                let s = &ctx.galaxy.stars[p.star_id as usize];
                let p_pos = p.position_at(s.pos, ctx.time);
                let (radius, direction) =
                    default_planet_orbit(ship.pos, ship.vel, p_pos, p.velocity_at(ctx.time), p.radius);
                RouteStop::OrbitPlanet {
                    planet_id,
                    radius,
                    direction,
                }
            }
        };

        if best.as_ref().is_none_or(|(b, _, _, _, _)| score < *b) {
            best = Some((score, sp.id, sp.host, stop, is_cipher));
        }
    }
    best.map(|(_, id, host, stop, is_cipher)| (id, host, stop, is_cipher))
}

fn tech_salvage_value(tid: TechId, personality: AiPersonality, tech: &ShipTech) -> f64 {
    if tech.has(tid) {
        return 0.0;
    }
    if tid == TechId::WarpGateActivation {
        return 520.0;
    }
    let spec = tid.spec();
    let prio_pos = tech_priority(personality).iter().position(|&t| t == tid);
    let prio_bonus = match prio_pos {
        Some(0..=2) => 110.0,
        Some(3..=5) => 70.0,
        Some(_) => 35.0,
        None => 0.0,
    };
    let personality_mult = match personality {
        AiPersonality::Archivist | AiPersonality::Opportunist => 1.30,
        AiPersonality::Nomad => 1.10,
        _ => 1.0,
    };
    (spec.cost * 1.9 + f64::from(spec.tier) * 14.0 + prio_bonus) * personality_mult
}

fn module_salvage_value(
    bp: BlueprintId,
    personality: AiPersonality,
    econ: &ShipEconomy,
    tech: &ShipTech,
    hull_damaged: bool,
) -> f64 {
    let upgraded = tech.current_blueprint(bp);
    let has_empty = econ.slots.iter().any(FacilitySlot::is_empty);
    let score = module_priority_score(upgraded, personality);
    let desired = desired_blueprint(personality, econ, tech, hull_damaged) == Some(upgraded);
    let weakest_active = econ
        .slots
        .iter()
        .filter_map(|s| match s {
            FacilitySlot::Active { module, .. } => {
                Some(module_priority_score(module.blueprint, personality))
            }
            _ => None,
        })
        .min();
    let upgrades_slot = weakest_active.is_some_and(|w| score >= w + 16);
    if has_empty || desired || upgrades_slot {
        55.0 + f64::from(score) * 0.9 + if desired { 45.0 } else { 0.0 }
    } else {
        // Surplus module can still be dismantled in the fabricator for 1/3 build cost.
        let refund = upgraded.spec().dismantle_yield();
        let fuel_room = (econ.caps.fuel - econ.resources.fuel).max(0.0);
        let min_room = (econ.caps.mineral - econ.resources.mineral).max(0.0);
        14.0 + refund.mineral.min(min_room) * 1.5 + refund.fuel.min(fuel_room) * 1.2
    }
}

fn salvage_item_rank(
    entry: SalvageItem,
    deb: &DebrisField,
    personality: AiPersonality,
    econ: &ShipEconomy,
    tech: &ShipTech,
    hull_damaged: bool,
) -> i32 {
    match entry.item {
        SalvageItemKind::Resource { resource } => {
            let avail = deb.resources.get(resource);
            let room = (econ.caps.get(resource) - econ.resources.get(resource)).max(0.0);
            let take = avail.min(room);
            if take < 0.25 {
                return -500;
            }
            let urgency = match resource {
                ResourceKind::Fuel if econ.resources.fuel < 36.0 => 3200.0,
                ResourceKind::Biomass if econ.resources.biomass < 32.0 => 3000.0,
                ResourceKind::Mineral if econ.resources.mineral < 20.0 => 620.0,
                _ => 220.0,
            };
            (urgency + take * 3.5) as i32
        }
        SalvageItemKind::Tech { tech: tid } => {
            if tech.has(tid) {
                -1000
            } else if tid == TechId::WarpGateActivation {
                10_000
            } else {
                // Favor higher value per salvage second.
                let val = tech_salvage_value(tid, personality, tech);
                let rate = val / entry.item.salvage_time(&deb.resources).max(1.0);
                (500.0 + val + rate * 4.0) as i32
            }
        }
        SalvageItemKind::Module { module } => {
            let val = module_salvage_value(module.blueprint, personality, econ, tech, hull_damaged);
            let rate = val / entry.item.salvage_time(&deb.resources).max(1.0);
            (400.0 + val + rate * 3.5) as i32
        }
    }
}

fn plan_debris_salvage_order(
    ctx: &AiContext<'_>,
    target_debris_id: Option<u32>,
    hull_damaged: bool,
    out: &mut Vec<Command>,
) {
    let i = ctx.ship_id as usize;
    let ship = ctx.physics[i];
    let econ = &ctx.economies[i];
    let tech = &ctx.techs[i];
    let debris_id = econ.rates.looting_debris.or(target_debris_id);
    let Some(debris_id) = debris_id else { return };
    let Some(deb) = ctx
        .debris
        .iter()
        .find(|d| d.id == debris_id && d.items.len() > 1 && is_lv1_visible(ctx, ship.pos, d.pos))
    else {
        return;
    };

    let current = deb.ordered_items_for(ctx.ship_id, tech);
    if current.len() <= 1 {
        return;
    }
    let mut desired = current.clone();
    desired.sort_by(|&a, &b| {
        let ra = salvage_item_rank(a, deb, ctx.personality, econ, tech, hull_damaged);
        let rb = salvage_item_rank(b, deb, ctx.personality, econ, tech, hull_damaged);
        rb.cmp(&ra).then(a.salvage_id.cmp(&b.salvage_id))
    });

    let current_first = current.first().map(|e| e.salvage_id);
    let desired_first = desired.first().map(|e| e.salvage_id);
    if current
        .iter()
        .map(|e| e.salvage_id)
        .eq(desired.iter().map(|e| e.salvage_id))
    {
        return;
    }

    // If we are already well into salvaging an item, don't reset progress unless the new
    // top priority is substantially better (e.g. emergency fuel, Warp Gate key, or major upgrade).
    if deb.active_looter == Some(ctx.ship_id)
        && deb.salvage_progress > 0.75
        && current_first != desired_first
    {
        if let (Some(cur_id), Some(&des_entry)) = (deb.active_salvage_id, desired.first()) {
            if let Some(&cur_entry) = deb.items.iter().find(|e| e.salvage_id == cur_id) {
                let cur_rank =
                    salvage_item_rank(cur_entry, deb, ctx.personality, econ, tech, hull_damaged);
                let des_rank =
                    salvage_item_rank(des_entry, deb, ctx.personality, econ, tech, hull_damaged);
                if des_rank < cur_rank + 260 {
                    // Keep active item first, reorder everything behind it.
                    if let Some(pos) = desired.iter().position(|e| e.salvage_id == cur_id) {
                        let active = desired.remove(pos);
                        desired.insert(0, active);
                    }
                    if current
                        .iter()
                        .map(|e| e.salvage_id)
                        .eq(desired.iter().map(|e| e.salvage_id))
                    {
                        return;
                    }
                }
            }
        }
    }

    out.push(Command::SetDebrisSalvageOrder {
        debris_id: deb.id,
        order: desired.into_iter().map(|e| e.salvage_id).collect(),
    });
}

fn pick_best_debris(
    ctx: &AiContext<'_>,
    cruise: f64,
    need_fuel: bool,
    need_food: bool,
) -> Option<RouteStop> {
    let i = ctx.ship_id as usize;
    let ship = ctx.physics[i];
    let econ = &ctx.economies[i];
    let hull = &ctx.hulls[i];
    let tech = &ctx.techs[i];
    let wh_travel = tech.has_wormhole_travel();
    let hull_damaged = hull.hp < hull.max_hp * 0.85;
    let base_max_dist = match ctx.personality {
        AiPersonality::Nomad
        | AiPersonality::Warlord
        | AiPersonality::Fabricator
        | AiPersonality::Opportunist => 2050.0,
        _ => 1550.0,
    };

    let mut best: Option<(f64, u32)> = None;
    for d in ctx.debris {
        if !is_lv1_visible(ctx, ship.pos, d.pos) {
            continue;
        }
        let has_needed_gate_key = !tech.has(TechId::WarpGateActivation)
            && d.items.iter().any(|e| {
                matches!(
                    e.item,
                    SalvageItemKind::Tech {
                        tech: TechId::WarpGateActivation
                    }
                )
            });
        let (dist, _) = shortest_path_with_wormholes(ship.pos, d.pos, ctx.galaxy, wh_travel);
        let max_dist = if has_needed_gate_key {
            ctx.galaxy.map_half_size * 2.4
        } else {
            base_max_dist
        };
        if dist > max_dist {
            continue;
        }
        let hold = if has_needed_gate_key { 6.0 } else { 4.5 };
        let wall_dmg = estimate_wall_damage_routed(ctx, ship.pos, d.pos, cruise, hold, wh_travel);
        if wall_dmg > (hull.hp - 45.0).max(0.0) {
            continue;
        }
        let mut value = 0.0;
        let fuel_room = (econ.caps.fuel - econ.resources.fuel).max(0.0);
        let bio_room = (econ.caps.biomass - econ.resources.biomass).max(0.0);
        let min_room = (econ.caps.mineral - econ.resources.mineral).max(0.0);
        value += d.resources.fuel.min(fuel_room) * if need_fuel { 3.5 } else { 1.4 };
        value += d.resources.biomass.min(bio_room) * if need_food { 3.5 } else { 1.2 };
        value += d.resources.mineral.min(min_room) * 1.6;
        for entry in &d.items {
            match entry.item {
                SalvageItemKind::Resource { .. } => {}
                SalvageItemKind::Tech { tech: tid } => {
                    value += tech_salvage_value(tid, ctx.personality, tech);
                }
                SalvageItemKind::Module { module } => {
                    value += module_salvage_value(
                        module.blueprint,
                        ctx.personality,
                        econ,
                        tech,
                        hull_damaged,
                    );
                }
            }
        }
        if value < 18.0 {
            continue;
        }
        let score = value / (dist + 180.0);
        if best.is_none_or(|(b, _)| score > b) {
            best = Some((score, d.id));
        }
    }
    best.map(|(_, debris_id)| RouteStop::LootDebris { debris_id })
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum GateGoal {
    Escape,
    Activate,
    Join,
    Stage,
}

fn safe_waypoint(ctx: &AiContext<'_>, pos: Vec2) -> RouteStop {
    let walls = ctx.galaxy.walls;
    RouteStop::Waypoint {
        x: pos.x.clamp(walls.min_x + 240.0, walls.max_x - 240.0),
        y: pos.y.clamp(walls.min_y + 240.0, walls.max_y - 240.0),
    }
}

fn choose_plan(ctx: &AiContext<'_>, contacts: &Contacts<'_>, cruise: f64, combat_power: f64) -> Plan {
    let i = ctx.ship_id as usize;
    let ship = ctx.physics[i];
    let hull = &ctx.hulls[i];
    let nav = &ctx.navs[i];
    let econ = &ctx.economies[i];
    let tech = &ctx.techs[i];
    let intel = &ctx.intels[i];
    let fuel = econ.resources.fuel;
    let upkeep = econ.rates.flows.fuel_out_facilities;
    let current = nav.route.last().copied().filter(|_| nav.mode != NavMode::Manual);
    let can_activate = tech.has(TechId::WarpGateActivation);
    let weapon_range = contacts.weapon_range;
    let endgame_pack = contacts.endgame_pack;
    let visible_pack_size = contacts.guardians.len();
    let helping_pack = endgame_pack && contacts.helping_pack();
    // In endgame, surviving guardians roam as a coordinated focus-firing pack across the final arena.
    // Fighting multiple guardians solo requires stronger weapons & hull than clearing a single drone.
    let required_power = if endgame_pack && visible_pack_size > 1 && !helping_pack {
        2.6 + 0.65 * (visible_pack_size - 1) as f64
    } else {
        2.6
    };
    let required_hp_frac = if endgame_pack && visible_pack_size > 1 && !helping_pack {
        0.72
    } else {
        0.62
    };
    let ready_for_guardians = weapon_range > 0.0
        && combat_power >= required_power
        && hull.hp >= hull.max_hp * required_hp_frac
        && fuel >= 42.0;
    let critical_retreat = hull.hp < hull.max_hp * if endgame_pack && visible_pack_size >= 2 { 0.44 } else { 0.36 };
    let can_support = |gate| {
        weapon_range > 0.0 && hull.hp > hull.max_hp * 0.48 && fuel >= 28.0
            && contacts.helping(gate, ctx.galaxy.gates[gate as usize].pos)
    };
    let nearest_enemy = contacts.nearest();
    let wh_travel = tech.has_wormhole_travel();
    let eta = |pos: Vec2| {
        let (dist, _) = shortest_path_with_wormholes(ship.pos, pos, ctx.galaxy, wh_travel);
        dist / (cruise * 0.82) + 4.0
    };
    let waypoint = |pos| safe_waypoint(ctx, pos);

    // Visible guardian closest to us (for retreat or kiting maneuvers).
    let nearest_guardian = contacts.guardians.iter().copied()
        .min_by(|a, b| a.phys_dist.total_cmp(&b.phys_dist));

    let star_orbit = |pulsar: bool, refuel: bool, prefer_unsurveyed: bool| {
        let orbit = ctx
            .galaxy
            .stars
            .iter()
            .filter(|s| s.is_pulsar == pulsar)
            .filter(|s| arrival_clearance(ctx, s.pos, eta(s.pos) + 16.0) > 360.0)
            .filter(|s| {
                !prefer_unsurveyed
                    || !intel.discovered_stars.get(s.id as usize).copied().unwrap_or(false)
            })
            .min_by(|a, b| {
                let cost = |s: &crate::world::Star| {
                    let ramping_here = refuel
                        && econ.rates.star_harvest_ramping
                        && econ.rates.refueling_star == Some(s.id)
                        && econ.rates.star_harvest_efficiency >= 0.85;
                    if ramping_here
                        || (!prefer_unsurveyed
                            && matches!(current, Some(RouteStop::OrbitStar { star_id, .. }) if star_id == s.id))
                    {
                        0.0
                    } else {
                        shortest_path_with_wormholes(ship.pos, s.pos, ctx.galaxy, wh_travel).0
                    }
                };
                cost(a).total_cmp(&cost(b))
            })?;
        // Keep refueling orbits well inside `star.harvest_ramp_distance()` so the exponential
        // harvest efficiency ramp never hard-resets back to 0.5x on orbital drift.
        let safe_ramp_radius = (orbit.radius + 125.0)
            .min(orbit.harvest_ramp_distance() - 35.0)
            .max(orbit.radius + 95.0);
        if let Some(stop @ RouteStop::OrbitStar { star_id, radius, .. }) = current {
            if star_id == orbit.id && (!refuel || radius <= orbit.harvest_ramp_distance() - 25.0) {
                return Some(stop);
            }
        }
        let (radius, direction) = default_star_orbit(&ship, orbit.pos, orbit.radius);
        Some(RouteStop::OrbitStar {
            star_id: orbit.id,
            radius: if refuel {
                safe_ramp_radius
            } else {
                radius.max(240.0)
            },
            direction,
        })
    };

    let planet_orbit = |kind: PlanetKind| {
        let mut choice = None;
        let mut best = f64::INFINITY;
        for p in &ctx.galaxy.planets {
            if !intel.discovered_planets[p.id as usize] || p.kind != kind {
                continue;
            }
            let host = &ctx.galaxy.stars[p.star_id as usize];
            let pos = p.position_at(host.pos, ctx.time);
            let travel = eta(pos);
            if arrival_clearance(ctx, host.pos, travel + 16.0) < p.orbit_range + 150.0 {
                continue;
            }
            let max_ramp_r = (p.harvest_ramp_distance() * 0.78).max(p.radius + 26.0);
            if let Some(stop @ RouteStop::OrbitPlanet { planet_id, radius, .. }) = current {
                if planet_id == p.id && radius <= p.harvest_ramp_distance() * 0.88 {
                    return Some(stop);
                }
            }
            // If already ramped on this planet, strongly commit rather than switching & resetting.
            if econ.rates.planet_harvest_ramping
                && econ.rates.extracting_planet == Some(p.id)
                && econ.rates.planet_harvest_efficiency >= 0.85
            {
                let (radius, direction) =
                    default_planet_orbit(ship.pos, ship.vel, pos, p.velocity_at(ctx.time), p.radius);
                return Some(RouteStop::OrbitPlanet {
                    planet_id: p.id,
                    radius: radius.min(max_ramp_r),
                    direction,
                });
            }
            // Pulsars now have a small fuel field, so they are far less penalizing.
            let reserve = if host.is_pulsar { 20.0 } else { 14.0 };
            if fuel < reserve + upkeep * travel {
                continue;
            }
            let cost = travel + if host.is_pulsar { 6.0 } else { 0.0 };
            if cost < best {
                let (radius, direction) =
                    default_planet_orbit(ship.pos, ship.vel, pos, p.velocity_at(ctx.time), p.radius);
                choice = Some(RouteStop::OrbitPlanet {
                    planet_id: p.id,
                    radius: radius.min(max_ramp_r),
                    direction,
                });
                best = cost;
            }
        }
        choice
    };

    // Gate planner: allows diving straight into an Active gate even if outside the Death Wall
    // whenever our hull can survive; for guarded Dormant gates, kites guardians first when ready,
    // or holds off until combat-prepared rather than suiciding into 2 guardians.
    let gate = |goal: GateGoal| {
        let mut best = None;
        let mut best_cost = f64::INFINITY;
        for g in &ctx.galaxy.gates {
            let status = is_lv1_visible(ctx, ship.pos, g.pos).then(|| g.status);
            if goal == GateGoal::Escape && !matches!(status,
                Some(GateStatus::Active { .. } | GateStatus::Activating { .. })) {
                continue;
            }
            let focus = if goal == GateGoal::Activate {
                contacts.focus_near_gate(g.id, g.pos)
            } else {
                contacts.focus(g.id)
            };
            if goal == GateGoal::Join && (focus.is_none() || !can_support(g.id)
                || (!endgame_pack && ship.pos.dist(g.pos) > crate::npc::GUARDIAN_LEASH_RADIUS)) {
                continue;
            }
            if goal == GateGoal::Stage && status.is_some() && focus.is_none() {
                continue;
            }
            let in_dock_range = ship.pos.dist_sq(g.pos) <= GATE_DOCK_RADIUS * GATE_DOCK_RADIUS;
            let can_blink = matches!(status, Some(GateStatus::Active { .. }))
                && find_ready_ability(econ, &ctx.combats[i], FacilityKind::Teleporter)
                    .is_some_and(|(_, ab)| ship.pos.dist(g.pos) <= ab.range + GATE_EXTRACT_RADIUS * 0.7);
            let travel = if in_dock_range || can_blink { 0.0 } else { eta(g.pos) };
            let (wait, needs_crew, is_active_now) = match status {
                Some(GateStatus::Active { closes_at_tick })
                    if ctx.time + travel < closes_at_tick as f64 * SIM_DT =>
                {
                    (0.0, false, true)
                }
                Some(GateStatus::Activating { by_ship, progress })
                    if by_ship != ctx.ship_id && progress > 0.0 =>
                {
                    ((GATE_ACTIVATE_TIME - progress).max(0.0), false, false)
                }
                Some(GateStatus::Activating { by_ship, progress })
                    if goal == GateGoal::Activate && by_ship == ctx.ship_id =>
                {
                    ((GATE_ACTIVATE_TIME - progress).max(0.0), true, false)
                }
                Some(GateStatus::Active { .. }) => continue,
                _ if goal == GateGoal::Activate => (GATE_ACTIVATE_TIME, true, false),
                _ if matches!(goal, GateGoal::Join | GateGoal::Stage) => (0.0, false, false),
                _ => continue,
            };
            if needs_crew && econ.resources.biomass < 0.75 + 0.08 * (travel + wait) {
                continue;
            }
            let wall_dmg =
                estimate_wall_damage_routed(ctx, ship.pos, g.pos, cruise, wait, wh_travel);
            if is_active_now || (goal == GateGoal::Escape && wait < 6.0) {
                if wall_dmg >= (hull.hp - 12.0).max(0.0) {
                    continue;
                }
            } else if arrival_clearance(ctx, g.pos, travel + wait) < 40.0
                && wall_dmg >= (hull.hp - 25.0).max(0.0)
            {
                continue;
            }

            let committed = matches!(current, Some(RouteStop::DockGate { gate_id }) if gate_id == g.id);
            if !in_dock_range && !can_blink
                && fuel < (if committed || is_active_now { 4.0 } else { 18.0 }) + upkeep * (travel + wait)
            {
                continue;
            }

            let mut mission = Mission::Gate { id: g.id, status };
            let stop = if is_active_now || matches!(status, Some(GateStatus::Activating { .. })) {
                RouteStop::DockGate { gate_id: g.id }
            } else if let Some(target) = focus {
                if !ready_for_guardians && !can_support(g.id) {
                    continue;
                }
                mission = Mission::Assault(target);
                let away = (ship.pos - target.pos).normalized_or_zero();
                let dir = if away.len_sq() < 0.1 { Vec2::new(1.0, 0.0) } else { away };
                let tangent = Vec2::new(-dir.y, dir.x);
                // Stay inside our own envelope even for drone-only ships.
                let standoff = (weapon_range * 0.78).min(920.0);
                waypoint(target.pos + dir * standoff + tangent * (standoff * 0.28))
            } else {
                let late_pressure = ctx.galaxy.walls.active
                    && ctx.galaxy.walls.distance_to_nearest(ship.pos) < 950.0;
                if status.is_none() && !ready_for_guardians && !late_pressure {
                    continue;
                }
                RouteStop::DockGate { gate_id: g.id }
            };

            let cost = travel + wait + if focus.is_some() && !is_active_now { 18.0 } else { 0.0 }
                - if committed { 7.0 } else { 0.0 };
            if cost < best_cost {
                best = Some(Plan { stop, mission });
                best_cost = cost;
            }
        }
        best
    };

    let future = ship.pos + ship.vel * 4.0;
    let wall_emergency = arrival_clearance(ctx, future, 4.0) < 230.0;
    let refueling = matches!(current, Some(RouteStop::OrbitStar { radius, star_id, .. })
        if ctx.galaxy.stars.get(star_id as usize).is_some_and(|s| !s.is_pulsar
            && radius <= s.harvest_ramp_distance()));
    let star_ramped = econ.rates.star_harvest_ramping && econ.rates.star_harvest_efficiency >= 0.95;
    let planet_ramped =
        econ.rates.planet_harvest_ramping && econ.rates.planet_harvest_efficiency >= 0.95;
    let sustained_at_planet = matches!(current, Some(RouteStop::OrbitPlanet { planet_id, .. })
        if econ.rates.extracting_planet == Some(planet_id) && econ.rates.fuel_net > 0.05);
    let working_sp = econ.active_special_project.is_some();
    // Exponential harvest ramp rewards committing once efficiency passes 1.0x instead of bailing
    // early and paying the 0.5x cold-start penalty on the next stop.
    let fuel_topoff = if star_ramped {
        (125.0 + (econ.rates.star_harvest_efficiency - 1.0).max(0.0) * 40.0)
            .min(econ.caps.fuel * 0.86)
    } else {
        84.0
    };
    let need_fuel = if working_sp {
        fuel < 10.0 && econ.rates.fuel_net <= 0.0
    } else {
        (fuel < 36.0 && !sustained_at_planet) || (refueling && fuel < fuel_topoff)
    };
    let gathering_food = matches!(current, Some(RouteStop::OrbitPlanet { planet_id, .. })
        if ctx.galaxy.planets[planet_id as usize].kind == PlanetKind::Habitable);
    // Commit further when ramped on a habitable planet; avoid endless orbits on huge caps.
    let food_target = if planet_ramped {
        econ.caps.biomass.min(172.0)
    } else {
        econ.caps.biomass.min(140.0)
    };
    let need_food = if working_sp {
        econ.resources.biomass < 10.0 && econ.rates.flows.biomass_in_planet == 0.0
    } else {
        econ.resources.biomass < food_target * if gathering_food { 0.90 } else { 0.30 }
    };

    // An open or opening gate beats every discretionary objective. Protect the
    // channel rather than treating its operator as the nearest hostile.
    if let Some(plan) = gate(GateGoal::Escape) {
        return plan;
    }
    if wall_emergency {
        if can_activate {
            if let Some(plan) = gate(GateGoal::Activate) {
                return plan;
            }
        }
        let stop = pick_escape_wormhole(ctx, cruise, None, 1350.0)
            .unwrap_or_else(|| waypoint(ship.pos - ship.pos.normalized_or_zero() * 1250.0));
        return Plan { stop, mission: Mission::Withdraw };
    }
    if let Some(g) = nearest_guardian {
        let unsupported = if endgame_pack {
            !ready_for_guardians && !helping_pack
        } else {
            !ready_for_guardians && !g.anchor_gate_id.is_some_and(can_support)
        };
        let retreat_dist = if endgame_pack { 840.0 } else { 620.0 };
        if g.phys_dist < 880.0 && (critical_retreat || (unsupported && g.phys_dist < retreat_dist)) {
            let threat_pos = if endgame_pack && visible_pack_size >= 2 {
                contacts.pack_centroid()
            } else {
                g.pos
            };
            let stop = pick_escape_wormhole(ctx, cruise, Some(threat_pos), 900.0).unwrap_or_else(|| {
                let away = (ship.pos - threat_pos).normalized_or_zero();
                let dir = if away.len_sq() < 0.1 { Vec2::new(1.0, 0.0) } else { away };
                if endgame_pack {
                    // Kite tangentially inside the closed arena walls instead of backing into wall DPS.
                    let tangent = Vec2::new(-dir.y, dir.x);
                    let cand_a = safe_waypoint(ctx, ship.pos + (dir * 0.75 + tangent * 0.65) * 950.0);
                    let cand_b = safe_waypoint(ctx, ship.pos + (dir * 0.75 - tangent * 0.65) * 950.0);
                    let pos_of = |s: RouteStop| match s {
                        RouteStop::Waypoint { x, y } => Vec2::new(x, y),
                        _ => ship.pos,
                    };
                    if pos_of(cand_a).dist_sq(threat_pos) >= pos_of(cand_b).dist_sq(threat_pos) {
                        cand_a
                    } else {
                        cand_b
                    }
                } else {
                    waypoint(ship.pos + dir * 1350.0)
                }
            });
            return Plan { stop, mission: Mission::Withdraw };
        }
    }
    if can_activate && (!need_food || econ.rates.docking_gate.is_some()) {
        if let Some(plan) = gate(GateGoal::Activate) {
            return plan;
        }
    }
    if need_fuel {
        if let Some(stop) = star_orbit(false, true, false) {
            return Plan::transit(stop);
        }
    }
    if need_food {
        if let Some(stop) = planet_orbit(PlanetKind::Habitable)
            .or_else(|| pick_best_debris(ctx, cruise, need_fuel, true))
            .or_else(|| star_orbit(false, false, true))
        {
            return Plan::transit(stop);
        }
        if can_activate {
            if let Some(plan) = gate(GateGoal::Activate) {
                return plan;
            }
        }
    }

    // Artilleries and repair bays consume minerals; when already ramped on a Rocky planet,
    // bank enough minerals for upcoming blueprints/ammo rather than resetting the 2x ramp early.
    let uses_mineral_combat = has_installed_facility(econ, FacilityKind::Artillery)
        || (has_installed_facility(econ, FacilityKind::Repair) && hull.hp < hull.max_hp * 0.80);
    let mining_now = matches!(current, Some(RouteStop::OrbitPlanet { planet_id, .. })
        if ctx.galaxy.planets[planet_id as usize].kind == PlanetKind::Rocky);
    let desired_bp_mineral = desired_blueprint(ctx.personality, econ, tech, hull.hp < hull.max_hp * 0.85)
        .map_or(0.0, |bp| bp.spec().build_cost.mineral);
    let mineral_topoff = if mining_now && planet_ramped {
        (desired_bp_mineral + 28.0)
            .max(92.0)
            .min(econ.caps.mineral * 0.84)
    } else if mining_now {
        56.0
    } else {
        14.0
    };
    let need_mineral_ammo = !working_sp
        && ((uses_mineral_combat && econ.resources.mineral < mineral_topoff)
            || (mining_now && planet_ramped && econ.resources.mineral < mineral_topoff));
    if need_mineral_ammo {
        if let Some(stop) = planet_orbit(PlanetKind::Rocky) {
            return Plan::transit(stop);
        }
    }

    // Support a nearby assault without giving up work already under way.
    if !working_sp && !can_activate && nearest_guardian.is_some() {
        if let Some(plan) = gate(GateGoal::Join) {
            return plan;
        }
    }
    if !working_sp && !can_activate {
        // Scavenging a WarpGateActivation databank from visible debris takes ~5 yr — far faster
        // than flying to and researching a 68-work Gate Cipher special project.
        if let Some(stop) = pick_best_debris(ctx, cruise, need_fuel, need_food).filter(|s| {
            matches!(*s, RouteStop::LootDebris { debris_id } if ctx.debris.iter().any(|d| {
                d.id == debris_id
                    && d.items.iter().any(|e| {
                        matches!(
                            e.item,
                            SalvageItemKind::Tech {
                                tech: TechId::WarpGateActivation
                            }
                        )
                    })
            }))
        }) {
            return Plan::transit(stop);
        }
        if let Some((_, host, stop, _)) = pick_best_special_project(ctx, cruise, upkeep, true) {
            return tactics::contest(ctx, contacts, host, stop);
        }
        // A prepared scout can clear the approach for potential operators.
        if ready_for_guardians {
            if let Some(plan) = gate(GateGoal::Stage) {
                return plan;
            }
        }
    }
    if let Some((_, host, stop, cipher)) = pick_best_special_project(ctx, cruise, upkeep, false) {
        return if cipher {
            tactics::contest(ctx, contacts, host, stop)
        } else {
            Plan::transit(stop)
        };
    }
    if let Some(stop) = pick_best_debris(ctx, cruise, need_fuel, need_food) {
        return Plan::transit(stop);
    }
    if can_activate {
        let stop = (!ready_for_guardians && econ.resources.mineral < 78.0)
            .then(|| planet_orbit(PlanetKind::Rocky)).flatten()
            .or_else(|| star_orbit(false, true, false));
        if let Some(stop) = stop {
            return Plan::transit(stop);
        }
    }
    let explore = || star_orbit(false, false, true);
    let recon = || pick_wormhole_recon_stop(ctx, cruise, upkeep);
    let mine = |reserve| (econ.resources.mineral < reserve).then(|| planet_orbit(PlanetKind::Rocky)).flatten();
    let stop = match ctx.personality {
        AiPersonality::Warlord => {
            if let Some(rival) = nearest_enemy.filter(|r| r.travel < intel.sensor_range * 1.15
                && fuel > 48.0 && hull.hp > hull.max_hp * 0.42) {
                return Plan {
                    stop: RouteStop::FollowShip { target_id: rival.id, stand_off: 320.0 },
                    mission: Mission::Intercept(rival),
                };
            }
            explore()
        }
        AiPersonality::Nomad => {
            if let Some(rival) = nearest_enemy.filter(|r| r.distance < 780.0) {
                let stop = pick_escape_wormhole(ctx, cruise, Some(rival.pos), 950.0)
                    .unwrap_or_else(|| waypoint(ship.pos + (ship.pos - rival.pos).normalized_or_zero()
                        * (1750.0 - rival.distance)));
                return Plan { stop, mission: Mission::Withdraw };
            }
            mine(65.0).or_else(recon).or_else(explore)
        }
        AiPersonality::Archivist => explore().or_else(recon).or_else(|| {
            star_orbit(true, false, false).filter(|stop| match *stop {
                RouteStop::OrbitStar { star_id, .. } => {
                    let travel = eta(ctx.galaxy.stars[star_id as usize].pos);
                    fuel > 24.0 + upkeep * (travel + 12.0) && travel < 34.0
                }
                _ => false,
            })
        }),
        AiPersonality::Fabricator => mine(88.0).or_else(explore),
        AiPersonality::Sentinel => mine(82.0).or_else(explore),
        AiPersonality::Opportunist => recon().or_else(explore).or_else(|| star_orbit(true, false, false)),
    };
    Plan::transit(stop.or_else(|| star_orbit(false, false, false)).unwrap_or_else(|| waypoint(Vec2::ZERO)))
}

fn fly_plan(ctx: &AiContext<'_>, desired: RouteStop, cruise: f64, out: &mut Vec<Command>) {
    let i = ctx.ship_id as usize;
    let ship = ctx.physics[i];
    let nav = &ctx.navs[i];
    let tech = &ctx.techs[i];
    let intel = &ctx.intels[i];
    let econ = &ctx.economies[i];
    let fuel = econ.resources.fuel;
    let current = nav.route.last().copied().filter(|_| nav.mode != NavMode::Manual);
    let waypoint = |pos| safe_waypoint(ctx, pos);
    let change = current
        .is_none_or(|cur| !same_destination(cur, desired))
        .then_some(desired);

    let reach = ship.vel.len() * SafetyForecast::HORIZON + 760.0;
    let near_star = ctx
        .galaxy
        .stars
        .iter()
        .any(|s| ship.pos.dist_sq(s.pos) < reach * reach)
        || !ctx.visible_blackholes.is_empty();
    if !near_star || (change.is_none() && nav.mode == NavMode::Orbiting && fuel > 3.0) {
        if let Some(stop) = change {
            set_course(out, cruise, nav.cruise_speed, vec![stop]);
        }
        return;
    }

    let forecast = SafetyForecast {
        galaxy: ctx.galaxy,
        known_planets: &intel.discovered_planets,
        visible_blackholes: ctx.visible_blackholes,
        time: ctx.time,
        fuel,
        fuel_cap: econ.caps.fuel,
        fuel_eff_mult: tech.fuel_efficiency_mult(),
        solar_refuel_mult: tech.solar_refuel_mult(),
        star_harvest_ramp: econ.star_harvest_ramp,
        wormhole_stabilized: tech.has_wormhole_travel(),
        facility_upkeep: econ.rates.flows.fuel_out_facilities,
    };
    let mut trial = ShipNav {
        route: Vec::with_capacity(2),
        ..ShipNav::default()
    };
    let probe = |trial: &mut ShipNav| {
        let goal = trial.route.last().copied();
        let debris = match goal {
            Some(RouteStop::LootDebris { debris_id }) => ctx
                .debris
                .iter()
                .find(|d| d.id == debris_id && is_lv1_visible(ctx, ship.pos, d.pos))
                .map(|d| (d.id, d.pos, d.vel)),
            _ => None,
        };
        let ships = match goal {
            Some(RouteStop::FollowShip { target_id, .. })
                if is_lv1_visible(ctx, ship.pos, ctx.physics[target_id as usize].pos) =>
            {
                ctx.physics
            }
            _ => &[],
        };
        let targets = DynamicTargets {
            ships,
            allow_follow_lock: true,
            last_seen_ships: &intel.last_seen_ships,
            debris_positions: debris.as_slice(),
        };
        forecast.star_impact(ship, trial, Some(&targets))
    };

    let rejected = if let Some(stop) = change {
        trial.route.push(stop);
        trial.cruise_speed = cruise;
        trial.enter_autopilot();
        let impact = probe(&mut trial);
        if impact.is_none() {
            trial.route.clear();
            trial.route.push(stop);
            set_course(out, cruise, nav.cruise_speed, trial.route);
            return;
        }
        impact
    } else {
        None
    };

    trial.route.clear();
    trial.route.extend_from_slice(&nav.route);
    trial.mode = nav.mode;
    trial.lock = nav.lock;
    trial.orbit_captured = nav.orbit_captured;
    trial.cruise_speed = nav.cruise_speed;
    let current_impact = probe(&mut trial);
    let (star_id, mut best_time) = match (current_impact, rejected, desired) {
        (Some(impact), _, _) => impact,
        (None, Some((star_id, _)), RouteStop::DockGate { .. }) => (star_id, SafetyForecast::HORIZON),
        _ => return,
    };

    // If imminent star impact and teleporter is ready, blink out of the gravity trap!
    if current_impact.is_some() {
        if let Some((_, ab)) = find_ready_ability(econ, &ctx.combats[i], FacilityKind::Teleporter) {
            let away = (ship.pos - ctx.galaxy.stars[star_id as usize].pos).normalized_or_zero();
            if let Some(pt) = safe_blink_point(ctx, ship.pos + away * ab.range, ship.pos, ab.range) {
                out.push(Command::Teleport { x: pt.x, y: pt.y });
                return;
            }
        }
    }

    let radial = (ship.pos - ctx.galaxy.stars[star_id as usize].pos).normalized_or_zero();
    let tangent = Vec2::new(-radial.y, radial.x);
    let sign = if ship.vel.dot(tangent) < 0.0 { -1.0 } else { 1.0 };
    let mut escape = None;
    for side in [sign, 0.0, -sign] {
        let detour = waypoint(ship.pos + (radial + tangent * (side * 0.65)) * 760.0);
        trial.route.clear();
        trial.route.push(detour);
        if !same_destination(detour, desired) {
            trial.route.push(desired);
        }
        trial.cruise_speed = 78.0;
        trial.enter_autopilot();
        let time = probe(&mut trial).map_or(f64::INFINITY, |(_, t)| t);
        if time > best_time + 0.3 {
            best_time = time;
            escape = Some(detour);
        }
        if time.is_infinite() {
            break;
        }
    }
    if current_impact.is_some() && best_time.is_finite() && fuel > 0.0 {
        trial.route.clear();
        trial.enter_manual();
        let mut manual = None;
        for thrust in [
            radial,
            (radial + tangent * sign).normalized_or_zero(),
            -ship.vel.normalized_or_zero(),
        ] {
            let time = forecast
                .star_impact(ShipPhysics { thrust, ..ship }, &mut trial, None)
                .map_or(f64::INFINITY, |(_, t)| t);
            if time > best_time + 0.3 {
                manual = Some(thrust);
                best_time = time;
            }
            if time.is_infinite() {
                break;
            }
        }
        if let Some(thrust) = manual {
            out.push(Command::SetManualThrust {
                x: thrust.x,
                y: thrust.y,
            });
            return;
        }
    }
    if let Some(detour) = escape {
        trial.route.clear();
        trial.route.push(detour);
        if !same_destination(detour, desired) {
            trial.route.push(desired);
        }
        set_course(out, 78.0, nav.cruise_speed, trial.route);
    }
}

fn set_course(out: &mut Vec<Command>, cruise: f64, current_speed: f64, stops: Vec<RouteStop>) {
    if (current_speed - cruise).abs() > 0.01 {
        out.push(Command::SetCruiseSpeed { speed: cruise });
    }
    out.push(Command::SetRoute { stops });
}

pub fn decide_ai_commands(ctx: &AiContext<'_>, _rng: &mut Rng, out: &mut Vec<Command>) {
    let idx = ctx.ship_id as usize;
    let phys = &ctx.physics[idx];
    if !phys.alive || phys.extracted {
        return;
    }
    let hull = &ctx.hulls[idx];
    let econ = &ctx.economies[idx];
    let tech = &ctx.techs[idx];

    // 1. Scan Lv1-visible enemies & non-civ hostiles (respecting cosmic dust, cross-wormhole vision, + pulsar exposure).
    // Track both physical distance (weapons/abilities) and wormhole-routed travel distance (pursuit).
    let wh_travel = tech.has_wormhole_travel();
    let mut rivals = [Rival::default(); crate::world::MAX_AI_COUNT];
    let mut rival_count = 0;
    for (other_idx, other_phys) in ctx.physics.iter().enumerate() {
        if other_idx == idx || !other_phys.alive || other_phys.extracted {
            continue;
        }
        if is_lv1_visible(ctx, phys.pos, other_phys.pos) {
            let phys_d = phys.pos.dist(other_phys.pos);
            let (travel_d, _) =
                shortest_path_with_wormholes(phys.pos, other_phys.pos, ctx.galaxy, wh_travel);
            rivals[rival_count] = Rival::observe(ctx, other_idx, phys_d, travel_d);
            rival_count += 1;
        }
    }
    let mut visible_entities = [VisibleEntity::default();
        crate::world::MAX_GATE_COUNT * crate::npc::GATE_GUARDIANS_PER_GATE];
    let mut visible_count = 0;
    for entity in ctx.entities {
        if !entity.alive {
            continue;
        }
        if is_lv1_visible(ctx, phys.pos, entity.pos) {
            visible_entities[visible_count] = VisibleEntity {
                id: entity.id,
                phys_dist: phys.pos.dist(entity.pos),
                pos: entity.pos,
                vel: entity.vel,
                hp: entity.hp,
                anchor_gate_id: entity.anchor_gate_id(),
            };
            visible_count += 1;
        }
    }
    let rivals = &rivals[..rival_count];
    let visible_entities = &visible_entities[..visible_count];
    let (combat_power, weapon_range) = combat_readiness(econ, hull);
    let contacts = Contacts {
        rivals,
        guardians: visible_entities,
        weapon_range,
        endgame_pack: ctx.galaxy.walls_closed_in(),
    };
    let cruise = match ctx.personality {
        AiPersonality::Warlord | AiPersonality::Opportunist => 104.0,
        AiPersonality::Sentinel => 96.0,
        _ => 90.0,
    };
    let plan = choose_plan(ctx, &contacts, cruise, combat_power);
    let hull_damaged = hull.hp < hull.max_hp * 0.85;
    let target_debris_id = match plan.stop {
        RouteStop::LootDebris { debris_id } => Some(debris_id),
        _ => None,
    };
    plan_debris_salvage_order(ctx, target_debris_id, hull_damaged, out);

    // 2. Active crew ratio management.
    // Waking from cryo is slow (CREW_ACTIVATE_RATE) while moving between jobs or hibernating is
    // fast (CREW_TRANSFER_RATE), and unassigned active crew stay awake on standby. Keep up to
    // installed workstation capacity awake when biomass supports it, without waking useless excess.
    let can_activate = tech.has(TechId::WarpGateActivation);
    let harvest = econ.rates.flows.biomass_in_planet;
    let burn_budget = if harvest > 0.0 {
        harvest * 0.60
    } else {
        (econ.resources.biomass - 1.5).max(0.0) / (48.0 + GATE_ACTIVATE_TIME)
    };
    let sustainable = burn_budget / (BIOMASS_PER_ACTIVE_POP_SEC * tech.bio_efficiency_mult());
    let installed_workstations: f64 = econ
        .slots
        .iter()
        .map(|s| match *s {
            FacilitySlot::Active { module, .. } | FacilitySlot::Equipping { module, .. } => {
                f64::from(module.blueprint.spec().workstations)
            }
            FacilitySlot::Empty | FacilitySlot::Unequipping { .. } => 0.0,
        })
        .sum();
    let max_useful_crew = installed_workstations.max(1.5).min(econ.population);
    let desired_crew = sustainable.clamp(1.5, max_useful_crew);
    let crew = econ.active_ratio * econ.population;
    if econ.resources.biomass > 0.5 && ((crew - desired_crew).abs() > 0.5 || crew < 1.0) {
        out.push(Command::SetActivePopRatio {
            ratio: desired_crew / econ.population,
        });
    }

    // 3. Equip inventory modules into empty slots, or begin unequipping a lower-priority T1 slot
    // when all 6 slots are full (respecting unequip duration: never unequip mid-combat or while
    // another slot is already transitioning, and keep at least one lab while seeking the gate key).
    let nearby_threat = rivals.iter().any(|r| r.distance < 1500.0)
        || visible_entities.iter().any(|g| g.phys_dist < 1500.0);
    let combat_active = matches!(
        plan.mission,
        Mission::Assault(_) | Mission::Intercept(_) | Mission::Contest(_)
    ) || nearby_threat;
    let slot_transitioning = econ
        .slots
        .iter()
        .any(|s| matches!(s, FacilitySlot::Equipping { .. } | FacilitySlot::Unequipping { .. }));
    let mut reserved_for_equip: Option<u32> = None;
    if !econ.inventory.is_empty() {
        let best_item = econ
            .inventory
            .iter()
            .max_by_key(|m| module_priority_score(m.blueprint, ctx.personality))
            .copied();
        if let Some(item) = best_item {
            if let Some(empty_idx) = econ.slots.iter().position(|s| s.is_empty()) {
                reserved_for_equip = Some(item.item_id);
                out.push(Command::EquipModule {
                    slot_index: empty_idx,
                    item_id: item.item_id,
                });
            } else if !slot_transitioning {
                let item_score = module_priority_score(item.blueprint, ctx.personality);
                let lab_count = econ
                    .slots
                    .iter()
                    .filter(|s| match s {
                        FacilitySlot::Active { module, .. }
                        | FacilitySlot::Equipping { module, .. } => {
                            module.blueprint.spec().kind == FacilityKind::Research
                        }
                        FacilitySlot::Empty | FacilitySlot::Unequipping { .. } => false,
                    })
                    .count();
                let replace_slot = econ
                    .slots
                    .iter()
                    .enumerate()
                    .filter_map(|(s_idx, slot)| match slot {
                        FacilitySlot::Active { module, .. } => {
                            let kind = module.blueprint.spec().kind;
                            if !can_activate
                                && lab_count <= 1
                                && kind == FacilityKind::Research
                                && item.blueprint.spec().kind != FacilityKind::Research
                            {
                                return None;
                            }
                            // Unequipping takes 0.75 * equip_time: don't strip combat/repair/blink
                            // mounts while hostile forces are close!
                            if combat_active
                                && (kind.is_weapon()
                                    || kind == FacilityKind::Repair
                                    || kind == FacilityKind::Teleporter)
                            {
                                return None;
                            }
                            let s_score = module_priority_score(module.blueprint, ctx.personality);
                            (item_score >= s_score + 16).then_some((s_score, s_idx))
                        }
                        _ => None,
                    })
                    .min_by_key(|&(score, _)| score);
                if let Some((_, slot_index)) = replace_slot {
                    reserved_for_equip = Some(item.item_id);
                    out.push(Command::UnequipSlot { slot_index });
                }
            }
        }
    }

    // 4. Special Project execution when orbiting an uncompleted anomaly/artifact.
    // Built-in onboard fabricator makes Manufacture special projects always runnable.
    let mut active_sp_queue = econ.active_special_project.and_then(|pid| {
        ctx.galaxy
            .special_projects
            .iter()
            .find(|p| p.id == pid && !p.completed)
            .map(|p| p.kind.spec().queue)
    });
    if econ.active_special_project.is_none() {
        if let Some(sp) = ctx
            .galaxy
            .special_projects
            .iter()
            .find(|p| {
                !p.completed
                    && !(can_activate && p.kind == SpecialProjectKind::GateCipher)
                    && is_orbiting_host(ctx, p.host)
            })
        {
            let queue = sp.kind.spec().queue;
            let can_run = match queue {
                SpecialProjectQueue::Research => has_installed_facility(econ, FacilityKind::Research),
                SpecialProjectQueue::Manufacture => true,
            };
            if can_run {
                out.push(Command::StartSpecialProject { project_id: sp.id });
                active_sp_queue = Some(queue);
            }
        }
    }

    // 5. Queue factory builds efficiently whenever minerals & reasonable fuel reserve exist,
    // or dismantle unwanted surplus cargo modules for 1/3 build cost when the fabricator is idle.
    // Leave a mineral reserve for artillery shells / repair bay operation if installed.
    if econ.factory_queue.is_empty() && active_sp_queue != Some(SpecialProjectQueue::Manufacture) {
        let mut queued_build = false;
        if let Some(bp) = desired_blueprint(ctx.personality, econ, tech, hull_damaged) {
            let cost = bp.spec().build_cost;
            let fuel_reserve = if can_activate { 26.0 } else { 32.0 };
            let min_reserve = if has_installed_facility(econ, FacilityKind::Artillery)
                || (hull_damaged && has_installed_facility(econ, FacilityKind::Repair))
            {
                14.0
            } else {
                0.0
            };
            if econ.resources.can_afford(&cost)
                && econ.resources.fuel >= cost.fuel + fuel_reserve
                && econ.resources.mineral >= cost.mineral + min_reserve
            {
                out.push(Command::QueueFactory { blueprint: bp });
                queued_build = true;
            }
        }
        if !queued_build && !econ.inventory.is_empty() {
            let fuel_room = (econ.caps.fuel - econ.resources.fuel).max(0.0);
            let min_room = (econ.caps.mineral - econ.resources.mineral).max(0.0);
            if fuel_room >= 2.0 || min_room >= 6.0 {
                let has_empty = econ.slots.iter().any(FacilitySlot::is_empty);
                let weakest_active = econ
                    .slots
                    .iter()
                    .filter_map(|s| match s {
                        FacilitySlot::Active { module, .. }
                        | FacilitySlot::Equipping { module, .. } => {
                            Some(module_priority_score(module.blueprint, ctx.personality))
                        }
                        _ => None,
                    })
                    .min()
                    .unwrap_or(0);
                // Dismantle surplus modules that we don't plan to equip (neither empty slots nor upgrade).
                let dismantle_candidate = econ
                    .inventory
                    .iter()
                    .filter(|m| Some(m.item_id) != reserved_for_equip)
                    .filter(|m| {
                        let score = module_priority_score(m.blueprint, ctx.personality);
                        let upgrading_slot = !has_empty && score >= weakest_active + 16;
                        !has_empty && !upgrading_slot
                    })
                    .max_by(|a, b| {
                        let ya = a.blueprint.spec().dismantle_yield();
                        let yb = b.blueprint.spec().dismantle_yield();
                        let va = ya.mineral.min(min_room) * 1.4 + ya.fuel.min(fuel_room);
                        let vb = yb.mineral.min(min_room) * 1.4 + yb.fuel.min(fuel_room);
                        va.total_cmp(&vb)
                    })
                    .copied();
                if let Some(item) = dismantle_candidate {
                    out.push(Command::DismantleModule {
                        item_id: item.item_id,
                    });
                }
            }
        }
    }

    // 6. Research project planning (respects personality openings + wormhole strategy;
    // WarpGateActivation is unlocked exclusively via Gate Cipher special projects).
    let mut research_needed = !tech.active_projects.is_empty();
    if active_sp_queue != Some(SpecialProjectQueue::Research) {
        // If a wormhole sits near us and cuts significant distance to a Warp Gate, prioritize
        // Wormhole Stabilization early even for combat/builder personalities.
        let near_useful_wormhole = !ctx.galaxy.wormholes.is_empty()
            && !tech.has_wormhole_travel()
            && ctx.galaxy.wormholes.iter().any(|wh| {
                let Some(exit) = ctx.galaxy.wormholes.get(wh.partner_id as usize) else {
                    return false;
                };
                phys.pos.dist(wh.pos) < 1600.0
                    && ctx.galaxy.gates.iter().any(|g| {
                        exit.pos.dist(g.pos) + phys.pos.dist(wh.pos) + 500.0 < phys.pos.dist(g.pos)
                    })
            });
        let opening_goals = tech_priority(ctx.personality).iter().take(3).copied();
        let priority = opening_goals
            .chain(near_useful_wormhole.then_some(TechId::WormholeStabilization))
            .chain(tech_priority(ctx.personality).iter().skip(3).copied())
            .find_map(|goal| next_research(tech, goal));
        let next = priority.or_else(|| {
            if !tech.active_projects.is_empty() {
                return None;
            }
            tech_priority(ctx.personality)
                .iter()
                .chain(&crate::catalog::ALL_TECHS)
                .copied()
                .find(|&t| tech.can_research(t))
        });
        if let Some(project) = next {
            research_needed = true;
            if tech.active_projects.as_slice() != [project] {
                out.push(Command::SetResearchProjects {
                    projects: vec![project],
                });
            }
        }
    }

    // 7. Navigation and combat execute the same mission. Flight safety gets
    // first refusal on the teleporter.
    let mission = plan.mission;
    fly_plan(ctx, plan.stop, cruise, out);
    tactics::engage(ctx, &contacts, plan, out);

    // 8. Smart 3-state facility management (Off / Normal / Prioritized):
    // Anticipate combat earlier so crew have lead time to transfer at CREW_TRANSFER_RATE!
    let fuel_frac = econ.resources.fuel / econ.caps.fuel.max(1.0);
    let running_res_sp = active_sp_queue == Some(SpecialProjectQueue::Research);
    let repair_urgent = hull.hp < hull.max_hp * 0.72 && econ.resources.fuel > 16.0 && econ.resources.mineral >= 2.0;
    let repair_needed = hull.hp < hull.max_hp - 1.0 && econ.resources.fuel > 16.0 && econ.resources.mineral >= 1.0;
    let nearby = |range| rivals.iter().any(|r| r.distance < range)
        || visible_entities.iter().any(|g| g.phys_dist < range);
    let combat_mission = matches!(
        mission,
        Mission::Assault(_) | Mission::Intercept(_) | Mission::Contest(_)
    );
    let combat_imminent = combat_mission || nearby(1650.0);
    let combat_hysteresis = combat_imminent || nearby(1950.0);
    let drones_needed = combat_mission || nearby(1450.0);
    let drones_hysteresis = drones_needed || nearby(1750.0);
    let wall_close = ctx.galaxy.walls.active
        && ctx.galaxy.walls.distance_to_nearest(phys.pos) < 800.0;

    for (s_idx, slot) in econ.slots.iter().enumerate() {
        if let FacilitySlot::Active { module, mode, .. } = *slot {
            let was_on = mode != FacilityMode::Off;
            let spec = module.blueprint.spec();
            let want_mode = match spec.kind {
                FacilityKind::Repair => {
                    if repair_urgent {
                        FacilityMode::Prioritized
                    } else if repair_needed {
                        FacilityMode::Normal
                    } else {
                        FacilityMode::Off
                    }
                }
                FacilityKind::Artillery => {
                    let min_ammo = spec.weapon.map_or(0.0, |w| w.mineral_per_shot);
                    let in_threat = if was_on { combat_hysteresis } else { combat_imminent };
                    if in_threat && fuel_frac > 0.14 && econ.resources.mineral >= min_ammo {
                        FacilityMode::Prioritized
                    } else {
                        FacilityMode::Off
                    }
                }
                FacilityKind::Drones => {
                    let in_threat = if was_on { drones_hysteresis } else { drones_needed };
                    if in_threat && fuel_frac > 0.12 {
                        FacilityMode::Prioritized
                    } else {
                        FacilityMode::Off
                    }
                }
                FacilityKind::Research => {
                    if running_res_sp && fuel_frac > 0.05 {
                        if combat_imminent {
                            FacilityMode::Normal
                        } else {
                            FacilityMode::Prioritized
                        }
                    } else if research_needed && fuel_frac > 0.12 {
                        FacilityMode::Normal
                    } else {
                        FacilityMode::Off
                    }
                }
                FacilityKind::Teleporter => {
                    if econ.resources.fuel > 16.0 && (combat_hysteresis || wall_close || hull.hp < hull.max_hp * 0.65) {
                        FacilityMode::Prioritized
                    } else if econ.resources.fuel > 24.0 {
                        FacilityMode::Normal
                    } else {
                        FacilityMode::Off
                    }
                }
                FacilityKind::TorpedoLauncher | FacilityKind::BlackholeGenerator => {
                    if econ.resources.fuel > 16.0 && (if was_on { combat_hysteresis } else { combat_imminent }) {
                        FacilityMode::Prioritized
                    } else {
                        FacilityMode::Off
                    }
                }
            };
            if mode != want_mode {
                out.push(Command::SetSlotMode {
                    slot_index: s_idx,
                    mode: want_mode,
                });
            }
        }
    }
}
