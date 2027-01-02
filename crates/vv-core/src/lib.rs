pub mod ai;
pub mod catalog;
pub mod combat;
pub mod engine;
mod history;
pub mod math;
pub mod npc;
pub mod physics;
pub mod protocol;
mod recording;
pub mod ship;
pub mod world;

pub use catalog::{
    AbilityStats, BlueprintId, FacilityKind, LootTableEntry, ResourceKind, ResourcePool,
    SpecialProjectKind, SpecialProjectQueue, SpecialProjectSpec, SpecialRewardKind, StaticCatalog,
    TechId,
};
pub use combat::{MiniBlackhole, SalvageItem, SalvageItemKind};
pub use engine::GameWorld;
pub use math::Vec2;
pub use npc::{NonCivBehavior, NonCivEntity, NonCivId, NonCivKind};
pub use physics::{default_planet_orbit, default_star_orbit, RoutePreview, SIM_DT};
pub use protocol::{
    CivTraceView, Command, FactoryJobView, FogStampView, GameEvent, MatchConfig, MatchState,
    MiniBlackholeView, NonCivEntityView, PlayerView, SalvageItemView, SpecialProjectView,
    TracePointView, TraceSegmentView, ViewHistory, WormholeView,
};
pub use recording::{Playback, RecordedMatch, RecordingError};
pub use ship::{
    AiPersonality, CombatTarget, DeathReason, FacilityMode, FacilitySlot, FactoryJob, ModuleItem,
    NavMode, OrbitFollowLock, RouteStop, ShipId,
};
pub use world::{
    DeathWalls, DustCloud, DustLobe, GalaxyConfig, GateStatus, PlanetKind, ProjectHost,
    SpecialProject, StarStyle, Wormhole,
};
