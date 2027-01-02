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
    Research,
    Artillery,
    Drones,
    TorpedoLauncher,
    Repair,
    Teleporter,
    BlackholeGenerator,
}

impl FacilityKind {
    #[inline]
    pub const fn is_weapon(self) -> bool {
        matches!(self, Self::Artillery | Self::Drones | Self::TorpedoLauncher)
    }

    #[inline]
    pub const fn is_active_ability(self) -> bool {
        matches!(
            self,
            Self::TorpedoLauncher | Self::Teleporter | Self::BlackholeGenerator
        )
    }
}

/// Unique blueprint identifiers for equippable facility modules.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlueprintId {
    ResearchLab = 0,
    QuantumObservatory = 1,
    LightArtillery = 2,
    RailArtillery = 3,
    DefenseDrones = 4,
    SwarmDrones = 5,
    TorpedoLauncher = 6,
    RepairBay = 7,
    PhaseTeleporter = 8,
    SingularityGenerator = 9,
}

pub const BLUEPRINT_COUNT: usize = 10;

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
    /// Direct fire range in km, or the launcher aim radius (1 km per km/year).
    pub range: f64,
    pub accuracy: f64,
    pub damage: f64,
    pub cooldown: f64,
    pub fuel_per_shot: f64,
    pub mineral_per_shot: f64,
    /// Reduction to incoming enemy artillery accuracy (for Drones).
    pub artillery_jamming: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct HullRepairStats {
    pub hp_per_worker: f64,
    pub workstations: u8,
    pub mineral_per_hp: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct AbilityStats {
    pub range: f64,
    pub fuel_cost: f64,
    pub cooldown: f64,
    /// Active phenomenon lifetime in game years (0.0 for instant abilities like teleport).
    pub duration: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct BlueprintSpec {
    pub id: BlueprintId,
    pub kind: FacilityKind,
    pub tier: u8,
    pub equip_time: f64,
    pub build_cost: ResourcePool,
    pub build_work: f64,
    /// Continuous fuel upkeep per year while active.
    pub fuel_upkeep: f64,
    /// Maximum crew capacity for this facility.
    pub workstations: u8,
    pub unlock_tech: Option<TechId>,
    /// Facility-specific outputs:
    pub research_per_worker: f64,
    pub weapon: Option<WeaponStats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hull_repair: Option<HullRepairStats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ability: Option<AbilityStats>,
}

impl BlueprintSpec {
    #[inline]
    pub fn unequip_time(&self) -> f64 {
        self.equip_time * crate::ship::UNEQUIP_TIME_RATIO
    }

    #[inline]
    pub fn dismantle_work(&self) -> f64 {
        self.build_work * crate::ship::DISMANTLE_WORK_RATIO
    }

    #[inline]
    pub fn dismantle_yield(&self) -> ResourcePool {
        ResourcePool::new(
            self.build_cost.fuel * crate::ship::DISMANTLE_REFUND_RATIO,
            self.build_cost.biomass * crate::ship::DISMANTLE_REFUND_RATIO,
            self.build_cost.mineral * crate::ship::DISMANTLE_REFUND_RATIO,
        )
    }
}

pub const BLUEPRINTS: [BlueprintSpec; BLUEPRINT_COUNT] = [
    BlueprintSpec {
        id: BlueprintId::ResearchLab,
        kind: FacilityKind::Research,
        tier: 1,
        equip_time: 5.0,
        build_cost: ResourcePool::new(6.0, 0.0, 28.0),
        build_work: 22.0,
        fuel_upkeep: 0.22,
        workstations: 7,
        unlock_tech: None,
        research_per_worker: 0.28,
        weapon: None,
        hull_repair: None,
        ability: None,
    },
    BlueprintSpec {
        id: BlueprintId::QuantumObservatory,
        kind: FacilityKind::Research,
        tier: 2,
        equip_time: 8.0,
        build_cost: ResourcePool::new(14.0, 0.0, 62.0),
        build_work: 42.0,
        fuel_upkeep: 0.38,
        workstations: 7,
        unlock_tech: Some(TechId::QuantumOptics),
        research_per_worker: 0.52,
        weapon: None,
        hull_repair: None,
        ability: None,
    },
    BlueprintSpec {
        id: BlueprintId::LightArtillery,
        kind: FacilityKind::Artillery,
        tier: 1,
        equip_time: 10.0,
        build_cost: ResourcePool::new(8.0, 0.0, 34.0),
        build_work: 26.0,
        fuel_upkeep: 0.16,
        workstations: 6,
        unlock_tech: None,
        research_per_worker: 0.0,
        hull_repair: None,
        ability: None,
        weapon: Some(WeaponStats {
            range: 980.0,
            accuracy: 0.62,
            damage: 26.0,
            cooldown: 5.4,
            fuel_per_shot: 2.2,
            mineral_per_shot: 1.5,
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
        workstations: 6,
        unlock_tech: Some(TechId::RailBallistics),
        research_per_worker: 0.0,
        hull_repair: None,
        ability: None,
        weapon: Some(WeaponStats {
            range: 1220.0,
            accuracy: 0.70,
            damage: 44.0,
            cooldown: 6.2,
            fuel_per_shot: 3.6,
            mineral_per_shot: 2.8,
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
        workstations: 5,
        unlock_tech: None,
        research_per_worker: 0.0,
        hull_repair: None,
        ability: None,
        weapon: Some(WeaponStats {
            range: 390.0,
            accuracy: 0.88,
            damage: 9.0,
            cooldown: 1.7,
            fuel_per_shot: 0.35,
            mineral_per_shot: 0.0,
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
        workstations: 5,
        unlock_tech: Some(TechId::SwarmGuidance),
        research_per_worker: 0.0,
        hull_repair: None,
        ability: None,
        weapon: Some(WeaponStats {
            range: 460.0,
            accuracy: 0.92,
            damage: 14.5,
            cooldown: 1.45,
            fuel_per_shot: 0.45,
            mineral_per_shot: 0.0,
            artillery_jamming: 0.36,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::TorpedoLauncher,
        kind: FacilityKind::TorpedoLauncher,
        tier: 1,
        equip_time: 11.0,
        build_cost: ResourcePool::new(8.0, 0.0, 40.0),
        build_work: 30.0,
        fuel_upkeep: 0.08,
        workstations: 3,
        unlock_tech: Some(TechId::ProximityTorpedoes),
        research_per_worker: 0.0,
        hull_repair: None,
        ability: None,
        weapon: Some(WeaponStats {
            range: 240.0,
            accuracy: 1.0,
            damage: crate::combat::TORPEDO_DAMAGE,
            cooldown: 9.0,
            fuel_per_shot: 2.0,
            mineral_per_shot: 0.0,
            artillery_jamming: 0.0,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::RepairBay,
        kind: FacilityKind::Repair,
        tier: 2,
        equip_time: 7.0,
        build_cost: ResourcePool::new(8.0, 0.0, 36.0),
        build_work: 32.0,
        fuel_upkeep: 0.12,
        workstations: 5,
        unlock_tech: Some(TechId::CompositeHull),
        research_per_worker: 0.0,
        weapon: None,
        hull_repair: Some(HullRepairStats {
            hp_per_worker: 0.35,
            workstations: 5,
            mineral_per_hp: 0.40,
        }),
        ability: None,
    },
    BlueprintSpec {
        id: BlueprintId::PhaseTeleporter,
        kind: FacilityKind::Teleporter,
        tier: 2,
        equip_time: 10.0,
        build_cost: ResourcePool::new(10.0, 0.0, 48.0),
        build_work: 36.0,
        fuel_upkeep: 0.14,
        workstations: 3,
        unlock_tech: Some(TechId::PhaseFolding),
        research_per_worker: 0.0,
        weapon: None,
        hull_repair: None,
        ability: Some(AbilityStats {
            range: 1350.0,
            fuel_cost: 14.0,
            cooldown: 12.0,
            duration: 0.0,
        }),
    },
    BlueprintSpec {
        id: BlueprintId::SingularityGenerator,
        kind: FacilityKind::BlackholeGenerator,
        tier: 3,
        equip_time: 14.0,
        build_cost: ResourcePool::new(16.0, 0.0, 74.0),
        build_work: 52.0,
        fuel_upkeep: 0.24,
        workstations: 4,
        unlock_tech: Some(TechId::SingularityForge),
        research_per_worker: 0.0,
        weapon: None,
        hull_repair: None,
        ability: Some(AbilityStats {
            range: 640.0,
            fuel_cost: 28.0,
            cooldown: 22.0,
            duration: 4.0,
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
    RailBallistics = 8,
    SwarmGuidance = 9,
    ProximityTorpedoes = 10,
    AncientCipher = 11,
    WarpGateActivation = 12,
    PhaseFolding = 13,
    SingularityForge = 14,
    ClassicalMechanics = 15,
    FieldTheory = 16,
    StatisticalMechanics = 17,
    QuantumTheory = 18,
    WormholeStabilization = 19,
}

pub const TECH_COUNT: usize = 20;

pub const ALL_TECHS: [TechId; TECH_COUNT] = [
    TechId::WidebandSensors,
    TechId::DeepScanArray,
    TechId::QuantumOptics,
    TechId::IonInjectors,
    TechId::SolarCollectors,
    TechId::ClosedLoopBio,
    TechId::CoreDrills,
    TechId::CompositeHull,
    TechId::RailBallistics,
    TechId::SwarmGuidance,
    TechId::ProximityTorpedoes,
    TechId::AncientCipher,
    TechId::WarpGateActivation,
    TechId::PhaseFolding,
    TechId::SingularityForge,
    TechId::ClassicalMechanics,
    TechId::FieldTheory,
    TechId::StatisticalMechanics,
    TechId::QuantumTheory,
    TechId::WormholeStabilization,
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
    TheoreticalPhysics,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct TechSpec {
    pub id: TechId,
    pub category: TechCategory,
    pub cost: f64,
    pub tier: u8,
    pub researchable: bool,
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
    pub unlocks_wormhole_travel: bool,
    pub unlocks_blueprint: Option<BlueprintId>,
}

const fn theory(id: TechId, cost: f64, tier: u8, prereq_a: Option<TechId>) -> TechSpec {
    TechSpec {
        id,
        category: TechCategory::TheoreticalPhysics,
        cost,
        tier,
        researchable: true,
        prereq_a,
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.01,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    }
}

pub const TECHS: [TechSpec; TECH_COUNT] = [
    TechSpec {
        id: TechId::WidebandSensors,
        category: TechCategory::Surveillance,
        cost: 28.0,
        tier: 3,
        researchable: true,
        prereq_a: Some(TechId::FieldTheory),
        prereq_b: None,
        sensor_bonus: 650.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::DeepScanArray,
        category: TechCategory::Surveillance,
        cost: 56.0,
        tier: 4,
        researchable: true,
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
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::QuantumOptics,
        category: TechCategory::Surveillance,
        cost: 88.0,
        tier: 5,
        researchable: true,
        prereq_a: Some(TechId::DeepScanArray),
        prereq_b: Some(TechId::QuantumTheory),
        sensor_bonus: 1100.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.20,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::QuantumObservatory),
    },
    TechSpec {
        id: TechId::IonInjectors,
        category: TechCategory::Efficiency,
        cost: 34.0,
        tier: 2,
        researchable: true,
        prereq_a: Some(TechId::ClassicalMechanics),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.22,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::SolarCollectors,
        category: TechCategory::Efficiency,
        cost: 42.0,
        tier: 3,
        researchable: true,
        prereq_a: Some(TechId::StatisticalMechanics),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.45,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::ClosedLoopBio,
        category: TechCategory::Efficiency,
        cost: 46.0,
        tier: 3,
        researchable: true,
        prereq_a: Some(TechId::StatisticalMechanics),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.30,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::CoreDrills,
        category: TechCategory::Efficiency,
        cost: 44.0,
        tier: 2,
        researchable: true,
        prereq_a: Some(TechId::ClassicalMechanics),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.45,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::CompositeHull,
        category: TechCategory::Efficiency,
        cost: 52.0,
        tier: 3,
        researchable: true,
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
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::RepairBay),
    },
    TechSpec {
        id: TechId::RailBallistics,
        category: TechCategory::Blueprints,
        cost: 68.0,
        tier: 3,
        researchable: true,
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
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::RailArtillery),
    },
    TechSpec {
        id: TechId::SwarmGuidance,
        category: TechCategory::Blueprints,
        cost: 64.0,
        tier: 4,
        researchable: true,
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
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::SwarmDrones),
    },
    TechSpec {
        id: TechId::ProximityTorpedoes,
        category: TechCategory::Blueprints,
        cost: 48.0,
        tier: 3,
        researchable: true,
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
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::TorpedoLauncher),
    },
    TechSpec {
        id: TechId::AncientCipher,
        category: TechCategory::Extraction,
        cost: 76.0,
        tier: 1,
        researchable: true,
        prereq_a: None,
        prereq_b: None,
        sensor_bonus: 250.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.12,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::WarpGateActivation,
        category: TechCategory::Extraction,
        cost: 0.0,
        tier: 2,
        researchable: false,
        prereq_a: None,
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: true,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: None,
    },
    TechSpec {
        id: TechId::PhaseFolding,
        category: TechCategory::Blueprints,
        cost: 64.0,
        tier: 4,
        researchable: true,
        prereq_a: Some(TechId::IonInjectors),
        prereq_b: Some(TechId::WidebandSensors),
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::PhaseTeleporter),
    },
    TechSpec {
        id: TechId::SingularityForge,
        category: TechCategory::Blueprints,
        cost: 96.0,
        tier: 5,
        researchable: true,
        prereq_a: Some(TechId::PhaseFolding),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: false,
        unlocks_blueprint: Some(BlueprintId::SingularityGenerator),
    },
    theory(TechId::ClassicalMechanics, 10.0, 1, None),
    theory(TechId::FieldTheory, 14.0, 2, Some(TechId::ClassicalMechanics)),
    theory(TechId::StatisticalMechanics, 14.0, 2, Some(TechId::ClassicalMechanics)),
    theory(TechId::QuantumTheory, 18.0, 3, Some(TechId::FieldTheory)),
    TechSpec {
        id: TechId::WormholeStabilization,
        category: TechCategory::Efficiency,
        cost: 48.0,
        tier: 4,
        researchable: true,
        prereq_a: Some(TechId::QuantumTheory),
        prereq_b: None,
        sensor_bonus: 0.0,
        fuel_efficiency_bonus: 0.0,
        solar_refuel_bonus: 0.0,
        bio_efficiency_bonus: 0.0,
        mining_bonus: 0.0,
        max_hp_bonus: 0.0,
        research_bonus: 0.0,
        unlocks_gate_activation: false,
        unlocks_wormhole_travel: true,
        unlocks_blueprint: None,
    },
];

/// Which ship queue advances a special project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpecialProjectQueue {
    Research,
    Manufacture,
}

/// Ancient anomaly / precursor artifact archetypes attached to stars or planets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpecialProjectKind {
    AncientDataVault = 0,
    PrecursorRelic = 1,
    SolarAnomaly = 2,
    DerelictShipyard = 3,
    BioSanctuary = 4,
    GateCipher = 5,
}

pub const SPECIAL_PROJECT_KIND_COUNT: usize = 6;

impl SpecialProjectKind {
    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub const fn is_gate_key(self) -> bool {
        matches!(self, Self::GateCipher)
    }

    #[inline]
    pub fn spec(self) -> &'static SpecialProjectSpec {
        &SPECIAL_PROJECTS[self.index()]
    }
}

/// Transparent reward outcome entry visible to players before starting a special project.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SpecialRewardKind {
    Resources {
        fuel: f64,
        biomass: f64,
        mineral: f64,
        pop: f64,
    },
    ResearchProgress {
        amount: f64,
    },
    CompleteTech {
        preferred: Option<TechId>,
    },
    GrantModule {
        blueprint: BlueprintId,
    },
    ComboResourcesAndResearch {
        fuel: f64,
        biomass: f64,
        mineral: f64,
        research: f64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct LootTableEntry {
    pub probability: f64,
    pub reward: SpecialRewardKind,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct SpecialProjectSpec {
    pub id: SpecialProjectKind,
    pub queue: SpecialProjectQueue,
    pub work_required: f64,
    pub loot: &'static [LootTableEntry],
}

const LOOT_ANCIENT_DATA_VAULT: &[LootTableEntry] = &[
    LootTableEntry {
        probability: 0.45,
        reward: SpecialRewardKind::CompleteTech { preferred: None },
    },
    LootTableEntry {
        probability: 0.35,
        reward: SpecialRewardKind::ComboResourcesAndResearch {
            fuel: 30.0,
            biomass: 0.0,
            mineral: 45.0,
            research: 65.0,
        },
    },
    LootTableEntry {
        probability: 0.20,
        reward: SpecialRewardKind::GrantModule {
            blueprint: BlueprintId::QuantumObservatory,
        },
    },
];

const LOOT_PRECURSOR_RELIC: &[LootTableEntry] = &[
    LootTableEntry {
        probability: 0.40,
        reward: SpecialRewardKind::GrantModule {
            blueprint: BlueprintId::PhaseTeleporter,
        },
    },
    LootTableEntry {
        probability: 0.35,
        reward: SpecialRewardKind::Resources {
            fuel: 70.0,
            biomass: 50.0,
            mineral: 90.0,
            pop: 0.0,
        },
    },
    LootTableEntry {
        probability: 0.25,
        reward: SpecialRewardKind::ComboResourcesAndResearch {
            fuel: 50.0,
            biomass: 0.0,
            mineral: 60.0,
            research: 55.0,
        },
    },
];

const LOOT_SOLAR_ANOMALY: &[LootTableEntry] = &[
    LootTableEntry {
        probability: 0.45,
        reward: SpecialRewardKind::CompleteTech {
            preferred: Some(TechId::PhaseFolding),
        },
    },
    LootTableEntry {
        probability: 0.35,
        reward: SpecialRewardKind::ComboResourcesAndResearch {
            fuel: 100.0,
            biomass: 0.0,
            mineral: 25.0,
            research: 60.0,
        },
    },
    LootTableEntry {
        probability: 0.20,
        reward: SpecialRewardKind::GrantModule {
            blueprint: BlueprintId::SingularityGenerator,
        },
    },
];

const LOOT_DERELICT_SHIPYARD: &[LootTableEntry] = &[
    LootTableEntry {
        probability: 0.45,
        reward: SpecialRewardKind::GrantModule {
            blueprint: BlueprintId::RailArtillery,
        },
    },
    LootTableEntry {
        probability: 0.35,
        reward: SpecialRewardKind::Resources {
            fuel: 80.0,
            biomass: 20.0,
            mineral: 110.0,
            pop: 0.0,
        },
    },
    LootTableEntry {
        probability: 0.20,
        reward: SpecialRewardKind::CompleteTech {
            preferred: Some(TechId::CompositeHull),
        },
    },
];

const LOOT_BIO_SANCTUARY: &[LootTableEntry] = &[
    LootTableEntry {
        probability: 0.45,
        reward: SpecialRewardKind::Resources {
            fuel: 20.0,
            biomass: 95.0,
            mineral: 20.0,
            pop: 18.0,
        },
    },
    LootTableEntry {
        probability: 0.35,
        reward: SpecialRewardKind::CompleteTech {
            preferred: Some(TechId::ClosedLoopBio),
        },
    },
    LootTableEntry {
        probability: 0.20,
        reward: SpecialRewardKind::GrantModule {
            blueprint: BlueprintId::RepairBay,
        },
    },
];

const LOOT_GATE_CIPHER: &[LootTableEntry] = &[LootTableEntry {
    probability: 1.0,
    reward: SpecialRewardKind::CompleteTech {
        preferred: Some(TechId::WarpGateActivation),
    },
}];

pub const SPECIAL_PROJECTS: [SpecialProjectSpec; SPECIAL_PROJECT_KIND_COUNT] = [
    SpecialProjectSpec {
        id: SpecialProjectKind::AncientDataVault,
        queue: SpecialProjectQueue::Research,
        work_required: 46.0,
        loot: LOOT_ANCIENT_DATA_VAULT,
    },
    SpecialProjectSpec {
        id: SpecialProjectKind::PrecursorRelic,
        queue: SpecialProjectQueue::Manufacture,
        work_required: 42.0,
        loot: LOOT_PRECURSOR_RELIC,
    },
    SpecialProjectSpec {
        id: SpecialProjectKind::SolarAnomaly,
        queue: SpecialProjectQueue::Research,
        work_required: 52.0,
        loot: LOOT_SOLAR_ANOMALY,
    },
    SpecialProjectSpec {
        id: SpecialProjectKind::DerelictShipyard,
        queue: SpecialProjectQueue::Manufacture,
        work_required: 48.0,
        loot: LOOT_DERELICT_SHIPYARD,
    },
    SpecialProjectSpec {
        id: SpecialProjectKind::BioSanctuary,
        queue: SpecialProjectQueue::Research,
        work_required: 38.0,
        loot: LOOT_BIO_SANCTUARY,
    },
    SpecialProjectSpec {
        id: SpecialProjectKind::GateCipher,
        queue: SpecialProjectQueue::Research,
        work_required: 68.0,
        loot: LOOT_GATE_CIPHER,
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
    pub base_factory_work_rate: f64,
    pub base_pop_growth_rate: f64,
    pub crew_activate_rate: f64,
    pub crew_transfer_rate: f64,
    pub star_harvest_ramp_margin: f64,
    pub planet_extract_range_factor: f64,
    pub planet_extract_range_bonus: f64,
    pub planet_harvest_ramp_ratio: f64,
    pub harvest_eff_min: f64,
    pub harvest_eff_max: f64,
    pub unequip_time_ratio: f64,
    pub dismantle_refund_ratio: f64,
    pub dismantle_work_ratio: f64,
    pub blueprints: &'static [BlueprintSpec],
    pub techs: &'static [TechSpec],
    pub special_projects: &'static [SpecialProjectSpec],
}
