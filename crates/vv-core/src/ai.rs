use crate::catalog::{BlueprintId, FacilityKind, TechId};
use crate::combat::DebrisField;
use crate::engine::BIOMASS_PER_ACTIVE_POP_SEC;
use crate::math::{Rng, Vec2};
use crate::physics::{default_planet_orbit, default_star_orbit, DynamicTargets, SafetyForecast, SIM_DT};
use crate::protocol::Command;
use crate::ship::{
    AiPersonality, FacilitySlot, NavMode, RouteStop, ShipCombat, ShipEconomy, ShipHull, ShipId,
    ShipIntel, ShipMeta, ShipNav, ShipPhysics, ShipTech, FACILITY_SLOTS,
};
use crate::world::{Galaxy, GateStatus, PlanetKind, GATE_ACTIVATE_TIME, GATE_DOCK_RADIUS, WALL_GRACE_TIME};

/// Homogeneous AI decision engine: inspects ONLY what the AI ship itself can see (fog of war),
/// and emits the exact same `Command`s as a human player.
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
    pub debris: &'a [DebrisField],
}

const GATE_RESEARCH: [TechId; 4] = [
    TechId::WarpGateActivation,
    TechId::AncientCipher,
    TechId::WidebandSensors,
    TechId::IonInjectors,
];

fn tech_priority(personality: AiPersonality) -> &'static [TechId] {
    match personality {
        AiPersonality::Warlord => &[
            TechId::IonInjectors,
            TechId::RailBallistics,
            TechId::SwarmGuidance,
            TechId::CompositeHull,
            TechId::SolarCollectors,
        ],
        AiPersonality::Archivist => &[
            TechId::DeepScanArray,
            TechId::QuantumOptics,
            TechId::SolarCollectors,
        ],
        AiPersonality::Nomad => &[
            TechId::ClosedLoopBio,
            TechId::SwarmGuidance,
            TechId::DeepScanArray,
        ],
        AiPersonality::Sentinel => &[
            TechId::CoreDrills,
            TechId::ProximityMines,
            TechId::SolarCollectors,
            TechId::RailBallistics,
            TechId::CompositeHull,
        ],
        AiPersonality::Fabricator => &[
            TechId::CoreDrills,
            TechId::RapidFab,
            TechId::CompositeHull,
            TechId::RailBallistics,
            TechId::SolarCollectors,
        ],
    }
}

