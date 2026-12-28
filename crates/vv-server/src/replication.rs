use std::collections::HashMap;

use crate::wire;

/// Compute a patch between consecutive fog-of-war views from the same epoch.
pub fn diff(old: &wire::PlayerView, new: &wire::PlayerView) -> wire::ViewPatch {
    macro_rules! keyed {
        ($field:ident, $patch:ident) => {
            diff_entities(
                &old.$field,
                &new.$field,
                |entity| entity.id,
                |upserts: &mut Vec<_>, _, after| upserts.push(after.clone()),
            )
            .map(|changes| wire::$patch {
                upserts: changes.payload,
                removals: changes.removals,
                order: changes.order,
            })
        };
    }
    macro_rules! sparse {
        ($field:ident, $patch:ident, $update:ident) => {
            diff_entities(
                &old.$field,
                &new.$field,
                |entity| entity.id,
                |(upserts, updates): &mut (Vec<_>, Vec<_>), before, after| {
                    if let Some(before) = before {
                        updates.push($update(before, after));
                    } else {
                        upserts.push(after.clone());
                    }
                },
            )
            .map(|changes| wire::$patch {
                upserts: changes.payload.0,
                updates: changes.payload.1,
                removals: changes.removals,
                order: changes.order,
            })
        };
    }

    wire::ViewPatch {
        tick: replacement(&old.tick, &new.tick),
        time: replacement(&old.time, &new.time),
        time_years: replacement(&old.time_years, &new.time_years),
        years_per_second: replacement(&old.years_per_second, &new.years_per_second),
        map_half_size: replacement(&old.map_half_size, &new.map_half_size),
        // These messages are always present in a view built from the core domain.
        match_state: replacement(&old.match_state, &new.match_state).flatten(),
        walls: replacement(&old.walls, &new.walls).flatten(),
        self_ship: old
            .self_ship
            .as_ref()
            .zip(new.self_ship.as_ref())
            .filter(|(before, after)| before != after)
            .map(|(before, after)| own_ship_update(before, after)),
        stars: keyed!(stars, StarsPatch),
        planets: sparse!(planets, PlanetsPatch, planet_update),
        gates: keyed!(gates, GatesPatch),
        contacts: sparse!(contacts, ContactsPatch, contact_update),
        entities: sparse!(entities, NonCivEntitiesPatch, entity_update),
        torpedoes: keyed!(torpedoes, TorpedoesPatch),
        tracers: keyed!(tracers, TracersPatch),
        debris: keyed!(debris, DebrisPatch),
        route_preview: replacement(&old.route_preview, &new.route_preview).flatten(),
        events: (old.events != new.events).then(|| wire::Events {
            items: new.events.clone(),
        }),
        civs: keyed!(civs, CivsPatch),
        blackholes: keyed!(blackholes, BlackholesPatch),
        special_projects: keyed!(special_projects, SpecialProjectsPatch),
        dust_clouds: keyed!(dust_clouds, DustCloudsPatch),
        wormholes: keyed!(wormholes, WormholesPatch),
    }
}

fn replacement<T: Clone + PartialEq>(old: &T, new: &T) -> Option<T> {
    (old != new).then(|| new.clone())
}

