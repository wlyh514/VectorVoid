use super::{
    find_ready_ability, is_orbiting_host, safe_blink_point, AiContext, AiPersonality, Command,
    FacilityKind, GateStatus, NonCivId, ProjectHost, RouteStop, ShipId, TechId, Vec2, VisibleEntity,
    GATE_EXTRACT_RADIUS, GUARDIAN_AGGRO_RADIUS,
};
use crate::combat::{TORPEDO_BLAST_RADIUS, TORPEDO_TRIGGER_RADIUS};
use crate::npc::GUARDIAN_LEASH_RADIUS;
use crate::ship::CombatTarget;

// Long enough to observe a second artillery volley, never a permanent alliance.
const CONTACT_WINDOW: f64 = 8.0;

#[derive(Clone, Copy, Default)]
pub(super) struct Rival {
    pub id: ShipId,
    pub pos: Vec2,
    vel: Vec2,
    pub distance: f64,
    pub travel: f64,
    hp: f64,
    hostile: bool,
    supporting: Option<NonCivId>,
}

impl Rival {
    pub fn observe(ctx: &AiContext<'_>, j: usize, distance: f64, travel: f64) -> Self {
        let history = ctx.intels[ctx.ship_id as usize].contacts[j];
        let hostile = history.hit_us_at.is_some_and(|t| ctx.time - t < CONTACT_WINDOW);
        Self {
            id: j as ShipId,
            pos: ctx.physics[j].pos,
            vel: ctx.physics[j].vel,
            hp: ctx.hulls[j].hp,
            distance,
            travel,
            hostile,
            supporting: history
                .guardian_hit
                .filter(|&(_, t)| !hostile && ctx.time - t < CONTACT_WINDOW)
                .map(|(id, _)| id),
        }
    }
}

pub(super) struct Contacts<'a> {
    pub rivals: &'a [Rival],
    pub guardians: &'a [VisibleEntity],
    pub weapon_range: f64,
    pub endgame_pack: bool,
}

impl Contacts<'_> {
    pub fn nearest(&self) -> Option<Rival> {
        self.rivals
            .iter()
            .copied()
            .min_by(|a, b| a.travel.total_cmp(&b.travel))
    }

    fn supports(&self, id: NonCivId) -> bool {
        self.rivals.iter().any(|r| r.supporting == Some(id))
    }

    pub fn helping_pack(&self) -> bool {
        if self.guardians.is_empty() {
            return false;
        }
        let centroid = self.pack_centroid();
        self.rivals.iter().any(|r| {
            !r.hostile
                && (r.supporting.is_some()
                    || r.pos.dist_sq(centroid) <= GUARDIAN_AGGRO_RADIUS * GUARDIAN_AGGRO_RADIUS)
        })
    }

    pub fn pack_centroid(&self) -> Vec2 {
        if self.guardians.is_empty() {
            return Vec2::ZERO;
        }
        let mut sum = Vec2::ZERO;
        for g in self.guardians {
            sum += g.pos;
        }
        sum * (1.0 / self.guardians.len() as f64)
    }

    pub fn helping(&self, gate: u8, pos: Vec2) -> bool {
        if self.endgame_pack {
            return self.helping_pack();
        }
        self.rivals.iter().any(|r| {
            !r.hostile
                && (r.pos.dist_sq(pos) <= GUARDIAN_AGGRO_RADIUS * GUARDIAN_AGGRO_RADIUS
                    || r.supporting.is_some_and(|id| {
                        self.guardians
                            .iter()
                            .any(|g| g.id == id && g.anchor_gate_id == Some(gate))
                    }))
        })
    }

    /// All participants use the same tie break. Don't kite a different guardian
    /// from the one we can hit, or abandon a reachable partner's target.
    /// In endgame, guardians roam the final arena as a unified pack regardless of anchor gate.
    pub fn focus(&self, gate: u8) -> Option<VisibleEntity> {
        if self.endgame_pack {
            return self
                .guardians
                .iter()
                .copied()
                .min_by(|a, b| self.priority(a, b));
        }
        self.guardians
            .iter()
            .copied()
            .filter(|g| g.anchor_gate_id == Some(gate))
            .min_by(|a, b| self.priority(a, b))
    }

    /// Guardians currently threatening a specific gate position (used in endgame to spot
    /// when a roaming pack has drifted away from a gate, opening an activation window).
    pub fn focus_near_gate(&self, gate: u8, gate_pos: Vec2) -> Option<VisibleEntity> {
        if !self.endgame_pack {
            return self.focus(gate);
        }
        self.guardians
            .iter()
            .copied()
            .filter(|g| g.pos.dist_sq(gate_pos) <= 680.0 * 680.0)
            .min_by(|a, b| self.priority(a, b))
    }

    fn priority(&self, a: &VisibleEntity, b: &VisibleEntity) -> std::cmp::Ordering {
        let rank = |g: &VisibleEntity| (g.phys_dist > self.weapon_range, !self.supports(g.id));
        rank(a)
            .cmp(&rank(b))
            .then(a.hp.total_cmp(&b.hp))
            .then(a.id.cmp(&b.id))
    }
}

