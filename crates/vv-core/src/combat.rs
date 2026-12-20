use crate::catalog::ResourcePool;
use crate::math::Vec2;
use crate::ship::{ModuleItem, ShipId};
use serde::{Deserialize, Serialize};

pub const MINE_ARM_TIME: f64 = 1.8;
pub const MINE_TRIGGER_RADIUS: f64 = 78.0;
pub const MINE_BLAST_RADIUS: f64 = 118.0;
pub const MINE_DAMAGE: f64 = 68.0;
pub const MINE_LIFETIME: f64 = 140.0;
pub const MINE_EJECT_SPEED: f64 = 74.0;

pub const DEBRIS_LOOT_RADIUS: f64 = 145.0;
pub const DEBRIS_RESOURCE_SIPHON_RATE: f64 = 16.0; // units/s per resource
pub const DEBRIS_MODULE_SALVAGE_TIME: f64 = 3.2;

pub const MINI_BLACKHOLE_RADIUS: f64 = 28.0;
/// 1.3× average star gravitational parameter (~1_260_000).
pub const MINI_BLACKHOLE_MU: f64 = 1_638_000.0;
/// Mini blackholes live for 4 game years (4.0 simulation seconds).
pub const MINI_BLACKHOLE_LIFETIME: f64 = 4.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct MiniBlackhole {
    pub id: u32,
    pub owner: ShipId,
    pub pos: Vec2,
    pub radius: f64,
    pub mu: f64,
    pub remaining: f64,
    pub max_lifetime: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Mine {
    pub id: u32,
    pub owner: ShipId,
    pub pos: Vec2,
    pub vel: Vec2,
    pub arm_timer: f64,
    pub lifetime: f64,
}

impl Mine {
    #[inline]
    pub fn is_armed(&self) -> bool {
        self.arm_timer <= 0.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectileKind {
    Artillery,
    DroneBeam,
    MineBlast,
    TeleportBlink,
}

/// Visual + short-lived combat tracer / explosion effect synced to clients within sensor range.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct CombatTracer {
    pub id: u32,
    pub kind: ProjectileKind,
    pub attacker: ShipId,
    pub from: Vec2,
    pub to: Vec2,
    pub hit: bool,
    pub ttl: f64,
    pub max_ttl: f64,
}

/// Floating powerless debris left behind when a ship is destroyed (hp <= 0).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebrisField {
    pub id: u32,
    pub original_ship_name: String,
    pub color: String,
    pub pos: Vec2,
    pub vel: Vec2,
    pub resources: ResourcePool,
    pub modules: Vec<ModuleItem>,
    pub salvage_progress: f64,
}

impl DebrisField {
    pub fn is_empty(&self) -> bool {
        self.resources.fuel < 0.25
            && self.resources.biomass < 0.25
            && self.resources.mineral < 0.25
            && self.modules.is_empty()
    }
}