fn own_ship_update(old: &wire::OwnShipView, new: &wire::OwnShipView) -> wire::OwnShipPatch {
    use wire::own_ship_patch as patch;
    macro_rules! changed {
        ($field:ident) => {
            replacement(&old.$field, &new.$field)
        };
        ($field:ident, $wrapper:ident) => {
            changed!($field).map(|items| patch::$wrapper { items })
        };
    }
    wire::OwnShipPatch {
        id: changed!(id),
        name: changed!(name),
        color: changed!(color),
        pos: changed!(pos).flatten(),
        vel: changed!(vel).flatten(),
        thrust: changed!(thrust).flatten(),
        heading: changed!(heading),
        engine_power: changed!(engine_power),
        gravity: changed!(gravity).flatten(),
        drive_penalty: changed!(drive_penalty).flatten(),
        net_accel: changed!(net_accel).flatten(),
        alive: changed!(alive),
        extracted: changed!(extracted),
        death_reason: changed!(death_reason).map(|value| patch::DeathReasonValue { value }),
        hp: changed!(hp),
        max_hp: changed!(max_hp),
        taking_wall_damage: changed!(taking_wall_damage),
        sensor_range: changed!(sensor_range),
        resources: changed!(resources).flatten(),
        caps: changed!(caps).flatten(),
        population: changed!(population),
        max_population: changed!(max_population),
        active_ratio: changed!(active_ratio),
        biomass_depleted: changed!(biomass_depleted),
        slots: changed!(slots, Slots),
        weapon_cooldowns: changed!(weapon_cooldowns, Doubles),
        inventory: changed!(inventory, Inventory),
        auto_equip: changed!(auto_equip),
        factory_queue: changed!(factory_queue, FactoryQueue),
        factory_progress: changed!(factory_progress),
        rates: changed!(rates).flatten(),
        completed_tech_mask: changed!(completed_tech_mask),
        tech_progress: changed!(tech_progress, Doubles),
        active_projects: changed!(active_projects, ActiveProjects),
        max_research_projects: changed!(max_research_projects),
        nav_mode: changed!(nav_mode),
        cruise_speed: changed!(cruise_speed),
        route: changed!(route, Route),
        orbit_captured: changed!(orbit_captured),
        target_ship: changed!(target_ship).map(|value| patch::TargetShipValue { value }),
        target_entity: changed!(target_entity).map(|value| patch::TargetEntityValue { value }),
        auto_engage: changed!(auto_engage),
        drone_jamming: changed!(drone_jamming),
        sensor_range_lv2: changed!(sensor_range_lv2),
        active_special_project: changed!(active_special_project)
            .map(|value| patch::ActiveSpecialProjectValue { value }),
    }
}

fn planet_update(old: &wire::PlanetView, new: &wire::PlanetView) -> wire::PlanetUpdate {
    wire::PlanetUpdate {
        id: new.id,
        star_id: replacement(&old.star_id, &new.star_id),
        name: replacement(&old.name, &new.name),
        kind: replacement(&old.kind, &new.kind),
        pos: replacement(&old.pos, &new.pos).flatten(),
        radius: replacement(&old.radius, &new.radius),
        orbit_range: replacement(&old.orbit_range, &new.orbit_range),
        seed: replacement(&old.seed, &new.seed),
        currently_visible: replacement(&old.currently_visible, &new.currently_visible),
    }
}

fn contact_update(old: &wire::ContactShipView, new: &wire::ContactShipView) -> wire::ContactUpdate {
    wire::ContactUpdate {
        id: new.id,
        name: replacement(&old.name, &new.name),
        color: replacement(&old.color, &new.color),
        pos: replacement(&old.pos, &new.pos).flatten(),
        vel: replacement(&old.vel, &new.vel).flatten(),
        heading: replacement(&old.heading, &new.heading),
        engine_power: replacement(&old.engine_power, &new.engine_power),
        hp: replacement(&old.hp, &new.hp),
        max_hp: replacement(&old.max_hp, &new.max_hp),
        drone_jamming: replacement(&old.drone_jamming, &new.drone_jamming),
        exposed_by_pulsar: replacement(&old.exposed_by_pulsar, &new.exposed_by_pulsar),
    }
}

fn entity_update(
    old: &wire::NonCivEntityView,
    new: &wire::NonCivEntityView,
) -> wire::NonCivEntityUpdate {
    wire::NonCivEntityUpdate {
        id: new.id,
        kind: replacement(&old.kind, &new.kind),
        name: replacement(&old.name, &new.name),
        color: replacement(&old.color, &new.color),
        pos: replacement(&old.pos, &new.pos).flatten(),
        vel: replacement(&old.vel, &new.vel).flatten(),
        heading: replacement(&old.heading, &new.heading),
        engine_power: replacement(&old.engine_power, &new.engine_power),
        hp: replacement(&old.hp, &new.hp),
        max_hp: replacement(&old.max_hp, &new.max_hp),
        drone_jamming: replacement(&old.drone_jamming, &new.drone_jamming),
        exposed_by_pulsar: replacement(&old.exposed_by_pulsar, &new.exposed_by_pulsar),
        anchor_gate_id: replacement(&old.anchor_gate_id, &new.anchor_gate_id)
            .map(|value| wire::non_civ_entity_update::AnchorGateValue { value }),
    }
}

