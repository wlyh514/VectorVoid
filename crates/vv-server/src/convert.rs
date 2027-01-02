use crate::wire;
use vv_core::{
    catalog::{
        AbilityStats, BlueprintSpec, LootTableEntry, SpecialProjectKind, SpecialProjectQueue,
        SpecialProjectSpec, SpecialRewardKind, TechCategory, TechSpec, WeaponStats,
    },
    combat::{CombatTracer, ProjectileKind, SalvageItemKind},
    npc::NonCivKind,
    protocol::{
        CivSummary, CivTraceView, ContactShipView, DebrisView, FactoryJobView, FogStampView,
        MiniBlackholeView, NonCivEntityView, OwnShipView, PlanetView, SalvageItemView,
        SpecialProjectView, StarView, TorpedoView, TracePointView, TraceSegmentView, ViewHistory,
        WarpGateView, WormholeView,
    },
    ship::{EconomyRates, ResourceFlows},
    world::{DustCloud, DustLobe, ProjectHost},
    BlueprintId, Command, DeathReason, DeathWalls, FacilityKind, FacilityMode, FacilitySlot,
    GameEvent, GateStatus, MatchConfig, MatchState, ModuleItem, NavMode, PlanetKind, PlayerView,
    ResourceKind, ResourcePool, RoutePreview, RouteStop, StarStyle, StaticCatalog, TechId, Vec2,
};

// Keep wire numbers independent of the core enums' Rust discriminants.
macro_rules! wire_enum {
    ($name:ident { $($variant:ident),+ $(,)? } $(, $direction:ident)?) => {
        impl From<$name> for wire::$name {
            fn from(value: $name) -> Self {
                match value {
                    $($name::$variant => Self::$variant),+
                }
            }
        }
        wire_enum!(@reverse $($direction)? $name { $($variant),+ });
    };
    (@reverse decode $name:ident { $($variant:ident),+ }) => {
        impl TryFrom<i32> for Decoded<$name> {
            type Error = String;

            fn try_from(value: i32) -> Result<Self, Self::Error> {
                let value = wire::$name::try_from(value)
                    .map_err(|_| format!("unknown {}: {value}", stringify!($name)))?;
                Ok(Self(match value {
                    $(wire::$name::$variant => $name::$variant),+
                }))
            }
        }
    };
    (@reverse $name:ident { $($variant:ident),+ }) => {};
}

struct Decoded<T>(T);

wire_enum!(FacilityMode { Off, Normal, Prioritized }, decode);
wire_enum!(BlueprintId {
    ResearchLab, QuantumObservatory, LightArtillery, RailArtillery, DefenseDrones, SwarmDrones,
    TorpedoLauncher, RepairBay, PhaseTeleporter, SingularityGenerator,
}, decode);
wire_enum!(TechId {
    WidebandSensors, DeepScanArray, QuantumOptics, IonInjectors, SolarCollectors, ClosedLoopBio,
    CoreDrills, CompositeHull, RailBallistics, SwarmGuidance, ProximityTorpedoes, AncientCipher,
    WarpGateActivation, PhaseFolding, SingularityForge,
    ClassicalMechanics, FieldTheory, StatisticalMechanics, QuantumTheory, WormholeStabilization,
}, decode);
wire_enum!(FacilityKind {
    Research, Artillery, Drones, TorpedoLauncher, Repair, Teleporter, BlackholeGenerator,
});
wire_enum!(TechCategory { Surveillance, Efficiency, Blueprints, Extraction, TheoreticalPhysics });
wire_enum!(StarStyle { Ember, Gold, Blue, Pulsar });
wire_enum!(PlanetKind { Habitable, Rocky, Ringed });
wire_enum!(DeathReason { HullDestroyed, StarImpact, DeathWall });
wire_enum!(ProjectileKind { Artillery, DroneBeam, TorpedoBlast, TeleportBlink });
wire_enum!(NavMode { Manual, Autopilot, Orbiting, Following });
wire_enum!(SpecialProjectQueue { Research, Manufacture });
wire_enum!(SpecialProjectKind {
    AncientDataVault, PrecursorRelic, SolarAnomaly, DerelictShipyard, BioSanctuary, GateCipher,
});
wire_enum!(NonCivKind { GateGuardian });
wire_enum!(ResourceKind { Fuel, Biomass, Mineral });

