use serde::{Deserialize, Serialize};

/// Extensible fungible resource kinds.
/// Adding a new resource only requires appending a variant and updating RESOURCE_COUNT.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResourceKind {
    Fuel = 0,
    Biomass = 1,
    Mineral = 2,
}

pub const RESOURCE_COUNT: usize = 3;

pub const ALL_RESOURCES: [ResourceKind; RESOURCE_COUNT] = [
    ResourceKind::Fuel,
    ResourceKind::Biomass,
    ResourceKind::Mineral,
];

impl ResourceKind {
    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }
}

/// Data-oriented fixed-size resource storage (Copy, zero heap allocation).
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct ResourcePool {
    pub fuel: f64,
    pub biomass: f64,
    pub mineral: f64,
}

impl ResourcePool {
    pub const ZERO: Self = Self {
        fuel: 0.0,
        biomass: 0.0,
        mineral: 0.0,
    };

    #[inline]
    pub const fn new(fuel: f64, biomass: f64, mineral: f64) -> Self {
        Self {
            fuel,
            biomass,
            mineral,
        }
    }

    #[inline]
    pub fn get(&self, kind: ResourceKind) -> f64 {
        match kind {
            ResourceKind::Fuel => self.fuel,
            ResourceKind::Biomass => self.biomass,
            ResourceKind::Mineral => self.mineral,
        }
    }

    #[inline]
    pub fn get_mut(&mut self, kind: ResourceKind) -> &mut f64 {
        match kind {
            ResourceKind::Fuel => &mut self.fuel,
            ResourceKind::Biomass => &mut self.biomass,
            ResourceKind::Mineral => &mut self.mineral,
        }
    }

    #[inline]
    pub fn add_clamped(&mut self, kind: ResourceKind, delta: f64, cap: f64) -> f64 {
        let slot = self.get_mut(kind);
        let prev = *slot;
        *slot = (prev + delta).clamp(0.0, cap);
        *slot - prev
    }

    #[inline]
    pub fn can_afford(&self, cost: &ResourcePool) -> bool {
        self.fuel >= cost.fuel && self.biomass >= cost.biomass && self.mineral >= cost.mineral
    }

    #[inline]
    pub fn spend(&mut self, cost: &ResourcePool) -> bool {
        if !self.can_afford(cost) {
            return false;
        }
        self.fuel -= cost.fuel;
        self.biomass -= cost.biomass;
        self.mineral -= cost.mineral;
        true
    }
}

/// Functional categories for ship facilities.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FacilityKind {
    Residential,
    Research,
    Artillery,
    Drones,
    MineLauncher,
    Storage,
    Factory,
    Repair,
}

impl FacilityKind {
    #[inline]
    pub const fn is_weapon(self) -> bool {
        matches!(self, Self::Artillery | Self::Drones | Self::MineLauncher)
    }
}

/// Unique blueprint identifiers for equippable facility modules.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlueprintId {
    HabitatModule = 0,
    BioArcology = 1,
    ResearchLab = 2,
    QuantumObservatory = 3,
    LightArtillery = 4,
    RailArtillery = 5,
    DefenseDrones = 6,
    SwarmDrones = 7,
    MineLauncher = 8,
    CargoHold = 9,
    DeepVault = 10,
    Fabricator = 11,
    HeavyFabricator = 12,
    RepairBay = 13,
}

pub const BLUEPRINT_COUNT: usize = 14;