struct EntityChanges<P> {
    payload: P,
    removals: Vec<u32>,
    order: Option<wire::Order>,
}

fn diff_entities<T: PartialEq, P: Default>(
    old: &[T],
    new: &[T],
    id: impl Fn(&T) -> u32,
    emit: impl Fn(&mut P, Option<&T>, &T),
) -> Option<EntityChanges<P>> {
    let mut payload = P::default();
    if old.len() == new.len() && old.iter().map(&id).eq(new.iter().map(&id)) {
        let mut changed = false;
        for (before, after) in old.iter().zip(new) {
            if before != after {
                emit(&mut payload, Some(before), after);
                changed = true;
            }
        }
        return changed.then_some(EntityChanges {
            payload,
            removals: Vec::new(),
            order: None,
        });
    }

    let removals = if old.is_empty() || new.is_empty() {
        for after in new {
            emit(&mut payload, None, after);
        }
        old.iter().map(&id).collect()
    } else {
        let mut before: HashMap<_, _> = old.iter().map(|item| (id(item), item)).collect();
        for after in new {
            let prior = before.remove(&id(after));
            if prior != Some(after) {
                emit(&mut payload, prior, after);
            }
        }
        if before.is_empty() {
            Vec::new()
        } else {
            old.iter()
                .map(&id)
                .filter(|key| before.contains_key(key))
                .collect()
        }
    };
    Some(EntityChanges {
        payload,
        removals,
        order: Some(wire::Order {
            ids: new.iter().map(id).collect(),
        }),
    })
}

#[cfg(test)]
mod tests {
    use prost::Message;

    use super::*;

    fn contact(id: u32, name: &str) -> wire::ContactShipView {
        wire::ContactShipView {
            id,
            name: name.into(),
            ..Default::default()
        }
    }

    #[test]
    fn zero_and_empty_replacements_survive_encoding() {
        let old = wire::PlayerView {
            tick: 1,
            time: 2.0,
            years_per_second: 3.0,
            self_ship: Some(wire::OwnShipView {
                id: 4,
                name: "Commander".into(),
                ..Default::default()
            }),
            events: vec![wire::GameEvent::default()],
            ..Default::default()
        };
        let mut new = old.clone();
        new.time = 0.0;
        new.self_ship.as_mut().unwrap().name.clear();
        new.events.clear();

        let encoded = diff(&old, &new).encode_to_vec();
        let decoded = wire::ViewPatch::decode(encoded.as_slice()).unwrap();

        assert_eq!(
            decoded,
            wire::ViewPatch {
                time: Some(0.0),
                self_ship: Some(wire::OwnShipPatch {
                    name: Some(String::new()),
                    ..Default::default()
                }),
                events: Some(wire::Events { items: vec![] }),
                ..Default::default()
            }
        );
    }

    #[test]
    fn ship_optionals_and_empty_lists_preserve_presence() {
        let old_ship = wire::OwnShipView {
            name: "Commander".into(),
            alive: true,
            hp: 1.0,
            death_reason: Some(0),
            route: vec![wire::RouteStop::default()],
            ..Default::default()
        };
        let new_ship = wire::OwnShipView {
            name: old_ship.name.clone(),
            target_ship: Some(0),
            ..Default::default()
        };
        let encoded = own_ship_update(&old_ship, &new_ship).encode_to_vec();
        let decoded = wire::OwnShipPatch::decode(encoded.as_slice()).unwrap();
        assert_eq!(
            decoded,
            wire::OwnShipPatch {
                alive: Some(false),
                hp: Some(0.0),
                death_reason: Some(wire::own_ship_patch::DeathReasonValue { value: None }),
                route: Some(wire::own_ship_patch::Route { items: vec![] }),
                target_ship: Some(wire::own_ship_patch::TargetShipValue { value: Some(0) }),
                ..Default::default()
            }
        );
        let json = serde_json::to_value(decoded).unwrap();
        assert!(json.get("name").is_none());
        assert_eq!(json["hp"], 0.0);
        assert_eq!(json["route"]["items"], serde_json::json!([]));
    }