#[derive(Clone, Copy)]
pub(super) enum Mission {
    Transit,
    Withdraw,
    Intercept(Rival),
    Contest(Rival),
    Assault(VisibleEntity),
    Gate { id: u8, status: Option<GateStatus> },
}

#[derive(Clone, Copy)]
pub(super) struct Plan {
    pub stop: RouteStop,
    pub mission: Mission,
}

impl Plan {
    pub fn transit(stop: RouteStop) -> Self {
        Self {
            stop,
            mission: Mission::Transit,
        }
    }
}

/// A contact near a surveyed host is evidence of competition, not proof that
/// the contact is researching. Only our own progress is knowable.
pub(super) fn occupied(ctx: &AiContext<'_>, pos: Vec2) -> bool {
    let intel = &ctx.intels[ctx.ship_id as usize];
    intel
        .last_seen_ships
        .iter()
        .zip(&intel.contacts)
        .any(|(point, intel)| {
            ctx.time - intel.last_seen_at < CONTACT_WINDOW
                && point.is_some_and(|p| p.dist_sq(pos) <= 400.0 * 400.0)
        })
}

pub(super) fn contest(
    ctx: &AiContext<'_>,
    contacts: &Contacts<'_>,
    host: ProjectHost,
    stop: RouteStop,
) -> Plan {
    let i = ctx.ship_id as usize;
    let range = contacts.weapon_range;
    let pos = ctx.galaxy.project_host_position(host, ctx.time);
    let Some(rival) = contacts
        .rivals
        .iter()
        .copied()
        .filter(|r| r.pos.dist_sq(pos) <= 400.0 * 400.0)
        .min_by(|a, b| a.pos.dist_sq(pos).total_cmp(&b.pos.dist_sq(pos)))
    else {
        return Plan::transit(stop);
    };
    // Intercept on approach, not once our own labs can work. Following a
    // departing rival is reconsidered at the next sensor sweep.
    if ctx.personality == AiPersonality::Warlord
        && range > 0.0
        && !is_orbiting_host(ctx, host)
        && ctx.economies[i].active_special_project.is_none()
        && ctx.hulls[i].hp > ctx.hulls[i].max_hp * 0.55
        && ctx.economies[i].resources.fuel > 48.0
    {
        return Plan {
            stop: RouteStop::FollowShip {
                target_id: rival.id,
                stand_off: (range * 0.7).min(440.0),
            },
            mission: Mission::Intercept(rival),
        };
    }
    Plan {
        stop,
        mission: Mission::Contest(rival),
    }
}

#[derive(Clone, Copy)]
struct Aim {
    target: CombatTarget,
    pos: Vec2,
    vel: Vec2,
    distance: f64,
}

