pub mod ai;
pub mod catalog;
pub mod combat;
pub mod engine;
pub mod math;
pub mod physics;
pub mod protocol;
pub mod ship;
pub mod world;

pub use catalog::{BlueprintId, FacilityKind, ResourceKind, ResourcePool, StaticCatalog, TechId};
pub use engine::GameWorld;
pub use math::Vec2;
pub use physics::{default_planet_orbit, default_star_orbit, RoutePreview, SIM_DT};
pub use protocol::{Command, GameEvent, MatchConfig, MatchState, PlayerView};
pub use ship::{
    AiPersonality, DeathReason, FacilitySlot, ModuleItem, NavMode, OrbitFollowLock, RouteStop,
    ShipId,
};
pub use world::{DeathWalls, GalaxyConfig, GateStatus, PlanetKind, StarStyle};