    #[test]
    fn torpedo_velocity_changes_to_zero_survive_replication() {
        let old = wire::PlayerView {
            torpedoes: vec![wire::TorpedoView {
                id: 7,
                owner: 1,
                is_friendly: true,
                pos: Some(wire::Vec2 { x: 10.0, y: 3.0 }),
                vel: Some(wire::Vec2 { x: -12.5, y: 0.0 }),
            }],
            ..Default::default()
        };
        let mut new = old.clone();
        new.torpedoes[0].vel = Some(wire::Vec2::default());

        let bytes = diff(&old, &new).encode_to_vec();
        let patch = wire::ViewPatch::decode(bytes.as_slice()).unwrap();
        assert_eq!(patch.torpedoes.unwrap().upserts, new.torpedoes);
    }

    #[test]
    fn moving_planet_does_not_resend_static_fields_when_visibility_changes() {
        let old = wire::PlayerView {
            planets: vec![wire::PlanetView {
                id: 5,
                star_id: 6,
                name: "Ringed world".into(),
                kind: 2,
                pos: Some(wire::Vec2 { x: 40.0, y: 1.0 }),
                radius: 3.0,
                orbit_range: 40.0,
                seed: 90,
                currently_visible: true,
            }],
            ..Default::default()
        };
        let mut new = old.clone();
        new.planets[0].pos = Some(wire::Vec2::default());
        new.planets[0].currently_visible = false;

        let encoded = diff(&old, &new).encode_to_vec();
        let decoded = wire::ViewPatch::decode(encoded.as_slice()).unwrap();
        assert_eq!(
            decoded.planets,
            Some(wire::PlanetsPatch {
                updates: vec![wire::PlanetUpdate {
                    id: 5,
                    pos: Some(wire::Vec2::default()),
                    currently_visible: Some(false),
                    ..Default::default()
                }],
                ..Default::default()
            })
        );
    }

    #[test]
    fn contact_updates_keep_order_when_membership_does_not_change() {
        let old = wire::PlayerView {
            contacts: vec![contact(2, "stable"), contact(1, "before")],
            ..Default::default()
        };
        let mut new = old.clone();
        new.contacts[1].name = "after".into();

        assert_eq!(diff(&old, &old), wire::ViewPatch::default());
        assert_eq!(
            diff(&old, &new).contacts,
            Some(wire::ContactsPatch {
                upserts: vec![],
                updates: vec![wire::ContactUpdate {
                    id: 1,
                    name: Some("after".into()),
                    ..Default::default()
                }],
                removals: vec![],
                order: None,
            })
        );
    }

    #[test]
    fn contacts_can_enter_and_leave_visibility_while_survivors_reorder() {
        let old = wire::PlayerView {
            contacts: vec![
                contact(1, "before"),
                contact(2, "leaving"),
                contact(3, "stable"),
                contact(4, "also leaving"),
            ],
            ..Default::default()
        };
        let new = wire::PlayerView {
            contacts: vec![
                contact(3, "stable"),
                contact(0, "arriving"),
                contact(1, "after"),
            ],
            ..Default::default()
        };

        assert_eq!(
            diff(&old, &new).contacts,
            Some(wire::ContactsPatch {
                upserts: vec![contact(0, "arriving")],
                updates: vec![wire::ContactUpdate {
                    id: 1,
                    name: Some("after".into()),
                    ..Default::default()
                }],
                removals: vec![2, 4],
                order: Some(wire::Order { ids: vec![3, 0, 1] }),
            })
        );
    }

    #[test]
    fn reorder_and_removal_of_last_entity_are_not_omitted() {
        let old = wire::PlayerView {
            contacts: vec![contact(1, "first"), contact(2, "second")],
            tracers: vec![wire::CombatTracer {
                id: 3,
                ..Default::default()
            }],
            ..Default::default()
        };
        let mut new = old.clone();
        new.contacts.reverse();
        new.tracers.clear();

        assert_eq!(
            diff(&old, &new),
            wire::ViewPatch {
                contacts: Some(wire::ContactsPatch {
                    upserts: vec![],
                    updates: vec![],
                    removals: vec![],
                    order: Some(wire::Order { ids: vec![2, 1] }),
                }),
                tracers: Some(wire::TracersPatch {
                    upserts: vec![],
                    removals: vec![3],
                    order: Some(wire::Order { ids: vec![] }),
                }),
                ..Default::default()
            }
        );
    }
}
