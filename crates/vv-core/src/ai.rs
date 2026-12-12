use crate::catalog::{BlueprintId, FacilityKind, TechId};
use crate::combat::DebrisField;
use crate::math::{Rng, Vec2};
use crate::physics::{default_planet_orbit, default_star_orbit};
use crate::protocol::Command;
use crate::ship::{
    AiPersonality, FacilitySlot, RouteStop, ShipCombat, ShipEconomy, ShipHull, ShipId, ShipIntel,
    ShipMeta, ShipNav, ShipPhysics, ShipTech, FACILITY_SLOTS,
};
use crate::world::{Galaxy, GateStatus, PlanetKind};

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

fn tech_priority(personality: AiPersonality) -> &'static [TechId] {
    match personality {
        AiPersonality::Warlord => &[
            TechId::IonInjectors,
            TechId::WidebandSensors,
            TechId::RailBallistics,
            TechId::CoreDrills,
            TechId::CompositeHull,
            TechId::SwarmGuidance,
            TechId::AncientCipher,
            TechId::WarpGateActivation,
        ],
        AiPersonality::Archivist => &[
            TechId::WidebandSensors,
            TechId::IonInjectors,
            TechId::AncientCipher,
            TechId::DeepScanArray,
            TechId::WarpGateActivation,
            TechId::QuantumOptics,
            TechId::SolarCollectors,
        ],
        AiPersonality::Nomad => &[
            TechId::ClosedLoopBio,
            TechId::IonInjectors,
            TechId::SolarCollectors,
            TechId::WidebandSensors,
            TechId::SwarmGuidance,
            TechId::AncientCipher,
            TechId::WarpGateActivation,
        ],
        AiPersonality::Sentinel => &[
            TechId::WidebandSensors,
            TechId::CoreDrills,
            TechId::ProximityMines,
            TechId::IonInjectors,
            TechId::AncientCipher,
            TechId::WarpGateActivation,
            TechId::RailBallistics,
            TechId::CompositeHull,
        ],
        AiPersonality::Fabricator => &[
            TechId::CoreDrills,
            TechId::RapidFab,
            TechId::CompositeHull,
            TechId::IonInjectors,
            TechId::WidebandSensors,
            TechId::RailBallistics,
            TechId::AncientCipher,
            TechId::WarpGateActivation,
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

pub fn decide_ai_commands(ctx: &AiContext<'_>, rng: &mut Rng, out: &mut Vec<Command>) {
    let idx = ctx.ship_id as usize;
    let phys = &ctx.physics[idx];
    if !phys.alive || phys.extracted {
        return;
    }
    let econ = &ctx.economies[idx];
    let tech = &ctx.techs[idx];
    let nav = &ctx.navs[idx];
    let combat = &ctx.combats[idx];
    let intel = &ctx.intels[idx];
    let hull = &ctx.hulls[idx];

    // 1. Population ratio management (keep active high unless biomass is critically low).
    let bio_frac = econ.resources.biomass / econ.caps.biomass.max(1.0);
    let desired_ratio = if econ.biomass_depleted || bio_frac < 0.08 {
        if bio_frac > 0.14 { 0.45 } else { 0.15 }
    } else if bio_frac < 0.22 {
        0.55
    } else {
        0.92
    };
    if (econ.active_ratio - desired_ratio).abs() > 0.12 {
        out.push(Command::SetActivePopRatio {
            ratio: desired_ratio,
        });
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
    if econ.factory_queue.is_empty() && econ.resources.mineral > 34.0 {
        let has_empty = econ.slots.iter().any(|s| s.is_empty());
        if has_empty {
            if let Some(bp) = desired_blueprint(ctx.personality, econ, tech) {
                if econ.resources.can_afford(&bp.spec().build_cost) {
                    out.push(Command::QueueFactory { blueprint: bp });
                }
            }
        }
    }

    // 4. Maintain active research projects up to research station count.
    let max_proj = econ.research_station_count().max(1);
    let needs_refresh = tech.active_projects.is_empty()
        || tech.active_projects.len() < econ.research_station_count()
        || tech.active_projects.iter().any(|t| !tech.can_research(*t));
    if needs_refresh {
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

    // 6. Strategic Navigation Decision (re-evaluate smoothly without thrashing routes).
    let wall_dist = ctx.galaxy.walls.distance_to_nearest(phys.pos);
    let can_activate_gate = tech.has(TechId::WarpGateActivation);

    // Check if an already-active gate is visible!
    let visible_active_gate = ctx.galaxy.gates.iter().find(|g| {
        matches!(g.status, GateStatus::Active)
            && (phys.pos.dist_sq(g.pos) <= sensor_sq || ctx.galaxy.is_pulsar_exposed(g.pos))
    });

    // Helper: pick nearest safe normal star (inside walls with buffer).
    let nearest_safe_star = |want_pulsar: bool| -> Option<u16> {
        let mut best: Option<(u16, f64)> = None;
        for star in &ctx.galaxy.stars {
            if star.is_pulsar != want_pulsar {
                continue;
            }
            if ctx.galaxy.walls.distance_to_nearest(star.pos) < 350.0 {
                continue;
            }
            let d = phys.pos.dist_sq(star.pos);
            if best.map(|(_, bd)| d < bd).unwrap_or(true) {
                best = Some((star.id, d));
            }
        }
        best.map(|(id, _)| id)
    };

    // Helper: pick nearest discovered safe planet of a given kind.
    let nearest_planet = |kind: PlanetKind| -> Option<u16> {
        let mut best: Option<(u16, f64)> = None;
        for planet in &ctx.galaxy.planets {
            if planet.kind != kind || !intel.discovered_planets[planet.id as usize] {
                continue;
            }
            let p_pos = ctx.galaxy.planet_position(planet.id, ctx.time);
            if ctx.galaxy.walls.distance_to_nearest(p_pos) < 320.0 {
                continue;
            }
            let d = phys.pos.dist_sq(p_pos);
            if best.map(|(_, bd)| d < bd).unwrap_or(true) {
                best = Some((planet.id, d));
            }
        }
        best.map(|(id, _)| id)
    };

    // Helper: nearest visible debris.
    let nearest_debris = ctx
        .debris
        .iter()
        .filter(|d| phys.pos.dist_sq(d.pos) <= sensor_sq)
        .min_by(|a, b| {
            phys.pos
                .dist_sq(a.pos)
                .total_cmp(&phys.pos.dist_sq(b.pos))
        })
        .map(|d| d.id);

    let desired_stop: Option<RouteStop> = if wall_dist < 480.0 {
        // Emergency escape inward away from Death Wall!
        let inward = (Vec2::ZERO - phys.pos).normalized_or_zero();
        let safe_pt = phys.pos + inward * 1200.0;
        Some(RouteStop::Waypoint {
            x: safe_pt.x.clamp(ctx.galaxy.walls.min_x + 650.0, ctx.galaxy.walls.max_x - 650.0),
            y: safe_pt.y.clamp(ctx.galaxy.walls.min_y + 650.0, ctx.galaxy.walls.max_y - 650.0),
        })
    } else if fuel_frac < 0.28 {
        // Low fuel -> orbit nearest safe normal star!
        nearest_safe_star(false).map(|sid| {
            let star = &ctx.galaxy.stars[sid as usize];
            let (r, dir) = default_star_orbit(phys, star.pos, star.radius);
            RouteStop::OrbitStar {
                star_id: sid,
                radius: (star.radius + 95.0).max(r.min(200.0)),
                direction: dir,
            }
        })
    } else if let Some(gate) = visible_active_gate {
        // Active gate spotted -> extract! (Unless Sentinel guarding with high HP & enemy nearby)
        if ctx.personality == AiPersonality::Sentinel
            && hull.hp > hull.max_hp * 0.65
            && nearest_enemy.is_some()
        {
            Some(RouteStop::DockGate { gate_id: gate.id })
        } else {
            Some(RouteStop::DockGate { gate_id: gate.id })
        }
    } else if bio_frac < 0.30 {
        // Need biomass -> orbit habitable planet
        nearest_planet(PlanetKind::Habitable).map(|pid| {
            let p = &ctx.galaxy.planets[pid as usize];
            let p_pos = ctx.galaxy.planet_position(pid, ctx.time);
            let (r, dir) = default_planet_orbit(phys.pos, phys.vel, p_pos, p.velocity_at(ctx.time), p.radius);
            RouteStop::OrbitPlanet {
                planet_id: pid,
                radius: r,
                direction: dir,
            }
        })
    } else if can_activate_gate {
        // Have Warp Gate tech -> go activate nearest warp gate!
        let gate = ctx
            .galaxy
            .gates
            .iter()
            .min_by(|a, b| phys.pos.dist_sq(a.pos).total_cmp(&phys.pos.dist_sq(b.pos)));
        gate.map(|g| RouteStop::DockGate { gate_id: g.id })
    } else if let Some(did) = nearest_debris {
        // Opportunistic salvage!
        Some(RouteStop::LootDebris { debris_id: did })
    } else {
        // Personality-driven mid-game strategy!
        match ctx.personality {
            AiPersonality::Warlord => {
                if let Some((eid, _, _)) = nearest_enemy {
                    Some(RouteStop::FollowShip {
                        target_id: eid,
                        stand_off: 420.0,
                    })
                } else {
                    // Patrol mid-ring / pulse stars looking for prey.
                    nearest_safe_star(true).or_else(|| nearest_safe_star(false)).map(|sid| {
                        let star = &ctx.galaxy.stars[sid as usize];
                        let (r, dir) = default_star_orbit(phys, star.pos, star.radius);
                        RouteStop::OrbitStar {
                            star_id: sid,
                            radius: r.max(260.0),
                            direction: dir,
                        }
                    })
                }
            }
            AiPersonality::Archivist => {
                // Camp a Rare Pulse Star to accelerate research dramatically!
                nearest_safe_star(true)
                    .or_else(|| nearest_safe_star(false))
                    .map(|sid| {
                        let star = &ctx.galaxy.stars[sid as usize];
                        let (r, dir) = default_star_orbit(phys, star.pos, star.radius);
                        RouteStop::OrbitStar {
                            star_id: sid,
                            radius: (star.radius + 130.0).min(r),
                            direction: dir,
                        }
                    })
            }
            AiPersonality::Nomad => {
                // Flee if enemy too close; otherwise harvest habitable or rocky worlds peacefully.
                if let Some((_, dist, epos)) = nearest_enemy {
                    if dist < 720.0 {
                        let away = (phys.pos - epos).normalized_or_zero();
                        let dst = phys.pos + away * 1050.0;
                        Some(RouteStop::Waypoint {
                            x: dst.x.clamp(ctx.galaxy.walls.min_x + 500.0, ctx.galaxy.walls.max_x - 500.0),
                            y: dst.y.clamp(ctx.galaxy.walls.min_y + 500.0, ctx.galaxy.walls.max_y - 500.0),
                        })
                    } else {
                        None
                    }
                } else {
                    let want_kind = if econ.resources.mineral < 55.0 {
                        PlanetKind::Rocky
                    } else {
                        PlanetKind::Habitable
                    };
                    nearest_planet(want_kind).map(|pid| {
                        let p = &ctx.galaxy.planets[pid as usize];
                        let p_pos = ctx.galaxy.planet_position(pid, ctx.time);
                        let (r, dir) = default_planet_orbit(phys.pos, phys.vel, p_pos, p.velocity_at(ctx.time), p.radius);
                        RouteStop::OrbitPlanet {
                            planet_id: pid,
                            radius: r,
                            direction: dir,
                        }
                    })
                }
            }
            AiPersonality::Sentinel => {
                // Head early to a central Warp Gate to fortify and watch it.
                let gate_idx = (ctx.ship_id as usize) % ctx.galaxy.gates.len();
                let g = &ctx.galaxy.gates[gate_idx];
                if phys.pos.dist(g.pos) > 360.0 {
                    Some(RouteStop::DockGate { gate_id: g.id })
                } else {
                    None
                }
            }
            AiPersonality::Fabricator => {
                // Mine rocky worlds to build Tier 2 modules before heading inward.
                if econ.resources.mineral < econ.caps.mineral * 0.78 {
                    nearest_planet(PlanetKind::Rocky).map(|pid| {
                        let p = &ctx.galaxy.planets[pid as usize];
                        let p_pos = ctx.galaxy.planet_position(pid, ctx.time);
                        let (r, dir) = default_planet_orbit(phys.pos, phys.vel, p_pos, p.velocity_at(ctx.time), p.radius);
                        RouteStop::OrbitPlanet {
                            planet_id: pid,
                            radius: r,
                            direction: dir,
                        }
                    })
                } else {
                    nearest_safe_star(true)
                        .or_else(|| nearest_safe_star(false))
                        .map(|sid| {
                            let star = &ctx.galaxy.stars[sid as usize];
                            let (r, dir) = default_star_orbit(phys, star.pos, star.radius);
                            RouteStop::OrbitStar {
                                star_id: sid,
                                radius: r,
                                direction: dir,
                            }
                        })
                }
            }
        }
    };

    if let Some(stop) = desired_stop {
        let same_target = nav.route.first().map(|cur| match (cur, stop) {
            (RouteStop::OrbitStar { star_id: a, .. }, RouteStop::OrbitStar { star_id: b, .. }) => *a == b,
            (RouteStop::OrbitPlanet { planet_id: a, .. }, RouteStop::OrbitPlanet { planet_id: b, .. }) => *a == b,
            (RouteStop::DockGate { gate_id: a }, RouteStop::DockGate { gate_id: b }) => *a == b,
            (RouteStop::FollowShip { target_id: a, .. }, RouteStop::FollowShip { target_id: b, .. }) => *a == b,
            (RouteStop::LootDebris { debris_id: a }, RouteStop::LootDebris { debris_id: b }) => *a == b,
            (RouteStop::Waypoint { x: ax, y: ay }, RouteStop::Waypoint { x: bx, y: by }) => {
                (*ax - bx).hypot(*ay - by) < 280.0
            }
            _ => false,
        }).unwrap_or(false);

        if !same_target {
            // Vary cruising speed gently by personality.
            let cruise = match ctx.personality {
                AiPersonality::Warlord => 118.0,
                AiPersonality::Nomad => 92.0,
                _ => 104.0 + rng.range_f64(-6.0, 6.0),
            };
            if (nav.cruise_speed - cruise).abs() > 12.0 {
                out.push(Command::SetCruiseSpeed { speed: cruise });
            }
            out.push(Command::SetRoute { stops: vec![stop] });
        }
    }
}
