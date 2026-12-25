use crate::catalog::{BlueprintId, FacilityKind, SpecialProjectKind, SpecialProjectQueue, TechId};
use crate::combat::{DebrisField, MiniBlackhole};
use crate::engine::BIOMASS_PER_ACTIVE_POP_SEC;
use crate::math::{Rng, Vec2};
use crate::npc::{NonCivEntity, NonCivId, GUARDIAN_AGGRO_RADIUS};
use crate::physics::{
    default_planet_orbit, default_star_orbit, shortest_path_with_wormholes, DynamicTargets,
    SafetyForecast, SHIP_RADIUS, SIM_DT,
};
use crate::protocol::Command;
use crate::ship::{
    AiPersonality, CombatTarget, FacilitySlot, NavMode, OrbitFollowLock, RouteStop, ShipCombat,
    ShipEconomy, ShipHull, ShipId, ShipIntel, ShipMeta, ShipNav, ShipPhysics, ShipTech,
    FACILITY_SLOTS,
};
use crate::world::{
    Galaxy, GateStatus, PlanetKind, ProjectHost, GATE_ACTIVATE_TIME, GATE_DOCK_RADIUS,
    GATE_EXTRACT_RADIUS, WALL_DPS, WALL_GRACE_TIME, WORMHOLE_VISION_DISTANCE_FACTOR,
};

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
            TechId::ProximityMines,
            TechId::RailBallistics,
            TechId::PhaseFolding,
            TechId::SingularityForge,
            TechId::WidebandSensors,
            TechId::SolarCollectors,
        ],
        AiPersonality::Fabricator => &[
            TechId::CoreDrills,
            TechId::RapidFab,
            TechId::CompositeHull,
            TechId::RailBallistics,
            TechId::ProximityMines,
            TechId::PhaseFolding,
            TechId::SingularityForge,
            TechId::SolarCollectors,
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
    match personality {
        AiPersonality::Warlord => &[
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::BlackholeGenerator, 1, BlueprintId::SingularityGenerator, BlueprintId::SingularityGenerator),
            (FacilityKind::Artillery, 3, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
        ],
        AiPersonality::Archivist => &[
            (FacilityKind::Research, 3, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Residential, 2, BlueprintId::BioArcology, BlueprintId::HabitatModule),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
        ],
        AiPersonality::Nomad => &[
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Residential, 2, BlueprintId::BioArcology, BlueprintId::HabitatModule),
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Storage, 3, BlueprintId::DeepVault, BlueprintId::CargoHold),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Sentinel => &[
            (FacilityKind::MineLauncher, 1, BlueprintId::MineLauncher, BlueprintId::MineLauncher),
            (FacilityKind::BlackholeGenerator, 1, BlueprintId::SingularityGenerator, BlueprintId::SingularityGenerator),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Artillery, 3, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Fabricator => &[
            (FacilityKind::Factory, 2, BlueprintId::HeavyFabricator, BlueprintId::Fabricator),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
            (FacilityKind::BlackholeGenerator, 1, BlueprintId::SingularityGenerator, BlueprintId::SingularityGenerator),
            (FacilityKind::Artillery, 3, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Opportunist => &[
            (FacilityKind::Teleporter, 1, BlueprintId::PhaseTeleporter, BlueprintId::PhaseTeleporter),
            (FacilityKind::Repair, 1, BlueprintId::RepairBay, BlueprintId::RepairBay),
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Research, 3, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
        ],
    }
}

/// Evaluate combat readiness against formidable non-civ gate guardians.
/// Returns `(power_score, max_artillery_range)`.
fn combat_readiness(econ: &ShipEconomy, hull: &ShipHull) -> (f64, f64) {
    let mut weapon_score = 0.0;
    let mut max_arty_range = 0.0f64;
    let mut has_repair = false;
    let mut has_mine = false;
    let mut has_bh = false;
    for slot in &econ.slots {
        if let FacilitySlot::Active { module, .. } = slot {
            let spec = module.blueprint.spec();
            match spec.kind {
                FacilityKind::Artillery => {
                    weapon_score += if spec.tier >= 2 { 2.1 } else { 1.1 };
                    if let Some(w) = spec.weapon {
                        max_arty_range = max_arty_range.max(w.range);
                    }
                }
                FacilityKind::Drones => {
                    weapon_score += if spec.tier >= 2 { 1.5 } else { 0.8 };
                }
                FacilityKind::Repair => has_repair = true,
                FacilityKind::MineLauncher => has_mine = true,
                FacilityKind::BlackholeGenerator => has_bh = true,
                _ => {}
            }
        }
    }
    if has_repair {
        weapon_score += 0.9;
    }
    if has_mine {
        weapon_score += 0.8;
    }
    if has_bh {
        weapon_score += 0.9;
    }
    let hp_factor = (hull.hp / 180.0).min(1.6);
    (weapon_score * hp_factor, max_arty_range)
}

/// Visible hostile non-civ entity summary observed through strict Lv1 FoW.
#[derive(Clone, Copy)]
struct VisibleEntity {
    id: NonCivId,
    phys_dist: f64,
    pos: Vec2,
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
                FacilitySlot::Active { module, .. } | FacilitySlot::Equipping { module, .. } => {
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
        (AiPersonality::Warlord, FacilityKind::Artillery | FacilityKind::Drones) => 22,
        (AiPersonality::Archivist, FacilityKind::Research) => 28,
        (AiPersonality::Fabricator, FacilityKind::Factory | FacilityKind::Repair) => 24,
        (AiPersonality::Sentinel, FacilityKind::MineLauncher | FacilityKind::Artillery | FacilityKind::Repair) => 25,
        (AiPersonality::Nomad, FacilityKind::Drones | FacilityKind::Storage | FacilityKind::Residential) => 20,
        (AiPersonality::Opportunist, FacilityKind::Research | FacilityKind::Drones) => 22,
        _ => 10,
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
    for s in 0..FACILITY_SLOTS {
        if combat.cooldowns[s] > 0.0 {
            continue;
        }
        if let Some(bp) = econ.slots[s].active_blueprint() {
            let spec = bp.spec();
            if spec.kind == kind {
                if let Some(ab) = spec.ability {
                    if econ.resources.fuel >= ab.fuel_cost {
                        return Some((s, ab));
                    }
                }
            }
        }
    }
    None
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
    let has_factory = has_installed_facility(econ, FacilityKind::Factory);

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
        if spec.queue == SpecialProjectQueue::Manufacture && !has_factory {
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
    let wh_travel = ctx.techs[i].has_wormhole_travel();
    let max_dist = match ctx.personality {
        AiPersonality::Nomad | AiPersonality::Warlord | AiPersonality::Fabricator => 1850.0,
        _ => 1350.0,
    };

    let mut best: Option<(f64, u32)> = None;
    for d in ctx.debris {
        if !is_lv1_visible(ctx, ship.pos, d.pos) {
            continue;
        }
        let (dist, _) = shortest_path_with_wormholes(ship.pos, d.pos, ctx.galaxy, wh_travel);
        if dist > max_dist {
            continue;
        }
        let wall_dmg = estimate_wall_damage_routed(ctx, ship.pos, d.pos, cruise, 4.0, wh_travel);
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
        value += (d.modules.len() as f64) * 55.0;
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

fn plan_navigation(
    ctx: &AiContext<'_>,
    nearest_enemy: Option<(ShipId, f64, f64, Vec2)>,
    visible_entities: &[VisibleEntity],
    bio_frac: f64,
    out: &mut Vec<Command>,
) {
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
    let (combat_power, max_arty_range) = combat_readiness(econ, hull);
    let ready_for_guardians = combat_power >= 2.6
        && hull.hp >= hull.max_hp * 0.62
        && fuel >= 42.0;
    let critical_retreat = hull.hp < hull.max_hp * 0.36;
    let cruise: f64 = match ctx.personality {
        AiPersonality::Warlord | AiPersonality::Opportunist => 104.0,
        AiPersonality::Sentinel => 96.0,
        _ => 90.0,
    };
    let wh_travel = tech.has_wormhole_travel();
    let eta = |pos: Vec2| {
        let (dist, _) = shortest_path_with_wormholes(ship.pos, pos, ctx.galaxy, wh_travel);
        dist / (cruise * 0.82) + 4.0
    };
    let waypoint = |pos: Vec2| {
        let walls = ctx.galaxy.walls;
        RouteStop::Waypoint {
            x: pos.x.clamp(walls.min_x + 240.0, walls.max_x - 240.0),
            y: pos.y.clamp(walls.min_y + 240.0, walls.max_y - 240.0),
        }
    };

    // Visible guardian closest to us (for retreat or kiting maneuvers).
    let nearest_guardian = visible_entities
        .iter()
        .copied()
        .min_by(|a, b| a.phys_dist.total_cmp(&b.phys_dist));
    let gate_guardians = |gate_id: u8| -> (usize, Option<VisibleEntity>) {
        let mut count = 0usize;
        let mut weakest: Option<VisibleEntity> = None;
        for &e in visible_entities {
            if e.anchor_gate_id == Some(gate_id) {
                count += 1;
                if weakest.is_none_or(|w| e.hp < w.hp) {
                    weakest = Some(e);
                }
            }
        }
        (count, weakest)
    };
    let rival_near_gate = |gate_pos: Vec2| -> bool {
        nearest_enemy.is_some_and(|(_, _, _, epos)| {
            epos.dist_sq(gate_pos) <= GUARDIAN_AGGRO_RADIUS * GUARDIAN_AGGRO_RADIUS
        })
    };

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
                    if !prefer_unsurveyed
                        && matches!(current, Some(RouteStop::OrbitStar { star_id, .. }) if star_id == s.id)
                    {
                        0.0
                    } else {
                        shortest_path_with_wormholes(ship.pos, s.pos, ctx.galaxy, wh_travel).0
                    }
                };
                cost(a).total_cmp(&cost(b))
            })?;
        if let Some(stop @ RouteStop::OrbitStar { star_id, radius, .. }) = current {
            if star_id == orbit.id && (!refuel || radius <= 260.0) {
                return Some(stop);
            }
        }
        let (radius, direction) = default_star_orbit(&ship, orbit.pos, orbit.radius);
        Some(RouteStop::OrbitStar {
            star_id: orbit.id,
            radius: if refuel {
                (orbit.radius + 135.0).max(215.0)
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
            if let Some(stop @ RouteStop::OrbitPlanet { planet_id, .. }) = current {
                if planet_id == p.id {
                    return Some(stop);
                }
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
                    radius,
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
    let gate = |extraction_only: bool, allow_wall_dive: bool| {
        let mut best: Option<RouteStop> = None;
        let mut best_cost = f64::INFINITY;
        for g in &ctx.galaxy.gates {
            let status = is_lv1_visible(ctx, ship.pos, g.pos).then_some(g.status);
            let in_dock_range = ship.pos.dist_sq(g.pos) <= GATE_DOCK_RADIUS * GATE_DOCK_RADIUS;
            let travel = if in_dock_range { 0.0 } else { eta(g.pos) };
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
                    if !extraction_only && by_ship == ctx.ship_id =>
                {
                    ((GATE_ACTIVATE_TIME - progress).max(0.0), true, false)
                }
                _ if !extraction_only => (GATE_ACTIVATE_TIME, true, false),
                _ => continue,
            };
            if needs_crew && econ.resources.biomass < 0.75 + 0.08 * (travel + wait) {
                continue;
            }
            let wall_dmg =
                estimate_wall_damage_routed(ctx, ship.pos, g.pos, cruise, wait, wh_travel);
            if allow_wall_dive && (is_active_now || wait < 6.0) {
                if wall_dmg >= (hull.hp - 12.0).max(0.0) {
                    continue;
                }
            } else if arrival_clearance(ctx, g.pos, travel + wait) < 40.0
                && wall_dmg >= (hull.hp - 25.0).max(0.0)
            {
                continue;
            }

            let committed = matches!(current, Some(RouteStop::DockGate { gate_id }) if gate_id == g.id);
            if !in_dock_range
                && fuel < (if committed || is_active_now { 4.0 } else { 18.0 }) + upkeep * (travel + wait)
            {
                continue;
            }

            let (g_count, weakest_guardian) = gate_guardians(g.id);
            let rival_helping = rival_near_gate(g.pos);
            let stop = if is_active_now {
                RouteStop::DockGate { gate_id: g.id }
            } else if g_count > 0 {
                // Never blindly dock while guardians are alive unless we are desperate or almost done.
                let can_fight = ready_for_guardians || (rival_helping && hull.hp > hull.max_hp * 0.48 && fuel >= 28.0);
                if !can_fight {
                    continue;
                }
                let target_g = weakest_guardian.unwrap();
                // Kite at artillery standoff outside the guardians' deadly 420 km drone range!
                let standoff = if max_arty_range > 850.0 {
                    (max_arty_range * 0.78).clamp(620.0, 920.0)
                } else {
                    540.0
                };
                let away = (ship.pos - target_g.pos).normalized_or_zero();
                let dir = if away.len_sq() < 0.1 {
                    Vec2::new(1.0, 0.0)
                } else {
                    away
                };
                let orbit_tan = Vec2::new(-dir.y, dir.x);
                let kite_pt = target_g.pos + dir * standoff + orbit_tan * 220.0;
                waypoint(kite_pt)
            } else {
                // Gate is unobserved or cleared of guardians. If unobserved, approach only when
                // combat-ready (or if walls are closing in tightly and we must push our luck).
                let gate_seen = status.is_some();
                let late_wall_pressure = ctx.galaxy.walls.active
                    && ctx.galaxy.walls.distance_to_nearest(ship.pos) < 950.0;
                if !gate_seen && !ready_for_guardians && !late_wall_pressure {
                    continue;
                }
                RouteStop::DockGate { gate_id: g.id }
            };

            let guardian_penalty = (g_count as f64) * 18.0;
            let cost = travel + wait + guardian_penalty - if committed { 7.0 } else { 0.0 };
            if cost < best_cost {
                best = Some(stop);
                best_cost = cost;
            }
        }
        best
    };

    let future = ship.pos + ship.vel * 4.0;
    let wall_emergency = arrival_clearance(ctx, future, 4.0) < 230.0;
    let refueling = matches!(current, Some(RouteStop::OrbitStar { radius, star_id, .. })
        if radius <= 260.0 && !ctx.galaxy.stars[star_id as usize].is_pulsar);
    let sustained_at_planet = matches!(current, Some(RouteStop::OrbitPlanet { planet_id, .. })
        if econ.rates.extracting_planet == Some(planet_id) && econ.rates.fuel_net > 0.05);
    let working_sp = econ.active_special_project.is_some();
    // While actively completing a special project, only break orbit for genuinely critical fuel/food.
    let need_fuel = if working_sp {
        fuel < 10.0 && econ.rates.fuel_net <= 0.0
    } else {
        (fuel < 36.0 && !sustained_at_planet) || (refueling && fuel < 76.0)
    };
    let gathering_food = matches!(current, Some(RouteStop::OrbitPlanet { planet_id, .. })
        if ctx.galaxy.planets[planet_id as usize].kind == PlanetKind::Habitable);
    // More storage should not turn a quick supply run into a permanent orbit.
    let food_target = econ.caps.biomass.min(140.0);
    let need_food = if working_sp {
        econ.resources.biomass < 10.0 && econ.rates.flows.biomass_in_planet == 0.0
    } else {
        econ.resources.biomass < food_target * if gathering_food { 0.85 } else { 0.30 }
    };

    // Always check if we can extract through an active gate FIRST (even if currently outside the wall!).
    let urgent_gate_extract = gate(true, true);
    let gate_cipher_sp = if !can_activate {
        pick_best_special_project(ctx, cruise, upkeep, true)
    } else {
        None
    };
    let active_sp = pick_best_special_project(ctx, cruise, upkeep, false);

    // Retreat immediately if getting hammered by guardians while unable to extract!
    let guardian_retreat = nearest_guardian.and_then(|g| {
        if g.phys_dist < 880.0 && (critical_retreat || (!ready_for_guardians && g.phys_dist < 620.0)) {
            pick_escape_wormhole(ctx, cruise, Some(g.pos), 900.0).or_else(|| {
                let away = (ship.pos - g.pos).normalized_or_zero();
                let dir = if away.len_sq() < 0.1 { Vec2::new(1.0, 0.0) } else { away };
                Some(waypoint(ship.pos + dir * 1350.0))
            })
        } else {
            None
        }
    });

    let desired = (if let Some(extract_stop) = urgent_gate_extract {
        Some(extract_stop)
    } else if wall_emergency {
        // Check if we can survive activating a nearby cleared gate even while near/outside wall,
        // or escape instantly through a nearby stabilized wormhole into safe space;
        // otherwise burn inward toward safety!
        if can_activate {
            gate(false, true)
        } else {
            None
        }
        .or_else(|| pick_escape_wormhole(ctx, cruise, None, 1350.0))
        .or_else(|| {
            let inward = -ship.pos.normalized_or_zero();
            Some(waypoint(ship.pos + inward * 1250.0))
        })
    } else if let Some(retreat_stop) = guardian_retreat {
        Some(retreat_stop)
    } else {
        gate(true, false)
            .or_else(|| {
                if can_activate && (!need_food || econ.rates.docking_gate.is_some()) {
                    gate(false, true)
                } else {
                    None
                }
            })
            .or_else(|| if need_fuel { star_orbit(false, true, false) } else { None })
            .or_else(|| {
                if need_food {
                    planet_orbit(PlanetKind::Habitable)
                        .or_else(|| pick_best_debris(ctx, cruise, need_fuel, true))
                        .or_else(|| star_orbit(false, false, true))
                        .or_else(|| can_activate.then(|| gate(false, true)).flatten())
                } else {
                    None
                }
            })
            .or_else(|| {
                // Stay committed to finish any active special project before chasing anything else!
                if working_sp {
                    return active_sp.as_ref().map(|(_, _, stop, _)| *stop);
                }
                None
            })
            .or_else(|| {
                // High priority: pursue any discovered Gate Cipher project until we unlock Warp Gate Activation!
                gate_cipher_sp.as_ref().map(|(_, _, stop, _)| *stop)
            })
            .or_else(|| {
                // Commit to discovered special projects across ALL personalities (huge tech/module/resource value!).
                active_sp.as_ref().map(|(_, _, stop, _)| *stop)
            })
            .or_else(|| {
                // High-value debris harvest across full Lv1 vision!
                pick_best_debris(ctx, cruise, need_fuel, need_food)
            })
            .or_else(|| {
                // If we have the gate key but aren't yet combat-ready for guardians, mine minerals
                // or refuel to finish building combat modules before assaulting a gate!
                if can_activate && !ready_for_guardians {
                    return (econ.resources.mineral < 78.0)
                        .then(|| planet_orbit(PlanetKind::Rocky))
                        .flatten()
                        .or_else(|| star_orbit(false, true, false));
                }
                if can_activate {
                    return star_orbit(false, true, false);
                }
                None
            })
            .or_else(|| match ctx.personality {
                AiPersonality::Warlord => nearest_enemy
                    .and_then(|(target_id, _phys_dist, travel_dist, _)| {
                        (travel_dist < intel.sensor_range * 1.15
                            && fuel > 48.0
                            && hull.hp > hull.max_hp * 0.42)
                            .then_some(RouteStop::FollowShip {
                                target_id,
                                stand_off: 320.0,
                            })
                    })
                    .or_else(|| active_sp.as_ref().map(|(_, _, stop, _)| *stop))
                    .or_else(|| star_orbit(false, false, true)),
                AiPersonality::Nomad => {
                    if let Some((_, phys_dist, _, pos)) =
                        nearest_enemy.filter(|(_, phys_dist, _, _)| *phys_dist < 780.0)
                    {
                        return pick_escape_wormhole(ctx, cruise, Some(pos), 950.0).or_else(|| {
                            Some(waypoint(
                                ship.pos + (ship.pos - pos).normalized_or_zero() * (1750.0 - phys_dist),
                            ))
                        });
                    }
                    (econ.resources.mineral < 65.0)
                        .then(|| planet_orbit(PlanetKind::Rocky))
                        .flatten()
                        .or_else(|| pick_wormhole_recon_stop(ctx, cruise, upkeep))
                        .or_else(|| star_orbit(false, false, true))
                }
                AiPersonality::Archivist => star_orbit(false, false, true)
                    .or_else(|| pick_wormhole_recon_stop(ctx, cruise, upkeep))
                    .or_else(|| {
                        star_orbit(true, false, false).filter(|stop| match *stop {
                            RouteStop::OrbitStar { star_id, .. } => {
                                let travel = eta(ctx.galaxy.stars[star_id as usize].pos);
                                fuel > 24.0 + upkeep * (travel + 12.0) && travel < 34.0
                            }
                            _ => false,
                        })
                    }),
                AiPersonality::Fabricator => (econ.resources.mineral < 88.0)
                    .then(|| planet_orbit(PlanetKind::Rocky))
                    .flatten()
                    .or_else(|| star_orbit(false, false, true)),
                AiPersonality::Sentinel => active_sp
                    .as_ref()
                    .map(|(_, _, stop, _)| *stop)
                    .or_else(|| {
                        // Build up minerals & scout for Gate Ciphers first; only stage near a gate
                        // when combat-ready to clear/contest guardians!
                        if !ready_for_guardians {
                            return (econ.resources.mineral < 82.0)
                                .then(|| planet_orbit(PlanetKind::Rocky))
                                .flatten()
                                .or_else(|| star_orbit(false, false, true));
                        }
                        if fuel > 55.0 && bio_frac > 0.45 {
                            gate(false, false)
                        } else {
                            None
                        }
                    })
                    .or_else(|| star_orbit(false, false, true)),
                AiPersonality::Opportunist => active_sp
                    .as_ref()
                    .map(|(_, _, stop, _)| *stop)
                    .or_else(|| pick_wormhole_recon_stop(ctx, cruise, upkeep))
                    .or_else(|| star_orbit(false, false, true))
                    .or_else(|| star_orbit(true, false, false)),
            })
            .or_else(|| star_orbit(false, false, false))
    })
    .unwrap_or_else(|| waypoint(Vec2::ZERO));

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
        wormhole_stabilized: tech.has_wormhole_travel(),
        facility_upkeep: upkeep,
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
    let combat = &ctx.combats[idx];

    // 1. Scan Lv1-visible enemies & non-civ hostiles (respecting cosmic dust, cross-wormhole vision, + pulsar exposure).
    // Track both physical distance (weapons/abilities) and wormhole-routed travel distance (pursuit).
    let wh_travel = tech.has_wormhole_travel();
    let mut nearest_enemy: Option<(ShipId, f64, f64, Vec2)> = None;
    for (other_idx, other_phys) in ctx.physics.iter().enumerate() {
        if other_idx == idx || !other_phys.alive || other_phys.extracted {
            continue;
        }
        if is_lv1_visible(ctx, phys.pos, other_phys.pos) {
            let phys_d = phys.pos.dist(other_phys.pos);
            let (travel_d, _) =
                shortest_path_with_wormholes(phys.pos, other_phys.pos, ctx.galaxy, wh_travel);
            if nearest_enemy.map(|(_, _, best_t, _)| travel_d < best_t).unwrap_or(true) {
                nearest_enemy = Some((other_idx as ShipId, phys_d, travel_d, other_phys.pos));
            }
        }
    }
    let mut visible_entities: Vec<VisibleEntity> = Vec::new();
    for entity in ctx.entities {
        if !entity.alive {
            continue;
        }
        if is_lv1_visible(ctx, phys.pos, entity.pos) {
            visible_entities.push(VisibleEntity {
                id: entity.id,
                phys_dist: phys.pos.dist(entity.pos),
                pos: entity.pos,
                hp: entity.hp,
                anchor_gate_id: entity.anchor_gate_id(),
            });
        }
    }
    // Prefer the weakest visible guardian within weapon range for focused kills.
    let best_guardian = visible_entities
        .iter()
        .copied()
        .filter(|e| e.phys_dist <= 1250.0)
        .min_by(|a, b| {
            let sa = a.hp + a.phys_dist * 0.25;
            let sb = b.hp + b.phys_dist * 0.25;
            sa.total_cmp(&sb)
        });
    let nearest_guardian = visible_entities
        .iter()
        .copied()
        .min_by(|a, b| a.phys_dist.total_cmp(&b.phys_dist));

    // 2. Active crew ratio management.
    let bio_frac = econ.resources.biomass / econ.caps.biomass.max(1.0);
    let can_activate = tech.has(TechId::WarpGateActivation);
    // Budget workers, not a fraction of a growing population. Aim to bank
    // 40% of a harvest; away from a planet allow for travel and a gate channel.
    let harvest = econ.rates.flows.biomass_in_planet;
    let burn_budget = if harvest > 0.0 {
        harvest * 0.60
    } else {
        (econ.resources.biomass - 1.0) / (45.0 + GATE_ACTIVATE_TIME)
    };
    let sustainable = burn_budget / (BIOMASS_PER_ACTIVE_POP_SEC * tech.bio_efficiency_mult());
    let desired_crew = sustainable.clamp(1.5, econ.population);
    let crew = econ.active_ratio * econ.population;
    if econ.resources.biomass > 0.5 && ((crew - desired_crew).abs() > 0.5 || crew < 1.0)
    {
        out.push(Command::SetActivePopRatio {
            ratio: desired_crew / econ.population,
        });
    }

    // 3. Equip inventory modules (and swap out lower-priority T1 modules when full!).
    if !econ.inventory.is_empty() {
        // Pick highest-value item in inventory.
        let best_item = econ
            .inventory
            .iter()
            .max_by_key(|m| module_priority_score(m.blueprint, ctx.personality))
            .copied();
        if let Some(item) = best_item {
            if let Some(empty_idx) = econ.slots.iter().position(|s| s.is_empty()) {
                out.push(Command::EquipModule {
                    slot_index: empty_idx,
                    item_id: item.item_id,
                });
            } else {
                let item_score = module_priority_score(item.blueprint, ctx.personality);
                let replace_slot = econ
                    .slots
                    .iter()
                    .enumerate()
                    .filter_map(|(s_idx, slot)| match slot {
                        FacilitySlot::Active { module, .. } => {
                            let s_score = module_priority_score(module.blueprint, ctx.personality);
                            (item_score >= s_score + 16).then_some((s_score, s_idx))
                        }
                        _ => None,
                    })
                    .min_by_key(|&(score, _)| score);
                if let Some((_, slot_index)) = replace_slot {
                    out.push(Command::EquipModule {
                        slot_index,
                        item_id: item.item_id,
                    });
                }
            }
        }
    }

    // 4. Special Project execution when orbiting an uncompleted anomaly/artifact.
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
                SpecialProjectQueue::Manufacture => has_installed_facility(econ, FacilityKind::Factory),
            };
            if can_run {
                out.push(Command::StartSpecialProject { project_id: sp.id });
                active_sp_queue = Some(queue);
            }
        }
    }

    // 5. Queue factory builds efficiently whenever minerals & reasonable fuel reserve exist.
    let hull_damaged = hull.hp < hull.max_hp * 0.85;
    if econ.factory_queue.is_empty() && active_sp_queue != Some(SpecialProjectQueue::Manufacture) {
        if let Some(bp) = desired_blueprint(ctx.personality, econ, tech, hull_damaged) {
            let cost = bp.spec().build_cost;
            let fuel_reserve = if can_activate { 26.0 } else { 32.0 };
            if econ.resources.can_afford(&cost) && econ.resources.fuel >= cost.fuel + fuel_reserve {
                out.push(Command::QueueFactory { blueprint: bp });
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

    // 7. Combat targeting + Active Abilities (Teleport, Mini Blackhole, Mine).
    let aggressive = matches!(
        ctx.personality,
        AiPersonality::Warlord | AiPersonality::Sentinel
    );
    let mut used_ability = false;

    // 7a. Clutch Teleport onto an Active Warp Gate for instant extraction!
    if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::Teleporter) {
        for g in &ctx.galaxy.gates {
            if is_lv1_visible(ctx, phys.pos, g.pos)
                && matches!(g.status, GateStatus::Active { .. })
                && phys.pos.dist(g.pos) <= ab.range + GATE_EXTRACT_RADIUS * 0.7
            {
                if let Some(pt) = safe_blink_point(ctx, g.pos, phys.pos, ab.range) {
                    out.push(Command::Teleport { x: pt.x, y: pt.y });
                    used_ability = true;
                    break;
                }
            }
        }
    }

    // 7b. Emergency inward Teleport if outside the Death Wall!
    if !used_ability && ctx.galaxy.walls.is_outside(phys.pos) {
        if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::Teleporter) {
            let inward = -phys.pos.normalized_or_zero();
            if let Some(pt) = safe_blink_point(ctx, phys.pos + inward * ab.range, phys.pos, ab.range)
            {
                out.push(Command::Teleport { x: pt.x, y: pt.y });
                used_ability = true;
            }
        }
    }

    // 7c. Mini Blackhole tactical deployment (disrupt enemy gate activator or trap enemy ship!).
    if !used_ability {
        if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::BlackholeGenerator) {
            if econ.resources.fuel >= ab.fuel_cost + 18.0 {
                // Priority 1: disrupt any rival activating a gate within range!
                let mut bh_target: Option<Vec2> = None;
                for g in &ctx.galaxy.gates {
                    if let GateStatus::Activating { by_ship, .. } = g.status {
                        if by_ship != ctx.ship_id && is_lv1_visible(ctx, phys.pos, g.pos) {
                            let d = phys.pos.dist(g.pos);
                            if d <= ab.range + 160.0 {
                                let offset = (g.pos - phys.pos).normalized_or_zero() * 65.0;
                                bh_target = Some(g.pos + offset);
                                break;
                            }
                        }
                    }
                }
                // Priority 2: trap / disrupt nearest enemy or guardian in combat or cover retreat!
                if bh_target.is_none() {
                    let hostile_pos = nearest_enemy
                        .map(|(_, dist, _, epos)| (dist, epos))
                        .or_else(|| best_guardian.map(|g| (g.phys_dist, g.pos)));
                    if let Some((dist, epos)) = hostile_pos {
                        if dist <= ab.range + 120.0 && dist >= 160.0 {
                            let retreating = hull.hp < hull.max_hp * 0.45
                                || ctx.personality == AiPersonality::Nomad;
                            let place = if retreating {
                                // Drop between self and pursuer.
                                phys.pos + (epos - phys.pos) * 0.65
                            } else {
                                // Drop slightly ahead of target to slingshot / trap them!
                                epos + (epos - phys.pos).normalized_or_zero() * 55.0
                            };
                            bh_target = Some(place);
                        }
                    }
                }
                if let Some(target) = bh_target {
                    let clamped = phys.pos + (target - phys.pos).clamped_len(ab.range);
                    let safe_from_star = !ctx
                        .galaxy
                        .stars
                        .iter()
                        .any(|s| s.pos.dist(clamped) < s.radius + 55.0);
                    if safe_from_star && clamped.dist(phys.pos) > 130.0 {
                        out.push(Command::SpawnBlackhole {
                            x: clamped.x,
                            y: clamped.y,
                        });
                        used_ability = true;
                    }
                }
            }
        }
    }

    // 7d. Combat targeting (enemy civ ships + non-civ Gate Guardians), battle blink, and mines.
    let prefer_guardian = best_guardian.is_some_and(|g| {
        nearest_enemy.is_none_or(|(_, edist, _, _)| g.phys_dist < edist * 0.9 || edist > 1050.0)
    });
    if prefer_guardian {
        let g = best_guardian.unwrap();
        if combat.target != Some(CombatTarget::Entity { id: g.id }) {
            out.push(Command::SetTargetEntity {
                target_id: Some(g.id),
            });
        }
        // Escape blink if guardians drop our HP dangerously low!
        if !used_ability && hull.hp < hull.max_hp * 0.40 && g.phys_dist < 850.0 {
            if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::Teleporter) {
                let away = (phys.pos - g.pos).normalized_or_zero();
                if let Some(pt) =
                    safe_blink_point(ctx, phys.pos + away * ab.range, phys.pos, ab.range)
                {
                    out.push(Command::Teleport { x: pt.x, y: pt.y });
                }
            }
        }
        // Deploy mines into approaching guardians!
        if g.phys_dist < 500.0 {
            let has_mine_ready = (0..FACILITY_SLOTS).any(|s| {
                econ.slots[s]
                    .active_blueprint()
                    .map(|bp| bp.spec().kind == FacilityKind::MineLauncher)
                    .unwrap_or(false)
                    && combat.cooldowns[s] <= 0.0
            });
            if has_mine_ready && econ.resources.fuel > 12.0 {
                let dir = (g.pos - phys.pos).normalized_or_zero();
                out.push(Command::DeployMine {
                    dir_x: dir.x,
                    dir_y: dir.y,
                });
            }
        }
    } else if let Some((eid, dist, _, epos)) = nearest_enemy {
        if combat.target != Some(CombatTarget::Ship { id: eid }) {
            if aggressive || dist < 1050.0 {
                out.push(Command::SetTargetShip {
                    target_id: Some(eid),
                });
            }
        }
        // Tactical combat blink (escape when hurt, or flank into weapon range as Warlord).
        if !used_ability {
            if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::Teleporter) {
                if hull.hp < hull.max_hp * 0.42 && dist < 850.0 {
                    let away = (phys.pos - epos).normalized_or_zero();
                    if let Some(pt) =
                        safe_blink_point(ctx, phys.pos + away * ab.range, phys.pos, ab.range)
                    {
                        out.push(Command::Teleport { x: pt.x, y: pt.y });
                    }
                } else if ctx.personality == AiPersonality::Warlord
                    && dist > 480.0
                    && dist < 960.0
                    && econ.resources.fuel > ab.fuel_cost + 35.0
                    && hull.hp > hull.max_hp * 0.65
                {
                    let to_e = (epos - phys.pos).normalized_or_zero();
                    let flank = Vec2::new(-to_e.y, to_e.x);
                    let desired = epos - to_e * 280.0 + flank * 160.0;
                    if let Some(pt) = safe_blink_point(ctx, desired, phys.pos, ab.range) {
                        out.push(Command::Teleport { x: pt.x, y: pt.y });
                    }
                }
            }
        }

        // Deploy mine if enemy is closing in and we have a ready MineLauncher!
        if dist < 460.0 {
            let has_mine_ready = (0..FACILITY_SLOTS).any(|s| {
                econ.slots[s]
                    .active_blueprint()
                    .map(|bp| bp.spec().kind == FacilityKind::MineLauncher)
                    .unwrap_or(false)
                    && combat.cooldowns[s] <= 0.0
            });
            if has_mine_ready && econ.resources.fuel > 12.0 {
                let dir = (epos - phys.pos).normalized_or_zero();
                out.push(Command::DeployMine {
                    dir_x: dir.x,
                    dir_y: dir.y,
                });
            }
        }
    } else if combat.target.is_some() {
        out.push(Command::SetTargetShip { target_id: None });
    }

    // 8. Smart facility power management: disable idle slots to save fuel upkeep & concentrate crew!
    let fuel_frac = econ.resources.fuel / econ.caps.fuel.max(1.0);
    let running_mfg_sp = active_sp_queue == Some(SpecialProjectQueue::Manufacture);
    let running_res_sp = active_sp_queue == Some(SpecialProjectQueue::Research);
    let factory_needed = !econ.factory_queue.is_empty() || running_mfg_sp;
    let repair_needed = hull.hp < hull.max_hp - 1.0 && econ.resources.fuel > 16.0;
    let res_needed = econ.population < econ.max_population * 0.97 && bio_frac > 0.22;
    let combat_near = nearest_enemy.is_some_and(|(_, d, _, _)| d < 1250.0)
        || nearest_guardian.is_some_and(|g| g.phys_dist < 1250.0);
    let drones_near = nearest_enemy.is_some_and(|(_, d, _, _)| d < 1150.0)
        || nearest_guardian.is_some_and(|g| g.phys_dist < 1150.0);

    for (s_idx, slot) in econ.slots.iter().enumerate() {
        if let FacilitySlot::Active { module, enabled } = slot {
            let want_on = match module.blueprint.spec().kind {
                FacilityKind::Factory => factory_needed && fuel_frac > if running_mfg_sp { 0.05 } else { 0.14 },
                FacilityKind::Repair => repair_needed,
                FacilityKind::Residential => res_needed && !running_res_sp && !running_mfg_sp,
                FacilityKind::Artillery => combat_near && fuel_frac > 0.16,
                FacilityKind::Drones => drones_near && fuel_frac > 0.14,
                FacilityKind::Research => {
                    (running_res_sp || research_needed)
                        && fuel_frac > if running_res_sp { 0.05 } else { 0.12 }
                }
                FacilityKind::Storage => true,
                FacilityKind::MineLauncher
                | FacilityKind::Teleporter
                | FacilityKind::BlackholeGenerator => econ.resources.fuel > 14.0,
            };
            if *enabled != want_on {
                out.push(Command::ToggleSlot {
                    slot_index: s_idx,
                    enabled: want_on,
                });
            }
        }
    }

    plan_navigation(ctx, nearest_enemy, &visible_entities, bio_frac, out);
}
