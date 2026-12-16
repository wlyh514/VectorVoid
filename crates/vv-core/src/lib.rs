pub mod ai;
pub mod catalog;
pub mod combat;
pub mod engine;
mod history;
pub mod math;
pub mod physics;
pub mod protocol;
mod recording;
pub mod ship;
pub mod world;

pub use catalog::{BlueprintId, FacilityKind, ResourceKind, ResourcePool, StaticCatalog, TechId};
pub use engine::GameWorld;
pub use math::Vec2;
pub use physics::{default_planet_orbit, default_star_orbit, RoutePreview, SIM_DT};
pub use protocol::{
    CivTraceView, Command, FogStampView, GameEvent, MatchConfig, MatchState, PlayerView,
    TracePointView, TraceSegmentView, ViewHistory,
};
pub use recording::{Playback, RecordedMatch, RecordingError};
pub use ship::{
    AiPersonality, DeathReason, FacilitySlot, ModuleItem, NavMode, OrbitFollowLock, RouteStop,
    ShipId,
};
pub use world::{DeathWalls, GalaxyConfig, GateStatus, PlanetKind, StarStyle};