impl From<PlayerView> for wire::PlayerView {
    fn from(v: PlayerView) -> Self {
        Self {
            tick: v.tick,
            time: v.time,
            time_years: v.time_years,
            years_per_second: v.years_per_second,
            map_half_size: v.map_half_size,
            match_state: Some(v.match_state.into()),
            walls: Some(v.walls.into()),
            self_ship: Some(v.self_ship.into()),
            stars: v.stars.into_iter().map(Into::into).collect(),
            planets: v.planets.into_iter().map(Into::into).collect(),
            gates: v.gates.into_iter().map(Into::into).collect(),
            contacts: v.contacts.into_iter().map(Into::into).collect(),
            entities: v.entities.into_iter().map(Into::into).collect(),
            torpedoes: v.torpedoes.into_iter().map(Into::into).collect(),
            tracers: v.tracers.into_iter().map(Into::into).collect(),
            debris: v.debris.into_iter().map(Into::into).collect(),
            route_preview: Some(v.route_preview.into()),
            events: v.events.into_iter().map(Into::into).collect(),
            civs: v.civs.into_iter().map(Into::into).collect(),
            blackholes: v.blackholes.into_iter().map(Into::into).collect(),
            special_projects: v.special_projects.into_iter().map(Into::into).collect(),
            dust_clouds: v.dust_clouds.into_iter().map(Into::into).collect(),
            wormholes: v.wormholes.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<Vec2> for wire::Vec2 {
    fn from(v: Vec2) -> Self {
        Self { x: v.x, y: v.y }
    }
}

impl From<FogStampView> for wire::FogStamp {
    fn from(v: FogStampView) -> Self {
        Self {
            x: v.x,
            y: v.y,
            radius: v.radius,
        }
    }
}

impl From<TracePointView> for wire::TracePoint {
    fn from(v: TracePointView) -> Self {
        Self {
            x: v.x,
            y: v.y,
            time: v.time,
        }
    }
}

impl From<TraceSegmentView> for wire::TraceSegment {
    fn from(v: TraceSegmentView) -> Self {
        Self {
            points: v.points.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<CivTraceView> for wire::CivTrace {
    fn from(v: CivTraceView) -> Self {
        Self {
            id: v.id.into(),
            is_self: v.is_self,
            segments: v.segments.into_iter().map(Into::into).collect(),
            last_observed_tick: v.last_observed_tick,
            last_observed_time: v.last_observed_time,
        }
    }
}

impl From<ViewHistory> for wire::ViewHistory {
    fn from(v: ViewHistory) -> Self {
        Self {
            tick: v.tick,
            fog_stamps: v.fog_stamps.into_iter().map(Into::into).collect(),
            traces: v.traces.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<MatchState> for wire::MatchState {
    fn from(v: MatchState) -> Self {
        use wire::match_state::{Defeated, Extracted, Phase};
        Self {
            phase: Some(match v {
                MatchState::Running => Phase::Running(wire::Empty {}),
                MatchState::Paused => Phase::Paused(wire::Empty {}),
                MatchState::Extracted { winner_id } => Phase::Extracted(Extracted {
                    winner_id: winner_id.into(),
                }),
                MatchState::Defeated { reason } => Phase::Defeated(Defeated {
                    reason: wire::DeathReason::from(reason) as i32,
                }),
            }),
        }
    }
}

impl From<DeathWalls> for wire::DeathWalls {
    fn from(v: DeathWalls) -> Self {
        Self {
            min_x: v.min_x,
            max_x: v.max_x,
            min_y: v.min_y,
            max_y: v.max_y,
            shrink_speed: v.shrink_speed,
            active: v.active,
        }
    }
}

impl From<OwnShipView> for wire::OwnShipView {
    fn from(v: OwnShipView) -> Self {
        Self {
            id: v.id.into(),
            name: v.name,
            color: v.color,
            pos: Some(v.pos.into()),
            vel: Some(v.vel.into()),
            thrust: Some(v.thrust.into()),
            heading: v.heading,
            engine_power: v.engine_power,
            gravity: Some(v.gravity.into()),
            drive_penalty: Some(v.drive_penalty.into()),
            net_accel: Some(v.net_accel.into()),
            alive: v.alive,
            extracted: v.extracted,
            death_reason: v.death_reason.map(|reason| wire::DeathReason::from(reason) as i32),
            hp: v.hp,
            max_hp: v.max_hp,
            taking_wall_damage: v.taking_wall_damage,
            sensor_range: v.sensor_range,
            resources: Some(v.resources.into()),
            caps: Some(v.caps.into()),
            population: v.population,
            max_population: v.max_population,
            active_ratio: v.active_ratio,
            biomass_depleted: v.biomass_depleted,
            slots: v.slots.into_iter().map(Into::into).collect(),
            weapon_cooldowns: v.weapon_cooldowns.into(),
            inventory: v.inventory.into_iter().map(Into::into).collect(),
            auto_equip: v.auto_equip,
            factory_queue: v.factory_queue.into_iter().map(Into::into).collect(),
            factory_progress: v.factory_progress,
            rates: Some(v.rates.into()),
            completed_tech_mask: v.completed_tech_mask,
            tech_progress: v.tech_progress.into(),
            active_projects: v.active_projects.into_iter().map(|id| wire::TechId::from(id) as i32).collect(),
            max_research_projects: v.max_research_projects as u32,
            nav_mode: wire::NavMode::from(v.nav_mode) as i32,
            cruise_speed: v.cruise_speed,
            route: v.route.into_iter().map(Into::into).collect(),
            orbit_captured: v.orbit_captured,
            target_ship: v.target_ship.map(Into::into),
            target_entity: v.target_entity,
            auto_engage: v.auto_engage,
            drone_jamming: v.drone_jamming,
            sensor_range_lv2: v.sensor_range_lv2,
            active_special_project: v.active_special_project,
        }
    }
}

impl From<ModuleItem> for wire::ModuleItem {
    fn from(v: ModuleItem) -> Self {
        Self {
            item_id: v.item_id,
            blueprint: wire::BlueprintId::from(v.blueprint) as i32,
        }
    }
}

impl From<FactoryJobView> for wire::FactoryJob {
    fn from(v: FactoryJobView) -> Self {
        use wire::factory_job::{Build, Dismantle, Kind};
        Self {
            kind: Some(match v {
                FactoryJobView::Build { blueprint } => Kind::Build(Build {
                    blueprint: wire::BlueprintId::from(blueprint) as i32,
                }),
                FactoryJobView::Dismantle { item_id, blueprint } => Kind::Dismantle(Dismantle {
                    item_id,
                    blueprint: wire::BlueprintId::from(blueprint) as i32,
                }),
            }),
        }
    }
}

impl From<FacilitySlot> for wire::FacilitySlot {
    fn from(v: FacilitySlot) -> Self {
        use wire::facility_slot::{Active, Equipping, State, Unequipping};
        Self {
            state: Some(match v {
                FacilitySlot::Empty => State::Empty(wire::Empty {}),
                FacilitySlot::Equipping { module, remaining, total } => State::Equipping(Equipping {
                    module: Some(module.into()),
                    remaining,
                    total,
                }),
                FacilitySlot::Unequipping { module, remaining, total } => State::Unequipping(Unequipping {
                    module: Some(module.into()),
                    remaining,
                    total,
                }),
                FacilitySlot::Active {
                    module,
                    mode,
                    workers,
                    target_workers,
                } => State::Active(Active {
                    module: Some(module.into()),
                    mode: wire::FacilityMode::from(mode) as i32,
                    workers,
                    target_workers,
                }),
            }),
        }
    }
}

impl From<ResourcePool> for wire::ResourcePool {
    fn from(v: ResourcePool) -> Self {
        Self { fuel: v.fuel, biomass: v.biomass, mineral: v.mineral }
    }
}

impl From<EconomyRates> for wire::EconomyRates {
    fn from(v: EconomyRates) -> Self {
        Self {
            fuel_net: v.fuel_net,
            biomass_net: v.biomass_net,
            mineral_net: v.mineral_net,
            pop_growth: v.pop_growth,
            research_rate: v.research_rate,
            pulsar_bonus: v.pulsar_bonus,
            active_population: v.active_population,
            target_active_population: v.target_active_population,
            workers_per_slot: v.workers_per_slot,
            refueling_star: v.refueling_star.map(Into::into),
            extracting_planet: v.extracting_planet.map(Into::into),
            looting_debris: v.looting_debris,
            docking_gate: v.docking_gate.map(Into::into),
            star_harvest_efficiency: v.star_harvest_efficiency,
            star_harvest_ramping: v.star_harvest_ramping,
            planet_harvest_efficiency: v.planet_harvest_efficiency,
            planet_harvest_ramping: v.planet_harvest_ramping,
            flows: Some(v.flows.into()),
        }
    }
}

impl From<ResourceFlows> for wire::ResourceFlows {
    fn from(v: ResourceFlows) -> Self {
        Self {
            fuel_in_solar: v.fuel_in_solar,
            fuel_in_planet: v.fuel_in_planet,
            fuel_in_debris: v.fuel_in_debris,
            fuel_out_engines: v.fuel_out_engines,
            fuel_out_facilities: v.fuel_out_facilities,
            fuel_out_weapons: v.fuel_out_weapons,
            biomass_in_planet: v.biomass_in_planet,
            biomass_in_debris: v.biomass_in_debris,
            biomass_out_crew: v.biomass_out_crew,
            mineral_in_rocky: v.mineral_in_rocky,
            mineral_in_ringed: v.mineral_in_ringed,
            mineral_in_debris: v.mineral_in_debris,
            mineral_out_repair: v.mineral_out_repair,
            mineral_out_weapons: v.mineral_out_weapons,
            factory_mineral_rate: v.factory_mineral_rate,
            factory_fuel_rate: v.factory_fuel_rate,
            factory_biomass_rate: v.factory_biomass_rate,
        }
    }
}

impl From<RouteStop> for wire::RouteStop {
    fn from(v: RouteStop) -> Self {
        use wire::route_stop::{
            DockGate, EnterWormhole, FollowShip, Kind, LootDebris, OrbitPlanet, OrbitStar,
        };
        Self {
            kind: Some(match v {
                RouteStop::Waypoint { x, y } => Kind::Waypoint(wire::Vec2 { x, y }),
                RouteStop::OrbitStar { star_id, radius, direction } => Kind::OrbitStar(OrbitStar {
                    star_id: star_id.into(), radius, direction: direction.into(),
                }),
                RouteStop::OrbitPlanet { planet_id, radius, direction } => Kind::OrbitPlanet(OrbitPlanet {
                    planet_id: planet_id.into(), radius, direction: direction.into(),
                }),
                RouteStop::DockGate { gate_id } => Kind::DockGate(DockGate { gate_id: gate_id.into() }),
                RouteStop::FollowShip { target_id, stand_off } => Kind::FollowShip(FollowShip {
                    target_id: target_id.into(), stand_off,
                }),
                RouteStop::LootDebris { debris_id } => Kind::LootDebris(LootDebris { debris_id }),
                RouteStop::EnterWormhole { wormhole_id } => Kind::EnterWormhole(EnterWormhole {
                    wormhole_id: wormhole_id.into(),
                }),
            }),
        }
    }
}

impl From<StarView> for wire::StarView {
    fn from(v: StarView) -> Self {
        Self {
            id: v.id.into(),
            name: v.name,
            pos: Some(v.pos.into()),
            radius: v.radius,
            mu: v.mu,
            style: wire::StarStyle::from(v.style) as i32,
            is_pulsar: v.is_pulsar,
            exposure_radius: v.exposure_radius,
            seed: v.seed,
            surveyed: v.surveyed,
        }
    }
}

impl From<PlanetView> for wire::PlanetView {
    fn from(v: PlanetView) -> Self {
        Self {
            id: v.id.into(),
            star_id: v.star_id.into(),
            name: v.name,
            kind: wire::PlanetKind::from(v.kind) as i32,
            pos: Some(v.pos.into()),
            radius: v.radius,
            orbit_range: v.orbit_range,
            seed: v.seed,
            currently_visible: v.currently_visible,
        }
    }
}

impl From<WarpGateView> for wire::WarpGateView {
    fn from(v: WarpGateView) -> Self {
        Self {
            id: v.id.into(),
            name: v.name,
            pos: Some(v.pos.into()),
            status: v.status.map(Into::into),
        }
    }
}

impl From<WormholeView> for wire::WormholeView {
    fn from(v: WormholeView) -> Self {
        Self {
            id: v.id.into(),
            partner_id: v.partner_id.into(),
            name: v.name,
            pos: Some(v.pos.into()),
            radius: v.radius,
        }
    }
}

impl From<GateStatus> for wire::GateStatus {
    fn from(v: GateStatus) -> Self {
        use wire::gate_status::{Activating, State};
        Self {
            state: Some(match v {
                GateStatus::Dormant => State::Dormant(wire::Empty {}),
                GateStatus::Activating { by_ship, progress } => State::Activating(Activating {
                    by_ship: by_ship.into(),
                    progress,
                }),
                GateStatus::Active { closes_at_tick } => {
                    State::Active(wire::gate_status::Active { closes_at_tick })
                }
            }),
        }
    }
}

impl From<ContactShipView> for wire::ContactShipView {
    fn from(v: ContactShipView) -> Self {
        Self {
            id: v.id.into(),
            name: v.name,
            color: v.color,
            pos: Some(v.pos.into()),
            vel: Some(v.vel.into()),
            heading: v.heading,
            engine_power: v.engine_power,
            hp: v.hp,
            max_hp: v.max_hp,
            drone_jamming: v.drone_jamming,
            exposed_by_pulsar: v.exposed_by_pulsar,
        }
    }
}

impl From<NonCivEntityView> for wire::NonCivEntityView {
    fn from(v: NonCivEntityView) -> Self {
        Self {
            id: v.id,
            kind: wire::NonCivKind::from(v.kind) as i32,
            name: v.name,
            color: v.color,
            pos: Some(v.pos.into()),
            vel: Some(v.vel.into()),
            heading: v.heading,
            engine_power: v.engine_power,
            hp: v.hp,
            max_hp: v.max_hp,
            drone_jamming: v.drone_jamming,
            exposed_by_pulsar: v.exposed_by_pulsar,
            anchor_gate_id: v.anchor_gate_id.map(Into::into),
        }
    }
}

impl From<TorpedoView> for wire::TorpedoView {
    fn from(v: TorpedoView) -> Self {
        Self {
            id: v.id,
            owner: v.owner.into(),
            is_friendly: v.is_friendly,
            pos: Some(v.pos.into()),
            vel: Some(v.vel.into()),
        }
    }
}

impl From<CombatTracer> for wire::CombatTracer {
    fn from(v: CombatTracer) -> Self {
        Self {
            id: v.id,
            kind: wire::ProjectileKind::from(v.kind) as i32,
            attacker: v.attacker.into(),
            from: Some(v.from.into()),
            to: Some(v.to.into()),
            hit: v.hit,
            ttl: v.ttl,
            max_ttl: v.max_ttl,
        }
    }
}

impl From<SalvageItemView> for wire::SalvageItem {
    fn from(v: SalvageItemView) -> Self {
        use wire::salvage_item::Item;
        Self {
            salvage_id: v.salvage_id,
            item: Some(match v.item {
                SalvageItemKind::Resource { resource } => {
                    Item::Resource(wire::ResourceKind::from(resource) as i32)
                }
                SalvageItemKind::Module { module } => Item::Module(module.into()),
                SalvageItemKind::Tech { tech } => Item::Tech(wire::TechId::from(tech) as i32),
            }),
            salvage_time: v.salvage_time,
            amount: v.amount,
        }
    }
}

impl From<DebrisView> for wire::DebrisView {
    fn from(v: DebrisView) -> Self {
        Self {
            id: v.id,
            original_ship_name: v.original_ship_name,
            color: v.color,
            pos: Some(v.pos.into()),
            resources: Some(v.resources.into()),
            module_count: v.module_count as u32,
            salvage_progress: v.salvage_progress,
            items: v.items.into_iter().map(Into::into).collect(),
            active_salvage_id: v.active_salvage_id,
        }
    }
}

impl From<MiniBlackholeView> for wire::MiniBlackholeView {
    fn from(v: MiniBlackholeView) -> Self {
        Self {
            id: v.id,
            owner: v.owner.into(),
            is_friendly: v.is_friendly,
            pos: Some(v.pos.into()),
            radius: v.radius,
            remaining: v.remaining,
            max_lifetime: v.max_lifetime,
        }
    }
}

impl From<ProjectHost> for wire::ProjectHost {
    fn from(v: ProjectHost) -> Self {
        use wire::project_host::Kind;
        Self {
            kind: Some(match v {
                ProjectHost::Star { star_id } => Kind::StarId(star_id.into()),
                ProjectHost::Planet { planet_id } => Kind::PlanetId(planet_id.into()),
            }),
        }
    }
}

impl From<SpecialProjectView> for wire::SpecialProjectView {
    fn from(v: SpecialProjectView) -> Self {
        Self {
            id: v.id,
            kind: wire::SpecialProjectKind::from(v.kind) as i32,
            host: Some(v.host.into()),
            progress: v.progress,
            work_required: v.work_required,
            active: v.active,
            can_work: v.can_work,
        }
    }
}

impl From<DustLobe> for wire::DustLobe {
    fn from(v: DustLobe) -> Self {
        Self { x: v.x, y: v.y, radius: v.radius }
    }
}

impl From<DustCloud> for wire::DustCloud {
    fn from(v: DustCloud) -> Self {
        Self {
            id: v.id.into(),
            center: Some(v.center.into()),
            bound_radius: v.bound_radius,
            lobes: v.lobes.into_iter().map(Into::into).collect(),
            seed: v.seed,
        }
    }
}

impl From<RoutePreview> for wire::RoutePreview {
    fn from(v: RoutePreview) -> Self {
        Self {
            samples: v
                .samples
                .into_iter()
                .map(|s| wire::RouteSample {
                    elapsed: s.elapsed,
                    fuel: s.fuel,
                    stop: s.stop,
                    vx: s.vx,
                    vy: s.vy,
                })
                .collect(),
            points: v.points,
            estimated_time: v.estimated_time,
            estimated_fuel_cost: v.estimated_fuel_cost,
            fuel_after: v.fuel_after,
            runs_out_of_fuel: v.runs_out_of_fuel,
            impact_hazard: v.impact_hazard,
        }
    }
}

impl From<GameEvent> for wire::GameEvent {
    fn from(v: GameEvent) -> Self {
        use wire::game_event::{
            GateActivated, Kind, LootSalvaged, ModuleBuilt, ModuleDismantled, ShipDestroyed,
            ShipExtracted, SpecialProjectCompleted, TechCompleted, TechSalvaged, UnderAttack,
        };
        let (time, kind) = match v {
            GameEvent::TechCompleted { time, tech } => (time, Kind::TechCompleted(TechCompleted {
                tech: wire::TechId::from(tech) as i32,
            })),
            GameEvent::ModuleBuilt { time, blueprint } => (time, Kind::ModuleBuilt(ModuleBuilt {
                blueprint: wire::BlueprintId::from(blueprint) as i32,
            })),
            GameEvent::BiomassDepleted { time } => (time, Kind::BiomassDepleted(wire::Empty {})),
            GameEvent::GateActivated { time, gate_name } => (time, Kind::GateActivated(GateActivated { gate_name })),
            GameEvent::ShipDestroyed { time, ship_name, reason } => (time, Kind::ShipDestroyed(ShipDestroyed {
                ship_name,
                reason: wire::DeathReason::from(reason) as i32,
            })),
            GameEvent::ShipExtracted { time, ship_name } => (time, Kind::ShipExtracted(ShipExtracted { ship_name })),
            GameEvent::LootSalvaged { time, blueprint } => (time, Kind::LootSalvaged(LootSalvaged {
                blueprint: wire::BlueprintId::from(blueprint) as i32,
            })),
            GameEvent::TechSalvaged { time, tech } => (time, Kind::TechSalvaged(TechSalvaged {
                tech: wire::TechId::from(tech) as i32,
            })),
            GameEvent::ModuleDismantled { time, blueprint } => (
                time,
                Kind::ModuleDismantled(ModuleDismantled {
                    blueprint: wire::BlueprintId::from(blueprint) as i32,
                }),
            ),
            GameEvent::UnderAttack { time, attacker_name, weapon } => (time, Kind::UnderAttack(UnderAttack {
                attacker_name,
                weapon: wire::ProjectileKind::from(weapon) as i32,
            })),
            GameEvent::WallWarning { time } => (time, Kind::WallWarning(wire::Empty {})),
            GameEvent::SpecialProjectCompleted { time, project_kind, reward } => (
                time,
                Kind::SpecialProjectCompleted(SpecialProjectCompleted {
                    project_kind: wire::SpecialProjectKind::from(project_kind) as i32,
                    reward: Some(reward.into()),
                }),
            ),
        };
        Self { time, kind: Some(kind) }
    }
}

impl From<CivSummary> for wire::CivSummary {
    fn from(v: CivSummary) -> Self {
        Self {
            id: v.id.into(),
            name: v.name,
            color: v.color,
            alive: v.alive,
            extracted: v.extracted,
            is_self: v.is_self,
        }
    }
}

impl From<StaticCatalog> for wire::StaticCatalog {
    fn from(v: StaticCatalog) -> Self {
        Self {
            map_half_size: v.map_half_size,
            facility_slots: v.facility_slots as u32,
            gate_activate_time: v.gate_activate_time,
            gate_dock_radius: v.gate_dock_radius,
            gate_extract_radius: v.gate_extract_radius,
            base_factory_work_rate: v.base_factory_work_rate,
            base_pop_growth_rate: v.base_pop_growth_rate,
            crew_activate_rate: v.crew_activate_rate,
            crew_transfer_rate: v.crew_transfer_rate,
            star_harvest_ramp_margin: v.star_harvest_ramp_margin,
            planet_extract_range_factor: v.planet_extract_range_factor,
            planet_extract_range_bonus: v.planet_extract_range_bonus,
            planet_harvest_ramp_ratio: v.planet_harvest_ramp_ratio,
            harvest_eff_min: v.harvest_eff_min,
            harvest_eff_max: v.harvest_eff_max,
            unequip_time_ratio: v.unequip_time_ratio,
            dismantle_refund_ratio: v.dismantle_refund_ratio,
            dismantle_work_ratio: v.dismantle_work_ratio,
            blueprints: v.blueprints.iter().copied().map(Into::into).collect(),
            techs: v.techs.iter().copied().map(Into::into).collect(),
            special_projects: v.special_projects.iter().copied().map(Into::into).collect(),
        }
    }
}

impl From<AbilityStats> for wire::AbilityStats {
    fn from(v: AbilityStats) -> Self {
        Self {
            range: v.range,
            fuel_cost: v.fuel_cost,
            cooldown: v.cooldown,
            duration: v.duration,
        }
    }
}

impl From<SpecialRewardKind> for wire::SpecialRewardKind {
    fn from(v: SpecialRewardKind) -> Self {
        use wire::special_reward_kind::{
            ComboResourcesAndResearch, CompleteTech, GrantModule, Kind, ResearchProgress,
            Resources,
        };
        Self {
            kind: Some(match v {
                SpecialRewardKind::Resources { fuel, biomass, mineral, pop } => {
                    Kind::Resources(Resources { fuel, biomass, mineral, pop })
                }
                SpecialRewardKind::ResearchProgress { amount } => {
                    Kind::ResearchProgress(ResearchProgress { amount })
                }
                SpecialRewardKind::CompleteTech { preferred } => Kind::CompleteTech(CompleteTech {
                    preferred: preferred.map(|id| wire::TechId::from(id) as i32),
                }),
                SpecialRewardKind::GrantModule { blueprint } => Kind::GrantModule(GrantModule {
                    blueprint: wire::BlueprintId::from(blueprint) as i32,
                }),
                SpecialRewardKind::ComboResourcesAndResearch {
                    fuel,
                    biomass,
                    mineral,
                    research,
                } => Kind::ComboResourcesAndResearch(ComboResourcesAndResearch {
                    fuel,
                    biomass,
                    mineral,
                    research,
                }),
            }),
        }
    }
}

impl From<LootTableEntry> for wire::LootTableEntry {
    fn from(v: LootTableEntry) -> Self {
        Self {
            probability: v.probability,
            reward: Some(v.reward.into()),
        }
    }
}

impl From<SpecialProjectSpec> for wire::SpecialProjectSpec {
    fn from(v: SpecialProjectSpec) -> Self {
        Self {
            id: wire::SpecialProjectKind::from(v.id) as i32,
            queue: wire::SpecialProjectQueue::from(v.queue) as i32,
            work_required: v.work_required,
            loot: v.loot.iter().copied().map(Into::into).collect(),
        }
    }
}

impl From<BlueprintSpec> for wire::BlueprintSpec {
    fn from(v: BlueprintSpec) -> Self {
        Self {
            id: wire::BlueprintId::from(v.id) as i32,
            kind: wire::FacilityKind::from(v.kind) as i32,
            tier: v.tier.into(),
            equip_time: v.equip_time,
            build_cost: Some(v.build_cost.into()),
            build_work: v.build_work,
            fuel_upkeep: v.fuel_upkeep,
            workstations: v.workstations.into(),
            unlock_tech: v.unlock_tech.map(|id| wire::TechId::from(id) as i32),
            research_per_worker: v.research_per_worker,
            weapon: v.weapon.map(Into::into),
            hull_repair: v.hull_repair.map(|repair| wire::HullRepairStats {
                hp_per_worker: repair.hp_per_worker,
                workstations: repair.workstations.into(),
                mineral_per_hp: repair.mineral_per_hp,
            }),
            ability: v.ability.map(Into::into),
        }
    }
}

impl From<WeaponStats> for wire::WeaponStats {
    fn from(v: WeaponStats) -> Self {
        Self {
            range: v.range,
            accuracy: v.accuracy,
            damage: v.damage,
            cooldown: v.cooldown,
            fuel_per_shot: v.fuel_per_shot,
            mineral_per_shot: v.mineral_per_shot,
            artillery_jamming: v.artillery_jamming,
        }
    }
}

impl From<TechSpec> for wire::TechSpec {
    fn from(v: TechSpec) -> Self {
        Self {
            id: wire::TechId::from(v.id) as i32,
            category: wire::TechCategory::from(v.category) as i32,
            cost: v.cost,
            tier: v.tier.into(),
            prereq_a: v.prereq_a.map(|id| wire::TechId::from(id) as i32),
            prereq_b: v.prereq_b.map(|id| wire::TechId::from(id) as i32),
            sensor_bonus: v.sensor_bonus,
            fuel_efficiency_bonus: v.fuel_efficiency_bonus,
            solar_refuel_bonus: v.solar_refuel_bonus,
            bio_efficiency_bonus: v.bio_efficiency_bonus,
            mining_bonus: v.mining_bonus,
            max_hp_bonus: v.max_hp_bonus,
            research_bonus: v.research_bonus,
            unlocks_gate_activation: v.unlocks_gate_activation,
            unlocks_blueprint: v.unlocks_blueprint.map(|id| wire::BlueprintId::from(id) as i32),
            unlocks_wormhole_travel: v.unlocks_wormhole_travel,
            researchable: v.researchable,
        }
    }
}

// Protobuf permits NaN and infinity, which the previous JSON inputs did not.
fn finite(value: f64, field: &str) -> Result<f64, String> {
    if value.is_finite() {
        Ok(value)
    } else {
        Err(format!("{field} must be finite"))
    }
}

fn narrow<T, V: Copy + std::fmt::Display>(value: V, field: &str) -> Result<T, String>
where
    T: TryFrom<V>,
{
    T::try_from(value).map_err(|_| format!("{field} out of range: {value}"))
}

impl TryFrom<wire::MatchConfig> for MatchConfig {
    type Error = String;

    fn try_from(v: wire::MatchConfig) -> Result<Self, Self::Error> {
        let defaults = std::cell::OnceCell::new();
        let defaults = || defaults.get_or_init(MatchConfig::default);
        Ok(Self {
            seed: v.seed,
            player_name: v.player_name,
            player_color: v.player_color,
            ai_count: v.ai_count as usize,
            map_half_size: finite(v.map_half_size.unwrap_or_else(|| defaults().map_half_size), "map_half_size")?,
            star_density: finite(v.star_density.unwrap_or_else(|| defaults().star_density), "star_density")?,
            planet_rarity: finite(v.planet_rarity.unwrap_or_else(|| defaults().planet_rarity), "planet_rarity")?,
            pulsar_count: v.pulsar_count.map_or_else(|| defaults().pulsar_count, |count| count as usize),
            gate_count: v.gate_count.map_or_else(|| defaults().gate_count, |count| count as usize),
            wall_close_speed: finite(v.wall_close_speed.unwrap_or_else(|| defaults().wall_close_speed), "wall_close_speed")?,
            years_per_second: finite(v.years_per_second.unwrap_or_else(|| defaults().years_per_second), "years_per_second")?,
            research_progress_multiplier: finite(
                v.research_progress_multiplier.unwrap_or_else(|| defaults().research_progress_multiplier),
                "research_progress_multiplier",
            )?,
        })
    }
}

impl TryFrom<wire::RouteStop> for RouteStop {
    type Error = String;

    fn try_from(v: wire::RouteStop) -> Result<Self, Self::Error> {
        use wire::route_stop::Kind;
        Ok(match v.kind.ok_or("missing route stop kind")? {
            Kind::Waypoint(v) => Self::Waypoint { x: finite(v.x, "x")?, y: finite(v.y, "y")? },
            Kind::OrbitStar(v) => Self::OrbitStar {
                star_id: narrow(v.star_id, "star_id")?,
                radius: finite(v.radius, "radius")?,
                direction: narrow(v.direction, "direction")?,
            },
            Kind::OrbitPlanet(v) => Self::OrbitPlanet {
                planet_id: narrow(v.planet_id, "planet_id")?,
                radius: finite(v.radius, "radius")?,
                direction: narrow(v.direction, "direction")?,
            },
            Kind::DockGate(v) => Self::DockGate { gate_id: narrow(v.gate_id, "gate_id")? },
            Kind::FollowShip(v) => Self::FollowShip {
                target_id: narrow(v.target_id, "target_id")?,
                stand_off: finite(v.stand_off, "stand_off")?,
            },
            Kind::LootDebris(v) => Self::LootDebris { debris_id: v.debris_id },
            Kind::EnterWormhole(v) => Self::EnterWormhole {
                wormhole_id: narrow(v.wormhole_id, "wormhole_id")?,
            },
        })
    }
}

impl TryFrom<wire::Command> for Command {
    type Error = String;

    fn try_from(v: wire::Command) -> Result<Self, Self::Error> {
        use wire::command::Action;
        Ok(match v.action.ok_or("missing command action")? {
            Action::SetManualThrust(v) => Self::SetManualThrust { x: finite(v.x, "x")?, y: finite(v.y, "y")? },
            Action::CutThrust(_) => Self::CutThrust,
            Action::SetCruiseSpeed(v) => Self::SetCruiseSpeed { speed: finite(v.speed, "speed")? },
            Action::SetRoute(v) => Self::SetRoute {
                stops: v.stops.into_iter().map(TryInto::try_into).collect::<Result<_, _>>()?,
            },
            Action::PushRouteStop(v) => Self::PushRouteStop { stop: v.stop.ok_or("missing route stop")?.try_into()? },
            Action::ClearRoute(_) => Self::ClearRoute,
            Action::SetActivePopRatio(v) => Self::SetActivePopRatio { ratio: finite(v.ratio, "ratio")? },
            Action::EquipModule(v) => Self::EquipModule { slot_index: v.slot_index as usize, item_id: v.item_id },
            Action::UnequipSlot(v) => Self::UnequipSlot { slot_index: v.slot_index as usize },
            Action::SetSlotMode(v) => Self::SetSlotMode {
                slot_index: v.slot_index as usize,
                mode: Decoded::try_from(v.mode)?.0,
            },
            Action::SetAutoEquip(v) => Self::SetAutoEquip { enabled: v.enabled },
            Action::QueueFactory(v) => Self::QueueFactory { blueprint: Decoded::try_from(v.blueprint)?.0 },
            Action::DismantleModule(v) => Self::DismantleModule { item_id: v.item_id },
            Action::CancelFactoryQueue(v) => Self::CancelFactoryQueue { queue_index: v.queue_index as usize },
            Action::SetDebrisSalvageOrder(v) => Self::SetDebrisSalvageOrder {
                debris_id: v.debris_id,
                order: v.order,
            },
            Action::SetResearchProjects(v) => Self::SetResearchProjects {
                projects: v.projects.into_iter().map(|id| Decoded::try_from(id).map(|decoded| decoded.0)).collect::<Result<_, _>>()?,
            },
            Action::SetTargetShip(v) => Self::SetTargetShip {
                target_id: v.target_id.map(|id| narrow(id, "target_id")).transpose()?,
            },
            Action::SetTargetEntity(v) => Self::SetTargetEntity {
                target_id: v.target_id,
            },
            Action::SetAutoEngage(v) => Self::SetAutoEngage { enabled: v.enabled },
            Action::LaunchTorpedo(v) => Self::LaunchTorpedo { vx: finite(v.vx, "vx")?, vy: finite(v.vy, "vy")? },
            Action::Teleport(v) => Self::Teleport { x: finite(v.x, "x")?, y: finite(v.y, "y")? },
            Action::SpawnBlackhole(v) => Self::SpawnBlackhole { x: finite(v.x, "x")?, y: finite(v.y, "y")? },
            Action::StartSpecialProject(v) => Self::StartSpecialProject { project_id: v.project_id },
            Action::CancelSpecialProject(_) => Self::CancelSpecialProject,
            Action::SetPaused(v) => Self::SetPaused { paused: v.paused },
            Action::SetGameSpeed(v) => Self::SetGameSpeed { speed: finite(v.speed, "speed")? },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use prost::Message;

    #[test]
    fn clearing_target_is_distinct_from_targeting_ship_zero() {
        use wire::command::{Action, SetTargetShip};

        for target_id in [None, Some(0)] {
            let bytes = wire::Command {
                action: Some(Action::SetTargetShip(SetTargetShip { target_id })),
            }
            .encode_to_vec();
            let command = Command::try_from(wire::Command::decode(bytes.as_slice()).unwrap()).unwrap();
            assert!(matches!(
                command,
                Command::SetTargetShip { target_id: actual } if actual.map(u32::from) == target_id
            ));
        }

        assert!(Command::try_from(wire::Command {
            action: Some(Action::SetTargetShip(SetTargetShip { target_id: Some(65536) })),
        })
        .is_err());
    }

    #[test]
    fn torpedo_launch_preserves_signed_velocity_and_rejects_nonfinite_components() {
        use wire::command::{Action, LaunchTorpedo};

        let decode = |vx, vy| {
            let bytes = wire::Command {
                action: Some(Action::LaunchTorpedo(LaunchTorpedo { vx, vy })),
            }
            .encode_to_vec();
            Command::try_from(wire::Command::decode(bytes.as_slice()).unwrap())
        };
        for (x, y) in [(0.0, 0.0), (-125.25, 80.5)] {
            assert!(matches!(decode(x, y), Ok(Command::LaunchTorpedo { vx, vy }) if vx == x && vy == y));
        }
        assert!(decode(f64::NAN, 0.0).is_err());
        assert!(decode(0.0, f64::INFINITY).is_err());
    }

    #[test]
    fn reset_config_keeps_explicit_zero_and_defaults_omitted_values() {
        let seed = u64::MAX;
        let bytes = wire::MatchConfig { seed, pulsar_count: Some(0), ..Default::default() }
            .encode_to_vec();
        let config = MatchConfig::try_from(wire::MatchConfig::decode(bytes.as_slice()).unwrap()).unwrap();

        assert_eq!(config.seed, seed);
        assert_eq!(config.pulsar_count, 0);
        assert_eq!(config.gate_count, MatchConfig::default().gate_count);
        assert_eq!(config.research_progress_multiplier, 1.0);
    }

    #[test]
    fn research_progress_multiplier_is_decoded_and_validated() {
        let bytes = wire::MatchConfig {
            ai_count: 1,
            research_progress_multiplier: Some(2.5),
            ..Default::default()
        }
        .encode_to_vec();
        let mut config = MatchConfig::try_from(wire::MatchConfig::decode(bytes.as_slice()).unwrap()).unwrap();
        assert_eq!(config.research_progress_multiplier, 2.5);
        assert!(config.is_valid());
        config.research_progress_multiplier = 0.0;
        assert!(!config.is_valid());
    }

    #[test]
    fn rejects_nonfinite_inputs_before_simulation() {
        assert!(MatchConfig::try_from(wire::MatchConfig {
            research_progress_multiplier: Some(f64::INFINITY),
            ..Default::default()
        })
        .is_err());
        assert!(MatchConfig::try_from(wire::MatchConfig {
            years_per_second: Some(f64::NAN),
            ..Default::default()
        })
        .is_err());
        assert!(Command::try_from(wire::Command {
            action: Some(wire::command::Action::SetManualThrust(wire::Vec2 {
                x: f64::INFINITY,
                y: 0.0,
            })),
        })
        .is_err());
        assert!(Command::try_from(wire::Command {
            action: Some(wire::command::Action::SetGameSpeed(
                wire::command::SetGameSpeed { speed: f64::NAN },
            )),
        })
        .is_err());
        assert!(matches!(
            Command::try_from(wire::Command {
                action: Some(wire::command::Action::SetGameSpeed(
                    wire::command::SetGameSpeed { speed: 0.5 },
                )),
            })
            .unwrap(),
            Command::SetGameSpeed { speed } if (speed - 0.5).abs() < 1e-12
        ));
    }
}