impl From<Rival> for Aim {
    fn from(r: Rival) -> Self {
        Self {
            target: CombatTarget::Ship { id: r.id },
            pos: r.pos,
            vel: r.vel,
            distance: r.distance,
        }
    }
}

impl From<VisibleEntity> for Aim {
    fn from(g: VisibleEntity) -> Self {
        Self {
            target: CombatTarget::Entity { id: g.id },
            pos: g.pos,
            vel: g.vel,
            distance: g.phys_dist,
        }
    }
}

fn choose_aim(
    ctx: &AiContext<'_>,
    contacts: &Contacts<'_>,
    mission: Mission,
    joint: Option<VisibleEntity>,
) -> Option<Aim> {
    let i = ctx.ship_id as usize;
    let attacker = contacts
        .rivals
        .iter()
        .copied()
        .filter(|r| r.hostile && r.distance <= 1250.0)
        .min_by(|a, b| a.distance.total_cmp(&b.distance));
    match mission {
        Mission::Intercept(rival) | Mission::Contest(rival) => return Some(rival.into()),
        Mission::Assault(guard) => return Some(attacker.map_or_else(|| guard.into(), Aim::from)),
        Mission::Gate { id, status } => {
            let gate = ctx.galaxy.gates[id as usize].pos;
            // Any operator can get us out, including a rival. Don't reset the
            // channel by killing the operator or start a fight on an open gate.
            match status {
                Some(GateStatus::Active { .. }) => return None,
                Some(GateStatus::Activating { by_ship, .. }) => {
                    return attacker.filter(|r| r.id != by_ship).map(Aim::from).or_else(|| {
                        contacts
                            .focus(id)
                            .filter(|g| g.phys_dist <= contacts.weapon_range)
                            .map(Aim::from)
                    });
                }
                Some(GateStatus::Dormant) => {
                    if let Some(r) = attacker {
                        return Some(r.into());
                    }
                    // With the defenses gone a strong Warlord can seize the
                    // approach from a weakened partner, but only with its own key
                    // (and never while an endgame guardian pack is still actively hunting!).
                    if ctx.personality == AiPersonality::Warlord
                        && !(contacts.endgame_pack && !contacts.guardians.is_empty())
                        && ctx.techs[i].has(TechId::WarpGateActivation)
                        && ctx.physics[i].pos.dist(gate) <= GUARDIAN_LEASH_RADIUS
                        && ctx.economies[i].resources.fuel > 36.0
                    {
                        return contacts
                            .rivals
                            .iter()
                            .copied()
                            .filter(|r| {
                                r.pos.dist(gate) <= GUARDIAN_AGGRO_RADIUS && r.hp < ctx.hulls[i].hp * 0.65
                            })
                            .min_by(|a, b| a.hp.total_cmp(&b.hp))
                            .map(Aim::from);
                    }
                    return None;
                }
                None => {}
            }
        }
        Mission::Transit | Mission::Withdraw => {}
    }
    if let Some(r) = attacker {
        return Some(r.into());
    }
    if let Some(g) = joint {
        return Some(g.into());
    }
    let guardian = contacts
        .guardians
        .iter()
        .copied()
        .filter(|g| g.phys_dist <= 1250.0)
        .min_by(|a, b| {
            let score = |g: &VisibleEntity| g.hp + g.phys_dist * 0.25;
            score(a).total_cmp(&score(b))
        });
    // While resupplying or retreating, don't undermine a visible assault.
    let rival = contacts
        .rivals
        .iter()
        .copied()
        .filter(|r| r.supporting.is_none() && r.distance <= 1250.0)
        .min_by(|a, b| a.distance.total_cmp(&b.distance));
    if let Some(g) = guardian {
        if rival.is_none_or(|r| g.phys_dist < r.distance * 0.9 || r.distance > 1050.0) {
            return Some(g.into());
        }
    }
    rival.map(Aim::from)
}