fn desired_blueprint(
    personality: AiPersonality,
    econ: &ShipEconomy,
    tech: &ShipTech,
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

    let targets: &[(FacilityKind, usize, BlueprintId, BlueprintId)] = match personality {
        AiPersonality::Warlord => &[
            (FacilityKind::Artillery, 3, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
        ],
        AiPersonality::Archivist => &[
            (FacilityKind::Research, 4, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Residential, 2, BlueprintId::BioArcology, BlueprintId::HabitatModule),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
        ],
        AiPersonality::Nomad => &[
            (FacilityKind::Residential, 3, BlueprintId::BioArcology, BlueprintId::HabitatModule),
            (FacilityKind::Drones, 3, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Storage, 3, BlueprintId::DeepVault, BlueprintId::CargoHold),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Sentinel => &[
            (FacilityKind::MineLauncher, 1, BlueprintId::MineLauncher, BlueprintId::MineLauncher),
            (FacilityKind::Artillery, 3, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Drones, 2, BlueprintId::SwarmDrones, BlueprintId::DefenseDrones),
            (FacilityKind::Research, 2, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
        AiPersonality::Fabricator => &[
            (FacilityKind::Factory, 2, BlueprintId::HeavyFabricator, BlueprintId::Fabricator),
            (FacilityKind::Storage, 2, BlueprintId::DeepVault, BlueprintId::CargoHold),
            (FacilityKind::Artillery, 2, BlueprintId::RailArtillery, BlueprintId::LightArtillery),
            (FacilityKind::Research, 3, BlueprintId::QuantumObservatory, BlueprintId::ResearchLab),
        ],
    };

    for &(kind, want, t2, t1) in targets {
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

fn arrival_clearance(ctx: &AiContext<'_>, pos: Vec2, travel_time: f64) -> f64 {
    let mut walls = ctx.galaxy.walls;
    let closing_time = (travel_time - (WALL_GRACE_TIME - ctx.time).max(0.0)).max(0.0);
    walls.step(ctx.time + travel_time, closing_time, ctx.galaxy.wall_min_half);
    walls.distance_to_nearest(pos)
}

fn same_destination(a: RouteStop, b: RouteStop) -> bool {
    match (a, b) {
        (RouteStop::OrbitStar { star_id: a, radius: ar, .. },
         RouteStop::OrbitStar { star_id: b, radius: br, .. }) => a == b && (ar - br).abs() < 35.0,
        (RouteStop::OrbitPlanet { planet_id: a, .. }, RouteStop::OrbitPlanet { planet_id: b, .. }) => a == b,
        (RouteStop::DockGate { gate_id: a }, RouteStop::DockGate { gate_id: b }) => a == b,
        (RouteStop::FollowShip { target_id: a, .. }, RouteStop::FollowShip { target_id: b, .. }) => a == b,
        (RouteStop::LootDebris { debris_id: a }, RouteStop::LootDebris { debris_id: b }) => a == b,
        (RouteStop::Waypoint { x: ax, y: ay }, RouteStop::Waypoint { x: bx, y: by }) => {
            crate::math::hypot(ax - bx, ay - by) < 280.0
        }
        _ => false,
    }
}

fn plan_navigation(
    ctx: &AiContext<'_>,
    nearest_enemy: Option<(ShipId, f64, Vec2)>,
    bio_frac: f64,
    out: &mut Vec<Command>,
) {
    let i = ctx.ship_id as usize;
    let ship = ctx.physics[i];
    let nav = &ctx.navs[i];
    let econ = &ctx.economies[i];
    let tech = &ctx.techs[i];
    let intel = &ctx.intels[i];
    let fuel = econ.resources.fuel;
    let upkeep = econ.rates.flows.fuel_out_facilities;
    let current = nav.route.last().copied().filter(|_| nav.mode != NavMode::Manual);
    let can_activate = tech.has(TechId::WarpGateActivation);
    let cruise: f64 = match ctx.personality {
        AiPersonality::Warlord | AiPersonality::Sentinel => 96.0,
        _ => 88.0,
    };
    let sensor_sq = intel.sensor_range * intel.sensor_range;
    let visible = |pos: Vec2| ship.pos.dist_sq(pos) <= sensor_sq || ctx.galaxy.is_pulsar_exposed(pos);
    let eta = |pos: Vec2| ship.pos.dist(pos) / (cruise * 0.82) + 4.0;
    let waypoint = |pos: Vec2| {
        let walls = ctx.galaxy.walls;
        RouteStop::Waypoint {
            x: pos.x.clamp(walls.min_x + 240.0, walls.max_x - 240.0),
            y: pos.y.clamp(walls.min_y + 240.0, walls.max_y - 240.0),
        }
    };

    let star_orbit = |pulsar: bool, refuel: bool| {
        let orbit = ctx.galaxy.stars.iter()
            .filter(|s| s.is_pulsar == pulsar)
            .filter(|s| arrival_clearance(ctx, s.pos, eta(s.pos) + 16.0) > 395.0)
            // Don't trade a viable committed orbit for a marginally nearer one.
            .min_by(|a, b| {
                let cost = |s: &crate::world::Star| {
                    if matches!(current, Some(RouteStop::OrbitStar { star_id, .. }) if star_id == s.id) {
                        0.0
                    } else {
                        ship.pos.dist_sq(s.pos)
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
            radius: if refuel { (orbit.radius + 145.0).max(225.0) } else { radius.max(260.0) },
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
            if arrival_clearance(ctx, host.pos, travel + 16.0) < p.orbit_range + 170.0 {
                continue;
            }
            if let Some(stop @ RouteStop::OrbitPlanet { planet_id, .. }) = current {
                if planet_id == p.id {
                    return Some(stop);
                }
            }
            let reserve = if host.is_pulsar { 29.0 } else { 15.0 };
            if fuel < reserve + upkeep * travel {
                continue;
            }
            // Favor nearby sources that can sustain a working economy over
            // remote targets or plants in a pulsar's fuel desert.
            let cost = travel + if host.is_pulsar { 17.0 } else { 0.0 };
            if cost < best {
                let (radius, direction) = default_planet_orbit(ship.pos, ship.vel, pos, p.velocity_at(ctx.time), p.radius);
                choice = Some(RouteStop::OrbitPlanet { planet_id: p.id, radius, direction });
                best = cost;
            }
        }
        choice
    };
    let on_gate_study = tech.active_projects.contains(&TechId::WarpGateActivation);
    let gate_staging = ctx.personality == AiPersonality::Sentinel && on_gate_study
        && tech.progress[TechId::WarpGateActivation.index()] > TechId::WarpGateActivation.spec().cost * 0.42;
    let gate = |extraction_only: bool| {
        let mut best = None;
        let mut best_cost = f64::INFINITY;
        for g in &ctx.galaxy.gates {
            let status = visible(g.pos).then(|| g.status);
            let in_dock_range = ship.pos.dist_sq(g.pos) <= GATE_DOCK_RADIUS * GATE_DOCK_RADIUS;
            let travel = if in_dock_range { 0.0 } else { eta(g.pos) };
            let (wait, needs_crew) = match status {
                Some(GateStatus::Active { closes_at_tick })
                    if ctx.time + travel < closes_at_tick as f64 * SIM_DT => (0.0, false),
                Some(GateStatus::Activating { by_ship, progress })
                    if by_ship != ctx.ship_id && progress > 0.0 =>
                {
                    // Intercept while the channel is still vulnerable.
                    (GATE_ACTIVATE_TIME - progress, false)
                }
                Some(GateStatus::Activating { by_ship, progress })
                    if !extraction_only && by_ship == ctx.ship_id =>
                {
                    (GATE_ACTIVATE_TIME - progress, true)
                }
                _ if !extraction_only => (GATE_ACTIVATE_TIME, true),
                _ => continue,
            };
            if needs_crew && econ.resources.biomass < 0.75 + 0.08 * (travel + wait) {
                continue;
            }
            if arrival_clearance(ctx, g.pos, travel + wait) < 45.0 {
                continue;
            }
            let committed = matches!(current, Some(RouteStop::DockGate { gate_id }) if gate_id == g.id);
            if !in_dock_range
                && fuel < (if committed { 5.0 } else { 19.0 }) + upkeep * (travel + wait)
            {
                continue;
            }
            let cost = travel + wait - if committed { 7.0 } else { 0.0 };
            if cost < best_cost {
                best = Some(RouteStop::DockGate { gate_id: g.id });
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
    let need_fuel = (fuel < 38.0 && !sustained_at_planet) || (refueling && fuel < 78.0);
    let gathering_food = matches!(current, Some(RouteStop::OrbitPlanet { planet_id, .. })
        if ctx.galaxy.planets[planet_id as usize].kind == PlanetKind::Habitable);
    let need_food = if can_activate {
        econ.resources.biomass < 10.0
    } else {
        bio_frac < if gathering_food { 0.75 } else { 0.44 }
    };

    let desired = (if wall_emergency {
        let inward = -ship.pos.normalized_or_zero();
        Some(waypoint(ship.pos + inward * 1250.0))
    } else {
        gate(true)
            .or_else(|| {
                if can_activate || (gate_staging && econ.resources.biomass >= 10.0) {
                    gate(false)
                } else {
                    None
                }
            })
            .or_else(|| if need_fuel { star_orbit(false, true) } else { None })
            .or_else(|| {
                if need_food {
                    planet_orbit(PlanetKind::Habitable).or_else(|| star_orbit(false, true))
                } else {
                    None
                }
            })
            .or_else(|| if can_activate { star_orbit(false, true) } else { None })
            .or_else(|| {
                if let Some(debris) = ctx.debris.iter()
                    .filter(|d| d.pos.dist_sq(ship.pos) < 420.0 * 420.0 && visible(d.pos))
                    .filter(|d| d.resources.fuel > 6.0 || d.resources.biomass > 10.0 || !d.modules.is_empty())
                    .min_by(|a, b| a.pos.dist_sq(ship.pos).total_cmp(&b.pos.dist_sq(ship.pos)))
                {
                    return Some(RouteStop::LootDebris { debris_id: debris.id });
                }
                match ctx.personality {
                    AiPersonality::Warlord => nearest_enemy.and_then(|(target_id, dist, _)| {
                        (dist < intel.sensor_range && fuel > 60.0).then_some(RouteStop::FollowShip { target_id, stand_off: 320.0 })
                    }),
                    AiPersonality::Nomad => {
                        if let Some((_, dist, pos)) = nearest_enemy.filter(|(_, dist, _)| *dist < 720.0) {
                            return Some(waypoint(ship.pos + (ship.pos - pos).normalized_or_zero() * (1750.0 - dist)));
                        }
                        (econ.resources.mineral < 55.0).then(|| planet_orbit(PlanetKind::Rocky)).flatten()
                    }
                    AiPersonality::Archivist => {
                        star_orbit(true, false).filter(|stop| match *stop {
                            RouteStop::OrbitStar { star_id, .. } => {
                                let travel = eta(ctx.galaxy.stars[star_id as usize].pos);
                                fuel > 30.0 + upkeep * (travel + 18.0) && travel < 26.0
                            }
                            _ => false,
                        })
                    }
                    AiPersonality::Fabricator => {
                        (econ.resources.mineral < 65.0).then(|| planet_orbit(PlanetKind::Rocky)).flatten()
                    }
                    AiPersonality::Sentinel => None,
                }
            })
            .or_else(|| star_orbit(false, false))
    }).unwrap_or_else(|| waypoint(Vec2::ZERO));
    let change = current.is_none_or(|cur| !same_destination(cur, desired)).then_some(desired);

    // Only roll out courses when a star is close enough to matter. A settled
    // orbit needs no recurring probe or route allocation.
    let reach = ship.vel.len() * SafetyForecast::HORIZON + 760.0;
    let near_star = ctx.galaxy.stars.iter().any(|s| ship.pos.dist_sq(s.pos) < reach * reach);
    if !near_star || (change.is_none() && nav.mode == NavMode::Orbiting && fuel > 3.0) {
        if let Some(stop) = change {
            set_course(out, cruise, nav.cruise_speed, vec![stop]);
        }
        return;
    }
    let forecast = SafetyForecast {
        galaxy: ctx.galaxy,
        known_planets: &intel.discovered_planets,
        time: ctx.time,
        fuel,
        fuel_cap: econ.caps.fuel,
        fuel_eff_mult: tech.fuel_efficiency_mult(),
        solar_refuel_mult: tech.solar_refuel_mult(),
        facility_upkeep: upkeep,
    };
    let mut trial = ShipNav { route: Vec::with_capacity(2), ..ShipNav::default() };
    let probe = |trial: &mut ShipNav| {
        let goal = trial.route.last().copied();
        let debris = match goal {
            Some(RouteStop::LootDebris { debris_id }) => ctx.debris.iter()
                .find(|d| d.id == debris_id && visible(d.pos))
                .map(|d| (d.id, d.pos, d.vel)),
            _ => None,
        };
        // Never probe live positions of targets that have left sensor coverage.
        let ships = match goal {
            Some(RouteStop::FollowShip { target_id, .. })
                if visible(ctx.physics[target_id as usize].pos) => ctx.physics,
            _ => &[],
        };
        let targets = DynamicTargets {
            ships,
            // A pilot cannot see other ships' routes to predict a follow cycle.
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
        // Don't circle indefinitely waiting for a direct gate transfer to
        // become safe: a clear detour beats holding the current safe orbit.
        (None, Some((star_id, _)), RouteStop::DockGate { .. }) => (star_id, SafetyForecast::HORIZON),
        _ => return,
    };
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
    // A saturated waypoint turn can still be too slow. Try direct emergency
    // thrust only if the shared autopilot couldn't find a collision-free exit.
    if current_impact.is_some() && best_time.is_finite() && fuel > 0.0 {
        trial.route.clear();
        trial.enter_manual();
        let mut manual = None;
        for thrust in [radial, (radial + tangent * sign).normalized_or_zero(), -ship.vel.normalized_or_zero()] {
            let time = forecast.star_impact(ShipPhysics { thrust, ..ship }, &mut trial, None)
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
            out.push(Command::SetManualThrust { x: thrust.x, y: thrust.y });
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
    let econ = &ctx.economies[idx];
    let tech = &ctx.techs[idx];
    let combat = &ctx.combats[idx];
    let intel = &ctx.intels[idx];

    // Preserve a fighting crew on approach. Ration only when stores cannot
    // support both the transfer and a full activation watch.
    let bio_frac = econ.resources.biomass / econ.caps.biomass.max(1.0);
    let can_activate = tech.has(TechId::WarpGateActivation);
    let desired_ratio = if can_activate {
        let reserve = (econ.resources.biomass - 1.0).max(0.0);
        let sustainable_crew = reserve / (BIOMASS_PER_ACTIVE_POP_SEC * (GATE_ACTIVATE_TIME + 45.0));
        (sustainable_crew.max(1.4) / econ.population.max(1.4)).min(0.85)
    } else if bio_frac < 0.10 && econ.rates.flows.biomass_in_planet < 0.1 {
        0.27
    } else if bio_frac < 0.24 && econ.rates.flows.biomass_in_planet < 0.1 {
        0.58
    } else {
        0.92
    };
    let ratio_tolerance = if can_activate { 0.015 } else { 0.12 };
    if econ.resources.biomass > 0.5
        && ((econ.active_ratio - desired_ratio).abs() > ratio_tolerance || econ.active_ratio * econ.population < 1.0)
    {
        out.push(Command::SetActivePopRatio { ratio: desired_ratio });
    }

    // 2. Equip any unequipped modules into empty slots.
    if !econ.inventory.is_empty() {
        if let Some(empty_idx) = econ.slots.iter().position(|s| s.is_empty()) {
            out.push(Command::EquipModule {
                slot_index: empty_idx,
                item_id: econ.inventory[0].item_id,
            });
        }
    }

    // 3. Queue factory builds if idle and mineral available.
    if econ.factory_queue.is_empty() && econ.resources.mineral > 34.0
        && econ.resources.fuel > if can_activate { 55.0 } else { 100.0 }
    {
        let has_empty = econ.slots.iter().any(|s| s.is_empty());
        if has_empty {
            if let Some(bp) = desired_blueprint(ctx.personality, econ, tech) {
                if econ.resources.can_afford(&bp.spec().build_cost) {
                    out.push(Command::QueueFactory { blueprint: bp });
                }
            }
        }
    }

    // Open with the personality's specialty, then focus the extraction chain.
    // The two opening choices need not both be available at the same time.
    let max_proj = econ.research_station_count().max(1);
    let opening = tech_priority(ctx.personality).iter().take(2).copied()
        .find(|&t| tech.can_research(t));
    let priority = opening.or_else(|| GATE_RESEARCH.into_iter().find(|&t| tech.can_research(t)));
    let needs_refresh = tech.active_projects.is_empty()
        || tech.active_projects.len() < max_proj
        || tech.active_projects.iter().any(|t| !tech.can_research(*t));
    if let Some(project) = priority {
        if tech.active_projects.as_slice() != [project] {
            out.push(Command::SetResearchProjects { projects: vec![project] });
        }
    } else if needs_refresh {
        let mut chosen = Vec::with_capacity(max_proj);
        for &t in tech_priority(ctx.personality) {
            if chosen.len() >= max_proj {
                break;
            }
            if tech.can_research(t) {
                chosen.push(t);
            }
        }
        if chosen.is_empty() {
            for &t in &crate::catalog::ALL_TECHS {
                if chosen.len() >= max_proj {
                    break;
                }
                if tech.can_research(t) {
                    chosen.push(t);
                }
            }
        }
        if !chosen.is_empty() && chosen != tech.active_projects {
            out.push(Command::SetResearchProjects { projects: chosen });
        }
    }

    // 5. Scan visible enemies & visible debris (respecting fog of war + pulsar exposure).
    let sensor_sq = intel.sensor_range * intel.sensor_range;
    let mut nearest_enemy: Option<(ShipId, f64, Vec2)> = None;
    for (other_idx, other_phys) in ctx.physics.iter().enumerate() {
        if other_idx == idx || !other_phys.alive || other_phys.extracted {
            continue;
        }
        let d2 = phys.pos.dist_sq(other_phys.pos);
        if d2 <= sensor_sq || ctx.galaxy.is_pulsar_exposed(other_phys.pos) {
            let d = d2.sqrt();
            if nearest_enemy.map(|(_, best, _)| d < best).unwrap_or(true) {
                nearest_enemy = Some((other_idx as ShipId, d, other_phys.pos));
            }
        }
    }

    // Combat targeting & mine deployment.
    let aggressive = matches!(
        ctx.personality,
        AiPersonality::Warlord | AiPersonality::Sentinel
    );
    if let Some((eid, dist, epos)) = nearest_enemy {
        if combat.target_ship != Some(eid) {
            if aggressive || dist < 950.0 {
                out.push(Command::SetTargetShip {
                    target_id: Some(eid),
                });
            }
        }
        // Deploy mine if enemy is closing in and we have a ready MineLauncher!
        if dist < 420.0 {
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
    } else if combat.target_ship.is_some() {
        out.push(Command::SetTargetShip { target_id: None });
    }

    // Toggle artillery off when low on fuel to conserve delta-v.
    let fuel_frac = econ.resources.fuel / econ.caps.fuel.max(1.0);
    for (s_idx, slot) in econ.slots.iter().enumerate() {
        if let FacilitySlot::Active { module, enabled } = slot {
            if module.blueprint.spec().kind == FacilityKind::Artillery {
                let want_on = fuel_frac > 0.22 && nearest_enemy.is_some();
                if *enabled != want_on {
                    out.push(Command::ToggleSlot {
                        slot_index: s_idx,
                        enabled: want_on,
                    });
                }
            }
        }
    }

    plan_navigation(ctx, nearest_enemy, bio_frac, out);
}
