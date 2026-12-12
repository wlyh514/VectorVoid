use std::collections::HashMap;

use crate::wire;

/// Compute a patch between consecutive fog-of-war views from the same epoch.
pub fn diff(old: &wire::PlayerView, new: &wire::PlayerView) -> wire::ViewPatch {
    macro_rules! keyed {
        ($field:ident, $patch:ident) => {
            diff_entities(&old.$field, &new.$field, |entity| entity.id).map(|changes| {
                wire::$patch {
                    upserts: changes.upserts,
                    removals: changes.removals,
                    order: changes.order,
                }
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
        self_ship: replacement(&old.self_ship, &new.self_ship).flatten(),
        stars: keyed!(stars, StarsPatch),
        planets: keyed!(planets, PlanetsPatch),
        gates: keyed!(gates, GatesPatch),
        contacts: keyed!(contacts, ContactsPatch),
        mines: keyed!(mines, MinesPatch),
        tracers: keyed!(tracers, TracersPatch),
        debris: keyed!(debris, DebrisPatch),
        route_preview: replacement(&old.route_preview, &new.route_preview).flatten(),
        events: (old.events != new.events).then(|| wire::Events {
            items: new.events.clone(),
        }),
        civs: keyed!(civs, CivsPatch),
    }
}

fn replacement<T: Clone + PartialEq>(old: &T, new: &T) -> Option<T> {
    (old != new).then(|| new.clone())
}

struct EntityChanges<T> {
    upserts: Vec<T>,
    removals: Vec<u32>,
    order: Option<wire::Order>,
}

fn diff_entities<T: Clone + PartialEq>(
    old: &[T],
    new: &[T],
    id: impl Fn(&T) -> u32,
) -> Option<EntityChanges<T>> {
    if old.len() == new.len() && old.iter().map(&id).eq(new.iter().map(&id)) {
        let upserts: Vec<_> = old
            .iter()
            .zip(new)
            .filter(|(before, after)| before != after)
            .map(|(_, after)| after.clone())
            .collect();
        return (!upserts.is_empty()).then_some(EntityChanges {
            upserts,
            removals: Vec::new(),
            order: None,
        });
    }

    let (upserts, removals) = if old.is_empty() || new.is_empty() {
        (new.to_vec(), old.iter().map(&id).collect())
    } else {
        let mut before: HashMap<_, _> = old.iter().map(|item| (id(item), item)).collect();
        let upserts = new
            .iter()
            .filter(|item| before.remove(&id(item)) != Some(*item))
            .cloned()
            .collect();
        let removals = if before.is_empty() {
            Vec::new()
        } else {
            old.iter()
                .map(&id)
                .filter(|key| before.contains_key(key))
                .collect()
        };
        (upserts, removals)
    };
    Some(EntityChanges {
        upserts,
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
                self_ship: new.self_ship,
                events: Some(wire::Events { items: vec![] }),
                ..Default::default()
            }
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
                upserts: vec![contact(1, "after")],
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
                upserts: vec![contact(0, "arriving"), contact(1, "after")],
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