pub(super) fn engage(ctx: &AiContext<'_>, contacts: &Contacts<'_>, plan: Plan, out: &mut Vec<Command>) {
    let i = ctx.ship_id as usize;
    let combat = &ctx.combats[i];
    let econ = &ctx.economies[i];
    let hull = &ctx.hulls[i];
    let pos = ctx.physics[i].pos;
    // A ship breaking off to resupply or retreat can still cover the attack.
    let incidental = matches!(plan.mission, Mission::Transit | Mission::Withdraw);
    let joint = if incidental {
        contacts
            .guardians
            .iter()
            .copied()
            .filter(|g| {
                g.phys_dist <= 1250.0
                    && (if contacts.endgame_pack {
                        contacts.helping_pack()
                    } else {
                        g.anchor_gate_id
                            .is_some_and(|id| contacts.helping(id, ctx.galaxy.gates[id as usize].pos))
                    })
            })
            .min_by(|a, b| contacts.priority(a, b))
    } else {
        None
    };
    let aim = choose_aim(ctx, contacts, plan.mission, joint);
    // A lost lock would otherwise automatically fire at the nearest helper
    // between planning ticks, even after explicitly clearing the target.
    let auto = incidental && joint.is_none() && !contacts.rivals.iter().any(|r| r.supporting.is_some());
    if auto != combat.auto_engage {
        out.push(Command::SetAutoEngage { enabled: auto });
    }
    let target = aim.map(|a| a.target);
    if combat.target != target {
        out.push(match target {
            Some(CombatTarget::Entity { id }) => Command::SetTargetEntity { target_id: Some(id) },
            Some(CombatTarget::Ship { id }) => Command::SetTargetShip { target_id: Some(id) },
            None => Command::SetTargetShip { target_id: None },
        });
    }

    if out
        .iter()
        .any(|cmd| matches!(cmd, Command::Teleport { .. } | Command::SetManualThrust { .. }))
    {
        return;
    }
    if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::Teleporter) {
        let blink = match plan.mission {
            Mission::Gate {
                id,
                status: Some(GateStatus::Active { .. }),
            } => {
                let gate = ctx.galaxy.gates[id as usize].pos;
                (pos.dist(gate) <= ab.range + GATE_EXTRACT_RADIUS * 0.7).then_some(gate)
            }
            _ if ctx.galaxy.walls.is_outside(pos) => Some(pos - pos.normalized_or_zero() * ab.range),
            Mission::Withdraw | Mission::Transit if hull.hp < hull.max_hp * 0.42
                || (contacts.endgame_pack
                    && matches!(plan.mission, Mission::Withdraw)
                    && hull.hp < hull.max_hp * 0.56) =>
            {
                let threat = if contacts.endgame_pack && !contacts.guardians.is_empty() {
                    Some((contacts.pack_centroid(), pos.dist(contacts.pack_centroid())))
                } else {
                    aim.map(|a| (a.pos, a.distance))
                };
                threat
                    .filter(|&(_, dist)| dist < 850.0)
                    .map(|(threat_pos, _)| {
                        let raw = pos + (pos - threat_pos).normalized_or_zero() * ab.range;
                        if contacts.endgame_pack {
                            let w = ctx.galaxy.walls;
                            Vec2::new(
                                raw.x.clamp(w.min_x + 220.0, w.max_x - 220.0),
                                raw.y.clamp(w.min_y + 220.0, w.max_y - 220.0),
                            )
                        } else {
                            raw
                        }
                    })
            }
            Mission::Intercept(r)
                if ctx.personality == AiPersonality::Warlord
                    && (480.0..960.0).contains(&r.distance)
                    && econ.resources.fuel > ab.fuel_cost + 35.0
                    && hull.hp > hull.max_hp * 0.65 =>
            {
                let dir = (r.pos - pos).normalized_or_zero();
                Some(r.pos - dir * 280.0 + Vec2::new(-dir.y, dir.x) * 160.0)
            }
            _ => None,
        };
        if let Some(pt) = blink.and_then(|p| safe_blink_point(ctx, p, pos, ab.range)) {
            out.push(Command::Teleport { x: pt.x, y: pt.y });
            return;
        }
    }
    let Some(a) = aim else { return };
    // Area weapons cannot distinguish a partner from a victim. Keep them
    // away from the gate channel and anyone helping us clear the approach.
    let partner_near = |center: Vec2, radius: f64| {
        contacts
            .rivals
            .iter()
            .any(|r| !r.hostile && r.pos.dist(center) < radius)
    };
    if matches!(plan.mission, Mission::Gate { .. })
        || contacts.rivals.iter().any(|r| {
            r.supporting.is_some()
                || matches!(a.target, CombatTarget::Entity { .. })
                    && !r.hostile
                    && r.pos.dist(a.pos) < GUARDIAN_LEASH_RADIUS
        })
    {
        // Even with allies in the arena, if a clustered endgame guardian pack is
        // chasing us far from any ally, a defensive blackhole on the pack centroid is safe.
        if contacts.endgame_pack
            && contacts.guardians.len() >= 2
            && !matches!(plan.mission, Mission::Gate { .. })
        {
            let centroid = contacts.pack_centroid();
            if !partner_near(centroid, 380.0) {
                if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::BlackholeGenerator) {
                    let dist = pos.dist(centroid);
                    if econ.resources.fuel >= ab.fuel_cost + 18.0
                        && (160.0..=ab.range + 120.0).contains(&dist)
                    {
                        let point = pos + (centroid - pos).clamped_len(ab.range);
                        if point.dist(pos) > 130.0
                            && ctx
                                .galaxy
                                .stars
                                .iter()
                                .all(|s| s.pos.dist(point) >= s.radius + 55.0)
                        {
                            out.push(Command::SpawnBlackhole {
                                x: point.x,
                                y: point.y,
                            });
                            return;
                        }
                    }
                }
            }
        }
        return;
    }
    if let Some((_, ab)) = find_ready_ability(econ, combat, FacilityKind::BlackholeGenerator) {
        if econ.resources.fuel >= ab.fuel_cost + 18.0 && (160.0..=ab.range + 120.0).contains(&a.distance) {
            // Against a clustered guardian pack, aim at the pack centroid to disrupt multiple drones.
            let target_pt = if matches!(a.target, CombatTarget::Entity { .. })
                && contacts.guardians.len() >= 2
            {
                let c = contacts.pack_centroid();
                if c.dist(a.pos) <= 260.0 { c } else { a.pos }
            } else {
                a.pos
            };
            let delta = target_pt - pos;
            let point = if matches!(plan.mission, Mission::Withdraw) || hull.hp < hull.max_hp * 0.45 {
                pos + delta * 0.65
            } else {
                pos + (delta + delta.normalized_or_zero() * 55.0).clamped_len(ab.range)
            };
            if point.dist(pos) > 130.0
                && ctx
                    .galaxy
                    .stars
                    .iter()
                    .all(|s| s.pos.dist(point) >= s.radius + 55.0)
            {
                out.push(Command::SpawnBlackhole {
                    x: point.x,
                    y: point.y,
                });
                return;
            }
        }
    }
    // The fuse is live from launch. Stay clear of our own blast and lead the visible target.
    if a.distance > TORPEDO_BLAST_RADIUS + TORPEDO_TRIGGER_RADIUS
        && a.distance < 460.0
        && econ.resources.fuel > 12.0
    {
        if let Some((_, bp)) = combat.ready_slot(econ, FacilityKind::TorpedoLauncher) {
            let speed = bp.spec().weapon.unwrap().range;
            let lead = a.vel * (a.distance / speed);
            let vel = (a.pos + lead - pos).normalized_or_zero() * speed;
            out.push(Command::LaunchTorpedo { vx: vel.x, vy: vel.y });
        }
    }
}