impl BlueprintId {
    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub fn spec(self) -> &'static BlueprintSpec {
        &BLUEPRINTS[self.index()]
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct WeaponStats {
    pub range: f64,
    pub accuracy: f64,
    pub damage: f64,
    pub cooldown: f64,
    pub fuel_per_shot: f64,
    /// Reduction to incoming enemy artillery accuracy (for Drones).
    pub artillery_jamming: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct HullRepairStats {
    pub hp_per_worker: f64,
    pub workstations: u8,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct BlueprintSpec {
    pub id: BlueprintId,
    pub kind: FacilityKind,
    pub tier: u8,
    pub equip_time: f64,
    pub build_cost: ResourcePool,
    pub build_work: f64,
    /// Continuous fuel upkeep per second while active.
    pub fuel_upkeep: f64,
    pub unlock_tech: Option<TechId>,
    /// Facility-specific outputs:
    pub pop_growth_per_worker: f64,
    pub pop_cap_bonus: f64,
    pub research_per_worker: f64,
    pub factory_work_per_worker: f64,
    pub storage_bonus: ResourcePool,
    pub weapon: Option<WeaponStats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hull_repair: Option<HullRepairStats>,
}

pub const BLUEPRINTS: [BlueprintSpec; BLUEPRINT_COUNT] = [
    BlueprintSpec {
        id: BlueprintId::HabitatModule,
        kind: FacilityKind::Residential,
        tier: 1,
        equip_time: 4.0,
        build_cost: ResourcePool::new(4.0, 6.0, 22.0),
        build_work: 18.0,
        fuel_upkeep: 0.04,
        unlock_tech: None,
        pop_growth_per_worker: 0.018,
        pop_cap_bonus: 35.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::BioArcology,
        kind: FacilityKind::Residential,
        tier: 2,
        equip_time: 6.0,
        build_cost: ResourcePool::new(8.0, 14.0, 48.0),
        build_work: 34.0,
        fuel_upkeep: 0.06,
        unlock_tech: Some(TechId::ClosedLoopBio),
        pop_growth_per_worker: 0.032,
        pop_cap_bonus: 75.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::new(0.0, 35.0, 0.0),
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::ResearchLab,
        kind: FacilityKind::Research,
        tier: 1,
        equip_time: 5.0,
        build_cost: ResourcePool::new(6.0, 0.0, 28.0),
        build_work: 22.0,
        fuel_upkeep: 0.22,
        unlock_tech: None,
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.28,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::QuantumObservatory,
        kind: FacilityKind::Research,
        tier: 2,
        equip_time: 8.0,
        build_cost: ResourcePool::new(14.0, 0.0, 62.0),
        build_work: 42.0,
        fuel_upkeep: 0.38,
        unlock_tech: Some(TechId::QuantumOptics),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.52,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::LightArtillery,
        kind: FacilityKind::Artillery,
        tier: 1,
        equip_time: 10.0,
        build_cost: ResourcePool::new(8.0, 0.0, 34.0),
        build_work: 26.0,
        fuel_upkeep: 0.16,
        unlock_tech: None,
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        hull_repair: None,
        weapon: Some(WeaponStats {
            range: 980.0,
            accuracy: 0.62,
            damage: 26.0,
            cooldown: 5.4,
            fuel_per_shot: 2.2,
            artillery_jamming: 0.0,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::RailArtillery,
        kind: FacilityKind::Artillery,
        tier: 2,
        equip_time: 14.0,
        build_cost: ResourcePool::new(16.0, 0.0, 70.0),
        build_work: 48.0,
        fuel_upkeep: 0.28,
        unlock_tech: Some(TechId::RailBallistics),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        hull_repair: None,
        weapon: Some(WeaponStats {
            range: 1220.0,
            accuracy: 0.70,
            damage: 44.0,
            cooldown: 6.2,
            fuel_per_shot: 3.6,
            artillery_jamming: 0.0,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::DefenseDrones,
        kind: FacilityKind::Drones,
        tier: 1,
        equip_time: 9.0,
        build_cost: ResourcePool::new(6.0, 0.0, 32.0),
        build_work: 24.0,
        fuel_upkeep: 0.12,
        unlock_tech: None,
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        hull_repair: None,
        weapon: Some(WeaponStats {
            range: 390.0,
            accuracy: 0.88,
            damage: 9.0,
            cooldown: 1.7,
            fuel_per_shot: 0.35,
            artillery_jamming: 0.24,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::SwarmDrones,
        kind: FacilityKind::Drones,
        tier: 2,
        equip_time: 12.0,
        build_cost: ResourcePool::new(12.0, 0.0, 64.0),
        build_work: 44.0,
        fuel_upkeep: 0.20,
        unlock_tech: Some(TechId::SwarmGuidance),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        hull_repair: None,
        weapon: Some(WeaponStats {
            range: 460.0,
            accuracy: 0.92,
            damage: 14.5,
            cooldown: 1.45,
            fuel_per_shot: 0.45,
            artillery_jamming: 0.36,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::MineLauncher,
        kind: FacilityKind::MineLauncher,
        tier: 1,
        equip_time: 11.0,
        build_cost: ResourcePool::new(8.0, 0.0, 40.0),
        build_work: 30.0,
        fuel_upkeep: 0.08,
        unlock_tech: Some(TechId::ProximityMines),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        hull_repair: None,
        weapon: Some(WeaponStats {
            range: 240.0,
            accuracy: 1.0,
            damage: 68.0,
            cooldown: 9.0,
            fuel_per_shot: 2.0,
            artillery_jamming: 0.0,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::CargoHold,
        kind: FacilityKind::Storage,
        tier: 1,
        equip_time: 3.5,
        build_cost: ResourcePool::new(2.0, 0.0, 18.0),
        build_work: 15.0,
        fuel_upkeep: 0.02,
        unlock_tech: None,
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::new(50.0, 50.0, 60.0),
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::DeepVault,
        kind: FacilityKind::Storage,
        tier: 2,
        equip_time: 5.5,
        build_cost: ResourcePool::new(6.0, 0.0, 44.0),
        build_work: 30.0,
        fuel_upkeep: 0.03,
        unlock_tech: Some(TechId::CoreDrills),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::new(110.0, 110.0, 140.0),
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::Fabricator,
        kind: FacilityKind::Factory,
        tier: 1,
        equip_time: 5.0,
        build_cost: ResourcePool::new(6.0, 0.0, 26.0),
        build_work: 22.0,
        fuel_upkeep: 0.16,
        unlock_tech: None,
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.24,
        storage_bonus: ResourcePool::ZERO,
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::HeavyFabricator,
        kind: FacilityKind::Factory,
        tier: 2,
        equip_time: 8.0,
        build_cost: ResourcePool::new(12.0, 0.0, 58.0),
        build_work: 40.0,
        fuel_upkeep: 0.26,
        unlock_tech: Some(TechId::RapidFab),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.46,
        storage_bonus: ResourcePool::ZERO,
        weapon: None,
        hull_repair: None,
    },
    BlueprintSpec {
        id: BlueprintId::RepairBay,
        kind: FacilityKind::Repair,
        tier: 2,
        equip_time: 7.0,
        build_cost: ResourcePool::new(8.0, 0.0, 36.0),
        build_work: 32.0,
        fuel_upkeep: 0.12,
        unlock_tech: Some(TechId::CompositeHull),
        pop_growth_per_worker: 0.0,
        pop_cap_bonus: 0.0,
        research_per_worker: 0.0,
        factory_work_per_worker: 0.0,
        storage_bonus: ResourcePool::ZERO,
        weapon: None,
        hull_repair: Some(HullRepairStats {
            hp_per_worker: 0.10,
            workstations: 5,
        }),
    },
];

/// Tech tree identifiers. Shared across all civilizations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TechId {
    WidebandSensors = 0,
    DeepScanArray = 1,
    QuantumOptics = 2,
    IonInjectors = 3,
    SolarCollectors = 4,
    ClosedLoopBio = 5,
    CoreDrills = 6,
    CompositeHull = 7,
    RapidFab = 8,
    RailBallistics = 9,
    SwarmGuidance = 10,
    ProximityMines = 11,
    AncientCipher = 12,
    WarpGateActivation = 13,
}

pub const TECH_COUNT: usize = 14;

pub const ALL_TECHS: [TechId; TECH_COUNT] = [
    TechId::WidebandSensors,
    TechId::DeepScanArray,
    TechId::QuantumOptics,
    TechId::IonInjectors,
    TechId::SolarCollectors,
    TechId::ClosedLoopBio,
    TechId::CoreDrills,
    TechId::CompositeHull,
    TechId::RapidFab,
    TechId::RailBallistics,
    TechId::SwarmGuidance,
    TechId::ProximityMines,
    TechId::AncientCipher,
    TechId::WarpGateActivation,
];

impl TechId {
    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub const fn bit(self) -> u32 {
        1u32 << (self as u32)
    }

    #[inline]
    pub fn spec(self) -> &'static TechSpec {
        &TECHS[self.index()]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TechCategory {
    Surveillance,
    Efficiency,
    Blueprints,
    Extraction,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct TechSpec {
    pub id: TechId,
    pub category: TechCategory,
    pub cost: f64,
    pub tier: u8,
    pub prereq_a: Option<TechId>,
    pub prereq_b: Option<TechId>,
    pub sensor_bonus: f64,
    pub fuel_efficiency_bonus: f64,
    pub solar_refuel_bonus: f64,
    pub bio_efficiency_bonus: f64,
    pub mining_bonus: f64,
    pub max_hp_bonus: f64,
    pub research_bonus: f64,
    pub unlocks_gate_activation: bool,
    pub unlocks_blueprint: Option<BlueprintId>,
}

pub const TECHS: [TechSpec; TECH_COUNT] = [
    TechSpec {
        id: TechId::WidebandSensors,
        category: TechCategory::Surveillance,
        cost: 28.0,
        tier: 1,
        prereq_a: None,
        prereq_b: None,
        sensor_bonus: 650.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::DeepScanArray,
        category: TechCategory::Surveillance,
        cost: 56.0,
        tier: 2,
        prereq_a: Some(TechId::WidebandSensors),
        prereq_b: None,
        sensor_bonus: 950.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::QuantumOptics,
        category: TechCategory::Surveillance,
        cost: 88.0,
        tier: 3,
        prereq_a: Some(TechId::DeepScanArray),
        prereq_b: None,
        sensor_bonus: 1100.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.20,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::QuantumObservatory),
    },
    TechSpec {
        id: TechId::IonInjectors,
        category: TechCategory::Efficiency,
        cost: 34.0,
        tier: 1,
        prereq_a: None,
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.22,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::SolarCollectors,
        category: TechCategory::Efficiency,
        cost: 42.0,
        tier: 2,
        prereq_a: Some(TechId::IonInjectors),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.45,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::ClosedLoopBio,
        category: TechCategory::Efficiency,
        cost: 46.0,
        tier: 1,
        prereq_a: None,
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.30,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::BioArcology),
    },
    TechSpec {
        id: TechId::CoreDrills,
        category: TechCategory::Efficiency,
        cost: 44.0,
        tier: 1,
        prereq_a: None,
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.45,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::DeepVault),
    },
    TechSpec {
        id: TechId::CompositeHull,
        category: TechCategory::Efficiency,
        cost: 52.0,
        tier: 2,
        prereq_a: Some(TechId::CoreDrills),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 80.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::RepairBay),
    },
    TechSpec {
        id: TechId::RapidFab,
        category: TechCategory::Blueprints,
        cost: 62.0,
        tier: 2,
        prereq_a: Some(TechId::CoreDrills),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.15,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::HeavyFabricator),
    },
    TechSpec {
        id: TechId::RailBallistics,
        category: TechCategory::Blueprints,
        cost: 68.0,
        tier: 2,
        prereq_a: Some(TechId::IonInjectors),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::RailArtillery),
    },
    TechSpec {
        id: TechId::SwarmGuidance,
        category: TechCategory::Blueprints,
        cost: 64.0,
        tier: 2,
        prereq_a: Some(TechId::WidebandSensors),
        prereq_b: None,
        sensor_bonus: 200.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::SwarmDrones),
    },
    TechSpec {
        id: TechId::ProximityMines,
        category: TechCategory::Blueprints,
        cost: 48.0,
        tier: 2,
        prereq_a: Some(TechId::CoreDrills),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_blueprint: Some(BlueprintId::MineLauncher),
    },
    TechSpec {
        id: TechId::AncientCipher,
        category: TechCategory::Extraction,
        cost: 76.0,
        tier: 2,
        prereq_a: Some(TechId::WidebandSensors),
        prereq_b: None,
        sensor_bonus: 250.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.12,
        unlocks_gate_activation: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::WarpGateActivation,
        category: TechCategory::Extraction,
        cost: 135.0,
        tier: 3,
        prereq_a: Some(TechId::AncientCipher),
        prereq_b: Some(TechId::IonInjectors),
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: true,
        unlocks_blueprint: None,
    },
];

/// Serializable static catalog sent to frontends on initialization.
#[derive(Debug, Serialize)]
pub struct StaticCatalog {
    pub map_half_size: f64,
    pub facility_slots: usize,
    pub gate_activate_time: f64,
    pub gate_dock_radius: f64,
    pub gate_extract_radius: f64,
    pub blueprints: &'static [BlueprintSpec],
    pub techs: &'static [TechSpec],
}
