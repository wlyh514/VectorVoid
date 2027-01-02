use crate::catalog::SpecialProjectKind;
use crate::math::{cos, sin, Rng, Vec2, TAU};
use crate::ship::{DUST_LV1_VISION_MULT, DUST_LV2_VISION_MULT};
use serde::{Deserialize, Serialize};

pub const MAP_HALF_SIZE: f64 = 5600.0;
pub const MIN_MAP_HALF_SIZE: f64 = 3200.0;
pub const MAX_MAP_HALF_SIZE: f64 = 24000.0;
pub const MIN_STAR_DENSITY: f64 = 0.25;
pub const MAX_STAR_DENSITY: f64 = 2.5;
pub const MIN_PLANET_RARITY: f64 = 0.4;
pub const MAX_PLANET_RARITY: f64 = 3.0;
pub const MIN_AI_COUNT: usize = 1;
pub const MAX_AI_COUNT: usize = 40;
pub const MAX_PULSAR_COUNT: usize = 16;
pub const MIN_GATE_COUNT: usize = 1;
pub const MAX_GATE_COUNT: usize = 12;
pub const MAX_WALL_CLOSE_SPEED: f64 = 50.0;
pub const DEFAULT_YEARS_PER_SECOND: f64 = 0.5;
pub const MIN_YEARS_PER_SECOND: f64 = 0.1;
pub const MAX_YEARS_PER_SECOND: f64 = 12.0;

pub const WALL_MIN_HALF: f64 = 1100.0;
pub const WALL_GRACE_TIME: f64 = 20.0;
pub const WALL_CLOSE_SPEED: f64 = 8.5;
pub const WALL_DPS: f64 = 16.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct GalaxyConfig {
    pub map_half_size: f64,
    pub star_density: f64,
    pub planet_rarity: f64,
    pub pulsar_count: usize,
    pub gate_count: usize,
    pub wall_close_speed: f64,
}

impl Default for GalaxyConfig {
    fn default() -> Self {
        Self {
            map_half_size: MAP_HALF_SIZE,
            star_density: 1.0,
            planet_rarity: 1.0,
            pulsar_count: 3,
            gate_count: 1,
            wall_close_speed: WALL_CLOSE_SPEED,
        }
    }
}

pub const GATE_DOCK_RADIUS: f64 = 135.0;
pub const GATE_EXTRACT_RADIUS: f64 = 62.0;
pub const GATE_ACTIVATE_TIME: f64 = 20.0;

pub const WORMHOLE_RADIUS: f64 = 56.0;
pub const WORMHOLE_VISION_DISTANCE_FACTOR: f64 = 0.8;
/// Small overhead for steering into/out of a wormhole so autopilot and map generation
/// only treat a wormhole as a shortcut when it gives a real travel-distance reduction.
pub const WORMHOLE_DETOUR_OVERHEAD: f64 = 240.0;

pub const PULSAR_EXPOSURE_RADIUS: f64 = 1280.0;
pub const PULSAR_RESEARCH_FLUX: f64 = 180_000.0;
pub const PULSAR_BONUS_CAP: f64 = 3.0; // Up to +3.0x (4.0x total research rate)

pub const PLANET_EXTRACT_RANGE_FACTOR: f64 = 2.6; // Orbit within radius*2.6 + 95 km
pub const PLANET_EXTRACT_RANGE_BONUS: f64 = 95.0;
/// Tighter inner proximity threshold (smaller than the extraction halo) where harvest efficiency
/// ramps up over time; leaving it performs a hard reset back to HARVEST_EFF_MIN.
pub const STAR_HARVEST_RAMP_MARGIN: f64 = 190.0;
pub const PLANET_HARVEST_RAMP_RATIO: f64 = 0.72;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StarStyle {
    Ember,
    Gold,
    Blue,
    Pulsar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanetKind {
    Habitable,
    Rocky,
    Ringed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Star {
    pub id: u16,
    pub name: String,
    pub pos: Vec2,
    pub radius: f64,
    pub mu: f64,
    pub style: StarStyle,
    pub is_pulsar: bool,
    pub exposure_radius: f64,
    pub seed: u32,
    pub planet_start: u16,
    pub planet_count: u8,
}

impl Star {
    #[inline]
    pub fn harvest_ramp_distance(&self) -> f64 {
        self.radius + STAR_HARVEST_RAMP_MARGIN
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Planet {
    pub id: u16,
    pub star_id: u16,
    pub name: String,
    pub kind: PlanetKind,
    pub radius: f64,
    pub mu: f64,
    pub orbit_range: f64,
    pub orbit_phase: f64,
    pub orbit_speed: f64,
    pub orbit_rate: f64,
    pub seed: u32,
}

impl Planet {
    #[inline]
    pub fn position_at(&self, star_pos: Vec2, time: f64) -> Vec2 {
        let dir = Vec2::from_angle(self.orbit_phase + self.orbit_rate * time);
        Vec2::new(
            star_pos.x + self.orbit_range * dir.x,
            star_pos.y + self.orbit_range * dir.y,
        )
    }

    #[inline]
    pub fn velocity_at(&self, time: f64) -> Vec2 {
        let dir = Vec2::from_angle(self.orbit_phase + self.orbit_rate * time);
        Vec2::new(-self.orbit_speed * dir.y, self.orbit_speed * dir.x)
    }

    #[inline]
    pub fn extract_distance(&self) -> f64 {
        self.radius * PLANET_EXTRACT_RANGE_FACTOR + PLANET_EXTRACT_RANGE_BONUS
    }

    #[inline]
    pub fn harvest_ramp_distance(&self) -> f64 {
        self.extract_distance() * PLANET_HARVEST_RAMP_RATIO
    }
}

/// Host entity to which an ancient anomaly / special project is attached.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProjectHost {
    Star { star_id: u16 },
    Planet { planet_id: u16 },
}

/// An anomaly or ancient artifact attached to a star or planet.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpecialProject {
    pub id: u32,
    pub kind: SpecialProjectKind,
    pub host: ProjectHost,
    pub completed: bool,
    /// Per-civilization accumulated progress (indexed densely by ShipId).
    pub progress_by_ship: Vec<f64>,
}

/// Circular lobe making up an irregular cosmic dust cloud.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DustLobe {
    pub x: f64,
    pub y: f64,
    pub radius: f64,
}

/// Irregular interstellar cosmic dust cloud that attenuates directional vision
/// (0.1× Lv1 vision distance and 0.4× Lv2 vision distance along sightlines through dust).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DustCloud {
    pub id: u16,
    pub center: Vec2,
    pub bound_radius: f64,
    pub lobes: Vec<DustLobe>,
    pub seed: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum GateStatus {
    Dormant,
    Activating { by_ship: u16, progress: f64 },
    Active { closes_at_tick: u64 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WarpGate {
    pub id: u8,
    pub name: String,
    pub pos: Vec2,
    pub status: GateStatus,
}

/// Paired spatial rift allowing velocity-preserving travel once Wormhole Stabilization is researched.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Wormhole {
    pub id: u16,
    pub partner_id: u16,
    pub name: String,
    pub pos: Vec2,
    pub radius: f64,
}

/// 4 linear walls closing inward toward (0, 0).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct DeathWalls {
    pub min_x: f64,
    pub max_x: f64,
    pub min_y: f64,
    pub max_y: f64,
    pub shrink_speed: f64,
    pub active: bool,
}

impl Default for DeathWalls {
    fn default() -> Self {
        Self {
            min_x: -MAP_HALF_SIZE,
            max_x: MAP_HALF_SIZE,
            min_y: -MAP_HALF_SIZE,
            max_y: MAP_HALF_SIZE,
            shrink_speed: WALL_CLOSE_SPEED,
            active: false,
        }
    }
}

impl DeathWalls {
    pub fn new(map_half_size: f64, shrink_speed: f64) -> Self {
        Self {
            min_x: -map_half_size,
            max_x: map_half_size,
            min_y: -map_half_size,
            max_y: map_half_size,
            shrink_speed: shrink_speed.max(0.0),
            active: false,
        }
    }

    pub fn step(&mut self, match_time: f64, dt: f64, min_half: f64) {
        if self.shrink_speed <= 0.0 || match_time < WALL_GRACE_TIME {
            self.active = false;
            return;
        }
        self.active = true;
        let delta = self.shrink_speed * dt;
        self.min_x = (self.min_x + delta).min(-min_half);
        self.max_x = (self.max_x - delta).max(min_half);
        self.min_y = (self.min_y + delta).min(-min_half);
        self.max_y = (self.max_y - delta).max(min_half);
    }

    #[inline]
    pub fn is_outside(&self, pos: Vec2) -> bool {
        pos.x < self.min_x || pos.x > self.max_x || pos.y < self.min_y || pos.y > self.max_y
    }

    #[inline]
    pub fn distance_to_nearest(&self, pos: Vec2) -> f64 {
        let dx = (pos.x - self.min_x).min(self.max_x - pos.x);
        let dy = (pos.y - self.min_y).min(self.max_y - pos.y);
        dx.min(dy)
    }
}

/// Static uniform spatial hash grid over stars for O(local) gravity/planet queries on large galaxies.
#[derive(Clone, Default)]
pub struct StarSpatialGrid {
    origin: f64,
    cell_size: f64,
    dim: usize,
    /// Prefix sums of length `dim * dim + 1`.
    offsets: Vec<u32>,
    /// Flat star indices sorted by cell.
    indices: Vec<u16>,
}

impl StarSpatialGrid {
    pub fn build(stars: &[Star], map_half_size: f64) -> Self {
        if stars.is_empty() {
            return Self::default();
        }
        let cell_size = 2048.0;
        let extent = map_half_size + cell_size;
        let origin = -extent;
        let dim = (((extent * 2.0) / cell_size).ceil() as usize).clamp(1, 64);
        let cell_count = dim * dim;
        let mut counts = vec![0u32; cell_count];
        let cell_of = |pos: Vec2| -> usize {
            let cx = (((pos.x - origin) / cell_size).floor() as isize).clamp(0, dim as isize - 1)
                as usize;
            let cy = (((pos.y - origin) / cell_size).floor() as isize).clamp(0, dim as isize - 1)
                as usize;
            cy * dim + cx
        };
        for s in stars {
            counts[cell_of(s.pos)] += 1;
        }
        let mut offsets = vec![0u32; cell_count + 1];
        for c in 0..cell_count {
            offsets[c + 1] = offsets[c] + counts[c];
        }
        let mut cursor = offsets[..cell_count].to_vec();
        let mut indices = vec![0u16; stars.len()];
        for s in stars {
            let c = cell_of(s.pos);
            indices[cursor[c] as usize] = s.id;
            cursor[c] += 1;
        }
        Self {
            origin,
            cell_size,
            dim,
            offsets,
            indices,
        }
    }

    #[inline]
    pub fn for_each_in_range(
        &self,
        stars: &[Star],
        pos: Vec2,
        range: f64,
        mut visit: impl FnMut(&Star),
    ) {
        if self.dim == 0 || stars.is_empty() {
            for s in stars {
                visit(s);
            }
            return;
        }
        let inv = 1.0 / self.cell_size;
        let max_c = self.dim as isize - 1;
        let min_x = (((pos.x - range - self.origin) * inv).floor() as isize).clamp(0, max_c) as usize;
        let max_x = (((pos.x + range - self.origin) * inv).floor() as isize).clamp(0, max_c) as usize;
        let min_y = (((pos.y - range - self.origin) * inv).floor() as isize).clamp(0, max_c) as usize;
        let max_y = (((pos.y + range - self.origin) * inv).floor() as isize).clamp(0, max_c) as usize;
        for cy in min_y..=max_y {
            let row = cy * self.dim;
            for cx in min_x..=max_x {
                let c = row + cx;
                let start = self.offsets[c] as usize;
                let end = self.offsets[c + 1] as usize;
                for &sid in &self.indices[start..end] {
                    visit(&stars[sid as usize]);
                }
            }
        }
    }
}

#[derive(Clone)]
pub struct Galaxy {
    pub seed: u64,
    pub map_half_size: f64,
    pub wall_min_half: f64,
    pub stars: Vec<Star>,
    pub planets: Vec<Planet>,
    pub gates: Vec<WarpGate>,
    pub wormholes: Vec<Wormhole>,
    pub dust_clouds: Vec<DustCloud>,
    pub special_projects: Vec<SpecialProject>,
    pub walls: DeathWalls,
    pub spawn_star_ids: Vec<u16>,
    pub star_grid: StarSpatialGrid,
}

const STAR_NAMES: &[&str] = &[
    "Ilex", "Antares", "Serein", "Lumen", "Oriel", "Aster", "Kestrel", "Lyra", "Calyx", "Tern",
    "Vesper", "Helios", "Cinder", "Nadir", "Solis", "Draco", "Tethys", "Orpheus", "Halcyon",
    "Aurelia", "Myra", "Vega", "Cygnus", "Corvus", "Boreal", "Zephyr", "Arctis", "Sable",
    "Altair", "Rigel", "Deneb", "Mira", "Talon", "Cetus", "Vela", "Pavo", "Lynx", "Aries",
    "Fornax", "Pyxis",
];

const PULSAR_NAMES: &[&str] = &[
    "Vela-X Pulsar",
    "Chronos Beacon",
    "Aether Pulsar",
    "Kerr-9 Pulsar",
    "Cygnus-B Pulsar",
    "Lorentz Beacon",
    "Nyctos Pulsar",
    "Siren-4 Pulsar",
    "Quasar-V Beacon",
    "Tachyon Pulsar",
    "Hyperion Beacon",
    "Cygnet-7 Pulsar",
    "Erebus Beacon",
    "Nyx-3 Pulsar",
    "Solstice Beacon",
    "Vortex-11 Pulsar",
];

const PLANET_NAMES: &[&str] = &[
    "Pallas", "Mirra", "Eos", "Dione", "Leto", "Ione", "Hesper", "Vela", "Opal", "Enyo", "Rhea",
    "Thalassa", "Ceres", "Kora", "Nysa", "Leda",
];

const GATE_NAMES: &[&str] = &[
    "Gate Alpha",
    "Gate Beta",
    "Gate Gamma",
    "Gate Delta",
    "Gate Epsilon",
    "Gate Zeta",
    "Gate Eta",
    "Gate Theta",
    "Gate Iota",
    "Gate Kappa",
    "Gate Lambda",
    "Gate Omega",
];

#[derive(Clone, Copy)]
enum SystemArchetype {
    Starter,
    Balanced,
    MiningCluster,
    BioOasis,
    RingedBelt,
    SparseFuelDepot,
}

/// Non-uniform galactic generation template (generation phase only, not a runtime entity).
#[derive(Clone, Copy)]
enum GalacticStructure {
    Spiral { arms: usize, twist: f64, base_angle: f64 },
    Archipelago { count: usize, base_angle: f64 },
    RingAndSpokes { spokes: usize, base_angle: f64 },
    TwinRift { axis_angle: f64 },
}

impl GalacticStructure {
    fn choose(rng: &mut Rng) -> Self {
        let base_angle = rng.range_f64(0.0, TAU);
        match rng.range_usize(5) {
            0 => Self::Spiral {
                arms: 2,
                twist: rng.range_f64(2.1, 3.4),
                base_angle,
            },
            1 => Self::Spiral {
                arms: 3,
                twist: rng.range_f64(1.7, 2.8),
                base_angle,
            },
            2 => Self::Archipelago {
                count: 4 + rng.range_usize(3),
                base_angle,
            },
            3 => Self::RingAndSpokes {
                spokes: 3 + rng.range_usize(3),
                base_angle,
            },
            _ => Self::TwinRift {
                axis_angle: base_angle,
            },
        }
    }

    /// Sample a non-uniform candidate star position adhering to the underlying structure.
    fn sample_star_pos(&self, map_half_size: f64, margin: f64, rng: &mut Rng) -> Vec2 {
        let usable = (map_half_size - margin).max(1200.0);
        // ~20% lone frontier/stepping-stone stars across voids for strategic risk/reward.
        if rng.chance(0.20) {
            return Vec2::new(
                rng.range_f64(-usable, usable),
                rng.range_f64(-usable, usable),
            );
        }
        let raw = match *self {
            Self::Spiral {
                arms,
                twist,
                base_angle,
            } => {
                let arm = rng.range_usize(arms) as f64;
                let frac = rng.next_f64().powf(0.75);
                let r = (0.18 + frac * 0.80) * usable;
                let spread = 0.24 * (1.0 - frac * 0.35);
                let angle =
                    base_angle + arm * (TAU / arms as f64) + frac * twist + rng.range_f64(-spread, spread);
                Vec2::from_angle(angle) * r
            }
            Self::Archipelago { count, base_angle } => {
                let c_idx = rng.range_usize(count) as f64;
                let c_angle = base_angle + c_idx * (TAU / count as f64);
                let c_dist = usable * (0.48 + ((c_idx as usize % 2) as f64) * 0.24);
                let center = Vec2::from_angle(c_angle) * c_dist;
                if rng.chance(0.22) {
                    // Bridge star between adjacent clusters
                    let next_angle = base_angle + (c_idx + 1.0) * (TAU / count as f64);
                    let next_center = Vec2::from_angle(next_angle) * (usable * 0.56);
                    let lerp = rng.range_f64(0.25, 0.75);
                    let jitter = Vec2::from_angle(rng.range_f64(0.0, TAU))
                        * rng.range_f64(0.0, usable * 0.12);
                    center * (1.0 - lerp) + next_center * lerp + jitter
                } else {
                    let local_r = rng.next_f64().sqrt() * usable * 0.28;
                    center + Vec2::from_angle(rng.range_f64(0.0, TAU)) * local_r
                }
            }
            Self::RingAndSpokes { spokes, base_angle } => {
                if rng.chance(0.52) {
                    // Dense outer rim
                    let angle = rng.range_f64(0.0, TAU);
                    let r = usable * rng.range_f64(0.66, 0.94);
                    Vec2::from_angle(angle) * r
                } else {
                    // Spoke corridor leading inward toward the central gates
                    let spoke = rng.range_usize(spokes) as f64;
                    let angle = base_angle + spoke * (TAU / spokes as f64);
                    let r = usable * rng.range_f64(0.22, 0.85);
                    let dir = Vec2::from_angle(angle);
                    let perp = Vec2::new(-dir.y, dir.x);
                    dir * r + perp * rng.range_f64(-usable * 0.08, usable * 0.08)
                }
            }
            Self::TwinRift { axis_angle } => {
                let axis = Vec2::from_angle(axis_angle);
                let perp = Vec2::new(-axis.y, axis.x);
                let side = if rng.chance(0.5) { 1.0 } else { -1.0 };
                if rng.chance(0.14) {
                    // Rare stepping-stone star inside the central rift
                    let along = rng.range_f64(-usable * 0.65, usable * 0.65);
                    let across = rng.range_f64(-usable * 0.16, usable * 0.16);
                    perp * along + axis * across
                } else {
                    let lobe_center = axis * (side * usable * 0.56);
                    let across = rng.range_f64(-usable * 0.28, usable * 0.28);
                    let along = rng.range_f64(-usable * 0.72, usable * 0.72);
                    lobe_center + axis * across + perp * along
                }
            }
        };
        Vec2::new(raw.x.clamp(-usable, usable), raw.y.clamp(-usable, usable))
    }

    /// Sample a preferred void/inter-arm point for placing cosmic dust clouds.
    fn sample_dust_anchor(&self, map_half_size: f64, rng: &mut Rng) -> Vec2 {
        let usable = (map_half_size * 0.82).max(1200.0);
        let raw = match *self {
            Self::Spiral {
                arms,
                twist,
                base_angle,
            } => {
                // Half-phase offset places dust cleanly inside the dark inter-arm lanes!
                let arm = rng.range_usize(arms) as f64 + 0.5;
                let frac = rng.range_f64(0.18, 0.92);
                let r = frac * usable;
                let angle =
                    base_angle + arm * (TAU / arms as f64) + frac * twist + rng.range_f64(-0.25, 0.25);
                Vec2::from_angle(angle) * r
            }
            Self::TwinRift { axis_angle } => {
                let axis = Vec2::from_angle(axis_angle);
                let perp = Vec2::new(-axis.y, axis.x);
                if rng.chance(0.55) {
                    // Heavy dust belt running down the central rift!
                    perp * rng.range_f64(-usable * 0.85, usable * 0.85)
                        + axis * rng.range_f64(-usable * 0.22, usable * 0.22)
                } else {
                    Vec2::new(rng.range_f64(-usable, usable), rng.range_f64(-usable, usable))
                }
            }
            Self::RingAndSpokes { spokes, base_angle } => {
                let gap = rng.range_usize(spokes) as f64 + 0.5;
                let angle = base_angle + gap * (TAU / spokes as f64) + rng.range_f64(-0.22, 0.22);
                let r = usable * rng.range_f64(0.28, 0.72);
                Vec2::from_angle(angle) * r
            }
            Self::Archipelago { .. } => {
                Vec2::new(rng.range_f64(-usable, usable), rng.range_f64(-usable, usable))
            }
        };
        Vec2::new(raw.x.clamp(-usable, usable), raw.y.clamp(-usable, usable))
    }
}

fn push_star_system(
    stars: &mut Vec<Star>,
    planets: &mut Vec<Planet>,
    name_idx: &mut usize,
    pos: Vec2,
    is_pulsar: bool,
    archetype: SystemArchetype,
    pulsar_name_idx: usize,
    planet_rarity: f64,
    rng: &mut Rng,
) -> u16 {
    let star_id = stars.len() as u16;
    let name = if is_pulsar {
        PULSAR_NAMES[pulsar_name_idx % PULSAR_NAMES.len()].to_string()
    } else {
        let cycle = *name_idx / STAR_NAMES.len();
        let base = STAR_NAMES[*name_idx % STAR_NAMES.len()];
        *name_idx += 1;
        if cycle == 0 {
            base.to_string()
        } else {
            format!("{base}-{}", cycle + 1)
        }
    };
    let style = if is_pulsar {
        StarStyle::Pulsar
    } else {
        match archetype {
            SystemArchetype::SparseFuelDepot => StarStyle::Ember,
            SystemArchetype::BioOasis => StarStyle::Gold,
            SystemArchetype::MiningCluster => StarStyle::Blue,
            _ => match rng.range_usize(3) {
                0 => StarStyle::Ember,
                1 => StarStyle::Gold,
                _ => StarStyle::Blue,
            },
        }
    };
    let radius = if is_pulsar {
        64.0 + rng.range_f64(0.0, 14.0)
    } else {
        72.0 + rng.range_f64(0.0, 22.0)
    };
    let mu = if is_pulsar {
        1_350_000.0 + rng.range_f64(0.0, 250_000.0)
    } else {
        1_050_000.0 + rng.range_f64(0.0, 420_000.0)
    };
    let star_seed = rng.next_u32();
    let planet_start = planets.len() as u16;
    let rarity = planet_rarity.clamp(MIN_PLANET_RARITY, MAX_PLANET_RARITY);
    let planet_count = if matches!(archetype, SystemArchetype::Starter) {
        if rarity <= 0.65 {
            4
        } else if rarity <= 1.35 {
            3
        } else {
            2
        }
    } else {
        let archetype_mean = match archetype {
            SystemArchetype::SparseFuelDepot => 0.8,
            SystemArchetype::MiningCluster | SystemArchetype::BioOasis => 3.2,
            SystemArchetype::RingedBelt => 2.7,
            _ => if is_pulsar { 2.3 } else { 2.6 },
        };
        let abundance = 1.0 / rarity;
        let raw = (archetype_mean * abundance + rng.range_f64(-0.85, 0.85)).clamp(0.0, 6.0);
        let whole = raw.floor() as usize;
        let frac = raw - (whole as f64);
        (whole + usize::from(rng.chance(frac))).min(6)
    };
    let direction = if rng.chance(0.5) { 1.0 } else { -1.0 };
    let p_name_base = rng.range_usize(PLANET_NAMES.len());

    for p in 0..planet_count {
        let kind = match archetype {
            SystemArchetype::Starter => match p {
                0 => PlanetKind::Habitable,
                1 => PlanetKind::Rocky,
                2 => PlanetKind::Ringed,
                _ => match rng.range_usize(10) {
                    0..=3 => PlanetKind::Rocky,
                    4..=6 => PlanetKind::Habitable,
                    _ => PlanetKind::Ringed,
                },
            },
            SystemArchetype::MiningCluster => match rng.range_usize(10) {
                0..=6 => PlanetKind::Rocky,
                7..=8 => PlanetKind::Ringed,
                _ => PlanetKind::Habitable,
            },
            SystemArchetype::BioOasis => match rng.range_usize(10) {
                0..=5 => PlanetKind::Habitable,
                6..=7 => PlanetKind::Ringed,
                _ => PlanetKind::Rocky,
            },
            SystemArchetype::RingedBelt => match rng.range_usize(10) {
                0..=5 => PlanetKind::Ringed,
                6..=8 => PlanetKind::Rocky,
                _ => PlanetKind::Habitable,
            },
            SystemArchetype::SparseFuelDepot | SystemArchetype::Balanced => {
                match rng.range_usize(10) {
                    0..=3 => PlanetKind::Rocky,
                    4..=6 => PlanetKind::Habitable,
                    _ => PlanetKind::Ringed,
                }
            }
        };
        let size = match kind {
            PlanetKind::Ringed => 28.0 + rng.range_f64(0.0, 12.0),
            PlanetKind::Habitable => 16.0 + rng.range_f64(0.0, 10.0),
            PlanetKind::Rocky => 14.0 + rng.range_f64(0.0, 11.0),
        };
        let p_radius = size * 0.64;
        let orbit_range = 215.0 + (p as f64) * 155.0 + rng.range_f64(0.0, 45.0);
        let orbit_phase = rng.range_f64(0.0, TAU);
        let orbit_speed = direction * (mu / orbit_range).sqrt();
        let p_name = format!(
            "{} {}",
            name.split_whitespace().next().unwrap_or("Sys"),
            PLANET_NAMES[(p_name_base + p) % PLANET_NAMES.len()]
        );
        planets.push(Planet {
            id: planets.len() as u16,
            star_id,
            name: p_name,
            kind,
            radius: p_radius,
            mu: 6000.0 + size * size * 56.0,
            orbit_range,
            orbit_phase,
            orbit_speed,
            orbit_rate: orbit_speed / orbit_range,
            seed: rng.next_u32(),
        });
    }

    stars.push(Star {
        id: star_id,
        name,
        pos,
        radius,
        mu,
        style,
        is_pulsar,
        exposure_radius: if is_pulsar { PULSAR_EXPOSURE_RADIUS } else { 0.0 },
        seed: star_seed,
        planet_start,
        planet_count: planet_count as u8,
    });
    star_id
}

fn generate_dust_clouds(
    structure: GalacticStructure,
    map_half_size: f64,
    stars: &[Star],
    gates: &[WarpGate],
    rng: &mut Rng,
) -> Vec<DustCloud> {
    let area_scale = (map_half_size / MAP_HALF_SIZE).powi(2);
    let target_clouds = (6.5 * area_scale.sqrt()).round().clamp(4.0, 24.0) as usize;
    let mut clouds = Vec::with_capacity(target_clouds);

    let lobe_clear = |x: f64, y: f64, r: f64| -> bool {
        let p = Vec2::new(x, y);
        // Never overlap star cores or starter immediate orbits, nor warp gate dock rings.
        if stars.iter().any(|s| {
            let min_d = s.radius + r + 105.0;
            s.pos.dist_sq(p) < min_d * min_d
        }) {
            return false;
        }
        if gates.iter().any(|g| {
            let min_d = GATE_DOCK_RADIUS + r + 85.0;
            g.pos.dist_sq(p) < min_d * min_d
        }) {
            return false;
        }
        true
    };

    let max_attempts = target_clouds * 32;
    let mut attempts = 0;
    while clouds.len() < target_clouds && attempts < max_attempts {
        attempts += 1;
        let anchor = structure.sample_dust_anchor(map_half_size, rng);
        // Keep large clouds spread across distinct interstellar lanes.
        if clouds
            .iter()
            .any(|c: &DustCloud| c.center.dist_sq(anchor) < 1380.0 * 1380.0)
        {
            continue;
        }
        let base_r = rng.range_f64(320.0, 560.0);
        if !lobe_clear(anchor.x, anchor.y, base_r) {
            continue;
        }

        // Choose an asymmetric nebula morphology: sinuous filament, jagged crescent, or branching cluster.
        let morph = rng.range_usize(3);
        let spine_angle = rng.range_f64(0.0, TAU);
        let curve = match morph {
            0 => rng.range_f64(-0.35, 0.35), // Sweeping sinuous filament
            1 => {
                // Sharp crescent arc
                let s = if rng.range_usize(2) == 0 { 1.0 } else { -1.0 };
                s * rng.range_f64(0.42, 0.78)
            }
            _ => rng.range_f64(-0.65, 0.65), // Jagged multi-tendril cloud
        };
        let spine_steps = 5 + rng.range_usize(5); // 5..=9 spine lobes
        let branch_count = 1 + rng.range_usize(3); // 1..=3 side tendrils
        let mut lobes = Vec::with_capacity(spine_steps + branch_count * 2);
        lobes.push(DustLobe {
            x: anchor.x,
            y: anchor.y,
            radius: base_r,
        });

        let try_push = |lobes: &mut Vec<DustLobe>, pt: Vec2, r: f64| -> bool {
            let margin = (r * 0.4).max(160.0);
            if pt.x.abs() >= map_half_size - margin || pt.y.abs() >= map_half_size - margin {
                return false;
            }
            if !lobe_clear(pt.x, pt.y, r) {
                return false;
            }
            lobes.push(DustLobe {
                x: pt.x,
                y: pt.y,
                radius: r,
            });
            true
        };

        // Grow both directions along an irregular meandering spine with wide radius variation.
        for dir_idx in 0..2 {
            let mut cur = anchor;
            let mut cur_r = base_r;
            let mut ang = if dir_idx == 0 {
                spine_angle
            } else {
                spine_angle + std::f64::consts::PI + rng.range_f64(-0.55, 0.55)
            };
            let half_steps = if dir_idx == 0 {
                (spine_steps + 1) / 2
            } else {
                spine_steps / 2
            };
            let dir_sign = if dir_idx == 0 { 1.0 } else { -1.0 };

            for step in 0..half_steps {
                let jitter = if morph == 2 {
                    rng.range_f64(-0.95, 0.95)
                } else {
                    rng.range_f64(-0.58, 0.58)
                };
                ang += curve * dir_sign + jitter;
                let taper = (1.0 - step as f64 * 0.08).max(0.45);
                let r = (base_r * taper * rng.range_f64(0.42, 1.16)).clamp(160.0, 620.0);
                let step_len = (cur_r + r) * rng.range_f64(0.46, 0.78);
                let next = Vec2::new(cur.x + cos(ang) * step_len, cur.y + sin(ang) * step_len);
                if try_push(&mut lobes, next, r) {
                    cur = next;
                    cur_r = r;
                } else {
                    // Try deflecting around the nearby star/gate so tendrils wrap organically.
                    let alt_ang = ang + dir_sign * 0.85;
                    let alt_r = (r * 0.72).max(150.0);
                    let alt_len = (cur_r + alt_r) * 0.56;
                    let alt = Vec2::new(
                        cur.x + cos(alt_ang) * alt_len,
                        cur.y + sin(alt_ang) * alt_len,
                    );
                    if try_push(&mut lobes, alt, alt_r) {
                        cur = alt;
                        cur_r = alt_r;
                        ang = alt_ang;
                    }
                }
            }
        }

        // Spawn irregular offshoot tendrils branching off interior spine lobes.
        let spine_len = lobes.len();
        for _ in 0..branch_count {
            if spine_len == 0 {
                break;
            }
            let parent = lobes[rng.range_usize(spine_len)];
            let side = if rng.range_usize(2) == 0 { 1.0 } else { -1.0 };
            let mut b_ang = spine_angle + side * rng.range_f64(0.75, 1.65);
            let mut cur = Vec2::new(parent.x, parent.y);
            let mut cur_r = parent.radius;
            let b_steps = 1 + rng.range_usize(3); // 1..=3 wisp lobes per branch
            for _ in 0..b_steps {
                let r = (cur_r * rng.range_f64(0.48, 0.82)).clamp(135.0, 440.0);
                let step_len = (cur_r + r) * rng.range_f64(0.48, 0.74);
                let next = Vec2::new(cur.x + cos(b_ang) * step_len, cur.y + sin(b_ang) * step_len);
                if try_push(&mut lobes, next, r) {
                    cur = next;
                    cur_r = r;
                    b_ang += rng.range_f64(-0.75, 0.75);
                } else {
                    break;
                }
            }
        }

        if lobes.len() < 4 {
            continue;
        }
        let mut cx = 0.0;
        let mut cy = 0.0;
        for l in &lobes {
            cx += l.x;
            cy += l.y;
        }
        let center = Vec2::new(cx / lobes.len() as f64, cy / lobes.len() as f64);
        let mut bound_radius = 0.0f64;
        for l in &lobes {
            let d = center.dist(Vec2::new(l.x, l.y)) + l.radius;
            if d > bound_radius {
                bound_radius = d;
            }
        }
        clouds.push(DustCloud {
            id: clouds.len() as u16,
            center,
            bound_radius,
            lobes,
            seed: rng.next_u32(),
        });
    }
    clouds
}

fn pick_uniform_cipher_stars(
    stars: &[Star],
    candidate_stars: &mut Vec<u16>,
    picked_star_ids: &mut Vec<u16>,
    target_count: usize,
    map_half_size: f64,
    wall_min_half: f64,
    has_convergence: bool,
    rng: &mut Rng,
) {
    let remaining = target_count
        .saturating_sub(picked_star_ids.len())
        .min(candidate_stars.len());
    if remaining == 0 {
        return;
    }
    if remaining == candidate_stars.len() {
        picked_star_ids.extend(candidate_stars.drain(..));
        return;
    }

    let margin = (map_half_size * 0.12).clamp(550.0, 1400.0);
    let usable = (map_half_size - margin).max(1000.0);
    let r_min = if has_convergence {
        (wall_min_half * 0.9).min(usable * 0.25)
    } else {
        0.0
    };
    let r_min_sq = r_min * r_min;
    let r_max_sq = usable * usable;

    // Stratified angular sectors + equal-area radial bands (polar Latin hypercube)
    // so ciphers spread evenly across inner, mid, and outer regions without rim bias.
    let base_angle = rng.range_f64(0.0, TAU);
    let sector_step = TAU / remaining as f64;
    let angle_jitter = sector_step * 0.35;
    let mut angles = Vec::with_capacity(remaining);
    let mut radii = Vec::with_capacity(remaining);
    for i in 0..remaining {
        let angle = base_angle
            + (i as f64) * sector_step
            + rng.range_f64(-angle_jitter, angle_jitter);
        angles.push(angle);
        let u = (i as f64 + rng.next_f64()) / remaining as f64;
        let r = (r_min_sq + u * (r_max_sq - r_min_sq)).sqrt();
        radii.push(r);
    }

    // Pair sectors and radial strata via random permutations, keeping the lowest
    // inverse-distance repulsion energy. Permuting preserves the exact area-uniform
    // radial distribution while preventing adjacent sectors from sharing nearby radii.
    let mut best_targets = Vec::with_capacity(remaining);
    let mut trial_perm: Vec<usize> = (0..remaining).collect();
    let mut trial_targets = Vec::with_capacity(remaining);
    let perm_trials = if remaining <= 1 { 1 } else { 24 };
    let mut best_energy = f64::INFINITY;

    for _ in 0..perm_trials {
        for i in (1..remaining).rev() {
            let j = rng.range_usize(i + 1);
            trial_perm.swap(i, j);
        }
        trial_targets.clear();
        for i in 0..remaining {
            trial_targets.push(Vec2::from_angle(angles[i]) * radii[trial_perm[i]]);
        }
        let mut energy = 0.0f64;
        for i in 0..remaining {
            let pi = trial_targets[i];
            for &pid in picked_star_ids.iter() {
                energy += 1.0 / (pi.dist_sq(stars[pid as usize].pos) + 1.0);
            }
            for &pj in &trial_targets[(i + 1)..] {
                energy += 1.0 / (pi.dist_sq(pj) + 1.0);
            }
        }
        if energy < best_energy {
            best_energy = energy;
            best_targets.clear();
            best_targets.extend_from_slice(&trial_targets);
        }
    }

    // Match targets to distinct candidate stars via greedy closest-pair snapping so
    // targets near real stars claim them before void targets pull across sectors.
    while !best_targets.is_empty() && !candidate_stars.is_empty() {
        let mut best_t = 0usize;
        let mut best_c = 0usize;
        let mut best_d2 = f64::MAX;
        for (ti, &target) in best_targets.iter().enumerate() {
            for (ci, &sid) in candidate_stars.iter().enumerate() {
                let d2 = target.dist_sq(stars[sid as usize].pos);
                if d2 < best_d2 {
                    best_d2 = d2;
                    best_t = ti;
                    best_c = ci;
                }
            }
        }
        best_targets.swap_remove(best_t);
        picked_star_ids.push(candidate_stars.swap_remove(best_c));
    }
}

fn generate_special_projects(
    stars: &[Star],
    planets: &[Planet],
    spawn_star_ids: &[u16],
    convergence_star: Option<u16>,
    map_half_size: f64,
    wall_min_half: f64,
    civ_count: usize,
    rng: &mut Rng,
) -> Vec<SpecialProject> {
    let mut projects = Vec::new();
    let mut next_id = 1u32;

    // 1. Spawn exactly (civ_count / 2).max(1) Gate Cipher projects uniformly across the map.
    // Prefer non-starter systems first so no civ starts directly on top of a gate key.
    let gate_cipher_target = (civ_count / 2).max(1);
    let mut candidate_stars: Vec<u16> = stars
        .iter()
        .filter(|s| !spawn_star_ids.contains(&s.id))
        .map(|s| s.id)
        .collect();

    // Reserve the first cipher for the convergence system when walls close, then distribute
    // the rest uniformly by area across the galaxy.
    let mut picked_star_ids: Vec<u16> = Vec::with_capacity(gate_cipher_target);
    if !candidate_stars.is_empty() {
        let mut has_convergence = false;
        if let Some(conv_idx) =
            convergence_star.and_then(|id| candidate_stars.iter().position(|&sid| sid == id))
        {
            picked_star_ids.push(candidate_stars.swap_remove(conv_idx));
            has_convergence = true;
        }
        pick_uniform_cipher_stars(
            stars,
            &mut candidate_stars,
            &mut picked_star_ids,
            gate_cipher_target,
            map_half_size,
            wall_min_half,
            has_convergence,
            rng,
        );
    }

    let mut used_hosts: Vec<ProjectHost> = Vec::with_capacity(gate_cipher_target + 8);
    let mut gate_cipher_stars: Vec<u16> = Vec::with_capacity(gate_cipher_target);

    for sid in picked_star_ids {
        let star = &stars[sid as usize];
        let p_start = star.planet_start as usize;
        let p_end = p_start + star.planet_count as usize;
        let sys_planets = &planets[p_start..p_end];
        let host = if Some(sid) == convergence_star {
            ProjectHost::Planet { planet_id: star.planet_start }
        } else if !sys_planets.is_empty() && rng.chance(0.55) {
            let planet = &sys_planets[rng.range_usize(sys_planets.len())];
            ProjectHost::Planet {
                planet_id: planet.id,
            }
        } else {
            ProjectHost::Star { star_id: star.id }
        };
        used_hosts.push(host);
        gate_cipher_stars.push(star.id);
        projects.push(SpecialProject {
            id: next_id,
            kind: SpecialProjectKind::GateCipher,
            host,
            completed: false,
            progress_by_ship: vec![0.0; civ_count],
        });
        next_id += 1;
    }

    // Fallback on sparse galaxies with many civs: place remaining Gate Ciphers on unused planets
    // or stars (still avoiding duplicate hosts).
    if projects.len() < gate_cipher_target {
        let mut fallback_hosts: Vec<(ProjectHost, Vec2)> = Vec::new();
        for planet in planets {
            let host = ProjectHost::Planet {
                planet_id: planet.id,
            };
            if !used_hosts.contains(&host) {
                let s = &stars[planet.star_id as usize];
                fallback_hosts.push((host, s.pos));
            }
        }
        for star in stars {
            let host = ProjectHost::Star { star_id: star.id };
            if !used_hosts.contains(&host) {
                fallback_hosts.push((host, star.pos));
            }
        }
        while projects.len() < gate_cipher_target && !fallback_hosts.is_empty() {
            let pick = rng.range_usize(fallback_hosts.len());
            let (host, _) = fallback_hosts.swap_remove(pick);
            used_hosts.push(host);
            projects.push(SpecialProject {
                id: next_id,
                kind: SpecialProjectKind::GateCipher,
                host,
                completed: false,
                progress_by_ship: vec![0.0; civ_count],
            });
            next_id += 1;
        }
    }

    // 2. Attach regular anomalies / precursor artifacts to remaining non-starter stars and planets.
    let mut regular_count = 0usize;
    for star in stars {
        if spawn_star_ids.contains(&star.id) || gate_cipher_stars.contains(&star.id) {
            continue;
        }
        // ~34% of non-starter systems host an ancient anomaly or precursor artifact.
        if !rng.chance(0.34) {
            continue;
        }
        let p_start = star.planet_start as usize;
        let p_end = p_start + star.planet_count as usize;
        let sys_planets = &planets[p_start..p_end];

        let attach_to_planet = !sys_planets.is_empty() && rng.chance(0.62);
        let (host, kind) = if attach_to_planet {
            let planet = &sys_planets[rng.range_usize(sys_planets.len())];
            let kind = match planet.kind {
                PlanetKind::Habitable => match rng.range_usize(3) {
                    0 | 1 => SpecialProjectKind::BioSanctuary,
                    _ => SpecialProjectKind::AncientDataVault,
                },
                PlanetKind::Rocky => match rng.range_usize(3) {
                    0 => SpecialProjectKind::PrecursorRelic,
                    1 => SpecialProjectKind::DerelictShipyard,
                    _ => SpecialProjectKind::AncientDataVault,
                },
                PlanetKind::Ringed => match rng.range_usize(3) {
                    0 => SpecialProjectKind::DerelictShipyard,
                    1 => SpecialProjectKind::PrecursorRelic,
                    _ => SpecialProjectKind::AncientDataVault,
                },
            };
            (
                ProjectHost::Planet {
                    planet_id: planet.id,
                },
                kind,
            )
        } else {
            let kind = if star.is_pulsar {
                SpecialProjectKind::SolarAnomaly
            } else {
                match rng.range_usize(3) {
                    0 => SpecialProjectKind::SolarAnomaly,
                    1 => SpecialProjectKind::AncientDataVault,
                    _ => SpecialProjectKind::DerelictShipyard,
                }
            };
            (ProjectHost::Star { star_id: star.id }, kind)
        };

        if used_hosts.contains(&host) {
            continue;
        }
        used_hosts.push(host);
        projects.push(SpecialProject {
            id: next_id,
            kind,
            host,
            completed: false,
            progress_by_ship: vec![0.0; civ_count],
        });
        next_id += 1;
        regular_count += 1;
    }

    // Guarantee at least 2 regular special projects on sparse/small galaxies when non-starter stars exist.
    if regular_count < 2 {
        for star in stars {
            if spawn_star_ids.contains(&star.id) {
                continue;
            }
            let already = projects.iter().any(|p| match p.host {
                ProjectHost::Star { star_id } => star_id == star.id,
                ProjectHost::Planet { planet_id } => planets[planet_id as usize].star_id == star.id,
            });
            if already {
                continue;
            }
            let host = ProjectHost::Star { star_id: star.id };
            if used_hosts.contains(&host) {
                continue;
            }
            used_hosts.push(host);
            projects.push(SpecialProject {
                id: next_id,
                kind: if next_id % 2 == 1 {
                    SpecialProjectKind::AncientDataVault
                } else {
                    SpecialProjectKind::PrecursorRelic
                },
                host,
                completed: false,
                progress_by_ship: vec![0.0; civ_count],
            });
            next_id += 1;
            regular_count += 1;
            if regular_count >= 2 {
                break;
            }
        }
    }

    projects
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum WormholePairRole {
    /// Connects an inner/core mouth to an outer/mid-outer mouth (large center-distance contrast)
    /// while also preferring placements that shorten pairwise star travel.
    RadialBridge,
    /// Connects star-rich corridors so many pairwise star shortest distances are meaningfully reduced.
    StarShortcut,
}

const MAX_WORMHOLE_EVAL_STARS: usize = 48;

fn select_eval_star_positions(stars: &[Star]) -> Vec<Vec2> {
    if stars.len() <= MAX_WORMHOLE_EVAL_STARS {
        return stars.iter().map(|s| s.pos).collect();
    }
    let mut selected = Vec::with_capacity(MAX_WORMHOLE_EVAL_STARS);
    for k in 0..MAX_WORMHOLE_EVAL_STARS {
        let idx = (k * stars.len()) / MAX_WORMHOLE_EVAL_STARS;
        selected.push(stars[idx].pos);
    }
    selected
}

/// Computes exact all-pairs shortest distances among `star_pos` taking into account direct flight
/// and 1-hop / multi-hop traversal through all currently placed `wormholes`.
fn update_star_pair_distances(star_pos: &[Vec2], wormholes: &[Wormhole], dist: &mut [f64]) {
    let n = star_pos.len();
    for i in 0..n {
        dist[i * n + i] = 0.0;
        for j in (i + 1)..n {
            let d = star_pos[i].dist(star_pos[j]);
            dist[i * n + j] = d;
            dist[j * n + i] = d;
        }
    }
    let k = wormholes.len().min(8);
    if k == 0 || n < 2 {
        return;
    }

    // Shortest cost from standing at exit mouth `u` to standing at exit mouth `v`.
    let mut exit_cost = [[f64::INFINITY; 8]; 8];
    for u in 0..k {
        exit_cost[u][u] = 0.0;
        for e in 0..k {
            if e == u {
                continue;
            }
            let exit_v = wormholes[e].partner_id as usize;
            if exit_v < k {
                let c = wormholes[u].pos.dist(wormholes[e].pos) + WORMHOLE_DETOUR_OVERHEAD;
                if c < exit_cost[u][exit_v] {
                    exit_cost[u][exit_v] = c;
                }
            }
        }
    }
    for m in 0..k {
        for u in 0..k {
            let um = exit_cost[u][m];
            if !um.is_finite() {
                continue;
            }
            for v in 0..k {
                let cand = um + exit_cost[m][v];
                if cand < exit_cost[u][v] {
                    exit_cost[u][v] = cand;
                }
            }
        }
    }

    let mut star_wh = vec![0.0f64; n * k];
    for i in 0..n {
        for w in 0..k {
            star_wh[i * k + w] = star_pos[i].dist(wormholes[w].pos);
        }
    }

    let mut star_to_exit = vec![f64::INFINITY; n * k];
    for i in 0..n {
        for e in 0..k {
            let p = wormholes[e].partner_id as usize;
            if p >= k {
                continue;
            }
            let base = star_wh[i * k + e] + WORMHOLE_DETOUR_OVERHEAD;
            for v in 0..k {
                let c = base + exit_cost[p][v];
                if c < star_to_exit[i * k + v] {
                    star_to_exit[i * k + v] = c;
                }
            }
        }
    }

    for i in 0..n {
        for j in (i + 1)..n {
            let mut best = dist[i * n + j];
            for v in 0..k {
                let via = star_to_exit[i * k + v] + star_wh[j * k + v];
                if via < best {
                    best = via;
                }
            }
            dist[i * n + j] = best;
            dist[j * n + i] = best;
        }
    }
}

/// Evaluates how much adding a candidate wormhole pair `(a, b)` improves current pairwise star
/// shortest distances. Returns `(impacted_frac, mean_rel_saving)`:
/// - `impacted_frac`: fraction of star pairs shortened by at least 8%
/// - `mean_rel_saving`: mean relative distance reduction across all star pairs
fn evaluate_pair_star_impact(da: &[f64], db: &[f64], cur_dist: &[f64], n: usize) -> (f64, f64) {
    if n < 2 {
        return (0.0, 0.0);
    }
    let total_pairs = (n * (n - 1)) / 2;
    let mut impacted = 0usize;
    let mut total_rel_saving = 0.0f64;
    for i in 0..n {
        let dai = da[i] + WORMHOLE_DETOUR_OVERHEAD;
        let dbi = db[i] + WORMHOLE_DETOUR_OVERHEAD;
        let row = i * n;
        for j in (i + 1)..n {
            let cur = cur_dist[row + j];
            let via = (dai + db[j]).min(dbi + da[j]);
            if via < cur && cur > 1e-6 {
                let rel = (cur - via) / cur;
                if rel >= 0.08 {
                    impacted += 1;
                }
                total_rel_saving += rel;
            }
        }
    }
    let denom = total_pairs as f64;
    (impacted as f64 / denom, total_rel_saving / denom)
}

#[allow(clippy::too_many_arguments)]
fn collect_wormhole_candidates(
    map_half_size: f64,
    usable: f64,
    max_r: f64,
    stars: &[Star],
    gates: &[WarpGate],
    existing: &[Wormhole],
    min_other: f64,
    star_pad: f64,
    rng: &mut Rng,
) -> Vec<Vec2> {
    let max_r_sq = max_r * max_r;
    let min_other_sq = min_other * min_other;
    let gate_clear_sq = (GATE_DOCK_RADIUS + 320.0) * (GATE_DOCK_RADIUS + 320.0);
    let dedupe_sq = (usable * 0.075) * (usable * 0.075);

    let is_clear = |p: Vec2| -> bool {
        if p.x.abs() > usable || p.y.abs() > usable || p.len_sq() > max_r_sq {
            return false;
        }
        if stars.iter().any(|s| {
            let d = s.radius + star_pad;
            s.pos.dist_sq(p) < d * d
        }) {
            return false;
        }
        if gates.iter().any(|g| g.pos.dist_sq(p) < gate_clear_sq) {
            return false;
        }
        if existing.iter().any(|w| w.pos.dist_sq(p) < min_other_sq) {
            return false;
        }
        true
    };

    let mut cands: Vec<Vec2> = Vec::with_capacity(52);
    let try_push = |cands: &mut Vec<Vec2>, p: Vec2, dedupe: bool| -> bool {
        if !is_clear(p) {
            return false;
        }
        if dedupe && cands.iter().any(|q| q.dist_sq(p) < dedupe_sq) {
            return false;
        }
        cands.push(p);
        true
    };

    // 1. Inner / core radial candidates (guarantees strong radial-contrast options near map center).
    let mut inner_added = 0usize;
    for _ in 0..120 {
        if inner_added >= 14 {
            break;
        }
        let r = rng.range_f64(usable * 0.04, usable * 0.42);
        let ang = rng.range_f64(0.0, TAU);
        if try_push(&mut cands, Vec2::from_angle(ang) * r, true) {
            inner_added += 1;
        }
    }

    // 2. Star-neighborhood & cluster-midpoint candidates (maximizes pairwise star shortcut impact).
    if !stars.is_empty() {
        let near_extra = (map_half_size * 0.11).clamp(220.0, 750.0);
        let cluster_span_sq = (map_half_size * 0.58) * (map_half_size * 0.58);
        let mid_jitter = (map_half_size * 0.06).clamp(160.0, 480.0);
        let mut star_added = 0usize;
        for attempt in 0..160 {
            if star_added >= 20 {
                break;
            }
            let s1 = &stars[rng.range_usize(stars.len())];
            let cand = if attempt % 2 == 0 || stars.len() < 2 {
                let ang = rng.range_f64(0.0, TAU);
                let off = s1.radius + star_pad + rng.range_f64(25.0, near_extra);
                s1.pos + Vec2::from_angle(ang) * off
            } else {
                // Find a nearby neighbor star to sample inside a star cluster corridor.
                let start = rng.range_usize(stars.len());
                let mut partner_pos = None;
                for step in 0..stars.len() {
                    let s2 = &stars[(start + step) % stars.len()];
                    if s2.id != s1.id && s1.pos.dist_sq(s2.pos) <= cluster_span_sq {
                        partner_pos = Some(s2.pos);
                        break;
                    }
                }
                if let Some(p2) = partner_pos {
                    let t = rng.range_f64(0.25, 0.75);
                    let j_ang = rng.range_f64(0.0, TAU);
                    let j_r = rng.range_f64(0.0, mid_jitter);
                    s1.pos * (1.0 - t) + p2 * t + Vec2::from_angle(j_ang) * j_r
                } else {
                    let ang = rng.range_f64(0.0, TAU);
                    let off = s1.radius + star_pad + rng.range_f64(25.0, near_extra);
                    s1.pos + Vec2::from_angle(ang) * off
                }
            };
            if try_push(&mut cands, cand, true) {
                star_added += 1;
            }
        }
    }

    // 3. Mid & outer ring candidates (kept inside the inscribed disk rather than far empty corners).
    let mut outer_added = 0usize;
    for _ in 0..120 {
        if outer_added >= 14 {
            break;
        }
        let r = rng.range_f64(usable * 0.42, usable * 0.96);
        let ang = rng.range_f64(0.0, TAU);
        if try_push(&mut cands, Vec2::from_angle(ang) * r, true) {
            outer_added += 1;
        }
    }

    // 4. Fallback top-up on crowded maps without deduplication.
    for _ in 0..100 {
        if cands.len() >= 24 {
            break;
        }
        let r = rng.range_f64(usable * 0.04, max_r);
        let ang = rng.range_f64(0.0, TAU);
        try_push(&mut cands, Vec2::from_angle(ang) * r, false);
    }

    cands
}

#[allow(clippy::too_many_arguments)]
fn pick_wormhole_pair(
    candidates: &[Vec2],
    cand_r: &[f64],
    cand_star_dist: &[f64],
    cur_dist: &[f64],
    star_count: usize,
    pair_d_sq: f64,
    role: WormholePairRole,
    relaxed: bool,
    rng: &mut Rng,
) -> Option<(Vec2, Vec2)> {
    let m = candidates.len();
    if m < 2 {
        return None;
    }

    let min_radial_diff = if relaxed { 0.24 } else { 0.34 };
    let max_inner_r = if relaxed { 0.54 } else { 0.44 };

    const TOP_K: usize = 6;
    let mut top = [(0usize, 0usize, f64::NEG_INFINITY); TOP_K];
    let mut top_len = 0usize;

    for ca in 0..m {
        let a = candidates[ca];
        let ra = cand_r[ca];
        let da = &cand_star_dist[ca * star_count..(ca + 1) * star_count];
        for cb in (ca + 1)..m {
            let b = candidates[cb];
            if a.dist_sq(b) < pair_d_sq {
                continue;
            }
            let rb = cand_r[cb];
            let radial_diff = (ra - rb).abs();
            let inner_r = ra.min(rb);

            if role == WormholePairRole::RadialBridge
                && (radial_diff < min_radial_diff || inner_r > max_inner_r)
            {
                continue;
            }

            let db = &cand_star_dist[cb * star_count..(cb + 1) * star_count];
            let (impacted_frac, mean_rel_saving) =
                evaluate_pair_star_impact(da, db, cur_dist, star_count);
            let star_impact_score =
                impacted_frac * 0.65 + (mean_rel_saving * 2.5).min(1.0) * 0.35;

            let score = match role {
                WormholePairRole::RadialBridge => {
                    let radial_score = (radial_diff / 0.55).min(1.0);
                    radial_score * 0.50 + (star_impact_score * 1.6).min(1.0) * 0.50
                }
                WormholePairRole::StarShortcut => {
                    let outer_void_penalty = if inner_r > 0.84 {
                        ((inner_r - 0.84) / 0.16).min(1.0) * 0.04
                    } else {
                        0.0
                    };
                    star_impact_score + 0.02 * radial_diff - outer_void_penalty
                }
            };

            if top_len < TOP_K || score > top[top_len - 1].2 {
                let mut pos = top_len.min(TOP_K - 1);
                if top_len < TOP_K {
                    top_len += 1;
                }
                while pos > 0 && score > top[pos - 1].2 {
                    top[pos] = top[pos - 1];
                    pos -= 1;
                }
                top[pos] = (ca, cb, score);
            }
        }
    }

    if top_len == 0 {
        return None;
    }

    let best_score = top[0].2;
    let threshold = if best_score > 0.0 {
        best_score * 0.88
    } else {
        best_score - 0.02
    };
    let mut eligible = 1usize;
    while eligible < top_len && top[eligible].2 >= threshold {
        eligible += 1;
    }
    let (ca, cb, _) = top[rng.range_usize(eligible)];
    if rng.chance(0.5) {
        Some((candidates[ca], candidates[cb]))
    } else {
        Some((candidates[cb], candidates[ca]))
    }
}

fn generate_wormholes(
    map_half_size: f64,
    stars: &[Star],
    gates: &[WarpGate],
    rng: &mut Rng,
) -> Vec<Wormhole> {
    let target_pairs = if map_half_size < 4600.0 {
        2
    } else if map_half_size > 9000.0 {
        3
    } else if rng.chance(0.5) {
        3
    } else {
        2
    };
    let margin = (map_half_size * 0.14).clamp(580.0, 1400.0);
    let usable = (map_half_size - margin).max(1000.0);
    let min_pair_dist = (map_half_size * 0.72).max(2000.0);
    let min_wh_dist = (map_half_size * 0.28).clamp(1050.0, 3200.0);

    let eval_stars = select_eval_star_positions(stars);
    let star_count = eval_stars.len();
    let mut cur_dist = vec![0.0f64; star_count * star_count];
    let mut wormholes: Vec<Wormhole> = Vec::with_capacity(target_pairs * 2);
    update_star_pair_distances(&eval_stars, &wormholes, &mut cur_dist);

    for pair_idx in 0..target_pairs {
        let primary_role = match pair_idx {
            0 => WormholePairRole::RadialBridge,
            1 => WormholePairRole::StarShortcut,
            _ => {
                if rng.chance(0.5) {
                    WormholePairRole::RadialBridge
                } else {
                    WormholePairRole::StarShortcut
                }
            }
        };

        let mut chosen_pair: Option<(Vec2, Vec2)> = None;
        for pass in 0..2 {
            let relaxed = pass == 1;
            let other_d = if relaxed { min_wh_dist * 0.72 } else { min_wh_dist };
            let pair_d = if relaxed { min_pair_dist * 0.78 } else { min_pair_dist };
            let star_pad = if relaxed { 320.0 } else { 440.0 };
            let max_r = if relaxed { usable * 1.12 } else { usable };

            let candidates = collect_wormhole_candidates(
                map_half_size,
                usable,
                max_r,
                stars,
                gates,
                &wormholes,
                other_d,
                star_pad,
                rng,
            );
            if candidates.len() < 2 {
                continue;
            }

            let cand_r: Vec<f64> = candidates.iter().map(|p| p.len() / usable).collect();
            let mut cand_star_dist = vec![0.0f64; candidates.len() * star_count];
            for (c, &p) in candidates.iter().enumerate() {
                let base = c * star_count;
                for (i, &sp) in eval_stars.iter().enumerate() {
                    cand_star_dist[base + i] = p.dist(sp);
                }
            }

            let pair_d_sq = pair_d * pair_d;
            chosen_pair = pick_wormhole_pair(
                &candidates,
                &cand_r,
                &cand_star_dist,
                &cur_dist,
                star_count,
                pair_d_sq,
                primary_role,
                relaxed,
                rng,
            );
            if chosen_pair.is_none() && primary_role == WormholePairRole::RadialBridge {
                chosen_pair = pick_wormhole_pair(
                    &candidates,
                    &cand_r,
                    &cand_star_dist,
                    &cur_dist,
                    star_count,
                    pair_d_sq,
                    WormholePairRole::StarShortcut,
                    relaxed,
                    rng,
                );
            }
            if chosen_pair.is_some() {
                break;
            }
        }

        if let Some((a, b)) = chosen_pair {
            let id_a = wormholes.len() as u16;
            let id_b = id_a + 1;
            let label = pair_idx + 1;
            wormholes.push(Wormhole {
                id: id_a,
                partner_id: id_b,
                name: format!("WH-{label}A"),
                pos: a,
                radius: WORMHOLE_RADIUS,
            });
            wormholes.push(Wormhole {
                id: id_b,
                partner_id: id_a,
                name: format!("WH-{label}B"),
                pos: b,
                radius: WORMHOLE_RADIUS,
            });
            update_star_pair_distances(&eval_stars, &wormholes, &mut cur_dist);
        }
    }

    wormholes
}

/// Ray-circle intersection interval `[t0, t1]` along segment `origin + u * t` (`0 <= t <= len`).
#[inline]
fn segment_circle_interval(
    origin: Vec2,
    u: Vec2,
    seg_len: f64,
    center: Vec2,
    radius: f64,
) -> Option<(f64, f64)> {
    let oc = origin - center;
    let b = oc.dot(u);
    let c = oc.len_sq() - radius * radius;
    let disc = b * b - c;
    if disc <= 0.0 {
        return None;
    }
    let root = disc.sqrt();
    let t0 = (-b - root).max(0.0);
    let t1 = (-b + root).min(seg_len);
    (t1 > t0).then_some((t0, t1))
}

impl Galaxy {
    pub fn generate(seed: u64, civ_count: usize, cfg: GalaxyConfig) -> Self {
        let map_half_size = cfg.map_half_size.clamp(MIN_MAP_HALF_SIZE, MAX_MAP_HALF_SIZE);
        let star_density = cfg.star_density.clamp(MIN_STAR_DENSITY, MAX_STAR_DENSITY);
        let planet_rarity = cfg.planet_rarity.clamp(MIN_PLANET_RARITY, MAX_PLANET_RARITY);
        let pulsar_count = cfg.pulsar_count.min(MAX_PULSAR_COUNT);
        let gate_count = cfg.gate_count.clamp(MIN_GATE_COUNT, MAX_GATE_COUNT);
        let wall_close_speed = cfg.wall_close_speed.clamp(0.0, MAX_WALL_CLOSE_SPEED);
        let wall_min_half = (map_half_size * (WALL_MIN_HALF / MAP_HALF_SIZE)).clamp(650.0, 3000.0);

        let mut rng = Rng::new(seed);
        let structure = GalacticStructure::choose(&mut rng);
        let mut stars = Vec::with_capacity(civ_count + 24);
        let mut planets = Vec::with_capacity((civ_count + 24) * 3);
        let mut spawn_star_ids = Vec::with_capacity(civ_count);

        // 1. Place Warp Gates scattered around the central convergence arena.
        let mut gates = Vec::with_capacity(gate_count);
        let gate_base_angle = rng.range_f64(0.0, TAU);
        let gate_angle_step = TAU / gate_count as f64;
        let gate_angle_jitter = (gate_angle_step * 0.25).min(0.24);
        let mut gate_min_r = (wall_min_half * 0.35).max(260.0);
        let gate_max_r = (wall_min_half * 1.12).max(gate_min_r + 180.0);
        if gate_count > 1 {
            let sep_r = (GATE_DOCK_RADIUS * 1.1) / sin(gate_angle_step * 0.5).max(1e-6);
            gate_min_r = gate_min_r.max(sep_r.min(gate_max_r - 120.0));
        }
        for i in 0..gate_count {
            let angle = gate_base_angle
                + (i as f64) * gate_angle_step
                + rng.range_f64(-gate_angle_jitter, gate_angle_jitter);
            let dist = rng.range_f64(gate_min_r, gate_max_r);
            let mut pos = Vec2::from_angle(angle) * dist;
            // Keep one extraction target in bounds, even on a single-gate map.
            if i == 0 && wall_close_speed > 0.0 {
                let limit = wall_min_half - GATE_DOCK_RADIUS;
                let extent = pos.x.abs().max(pos.y.abs());
                if extent > limit {
                    pos = pos * (limit / extent);
                }
            }
            gates.push(WarpGate {
                id: i as u8,
                name: GATE_NAMES[i % GATE_NAMES.len()].to_string(),
                pos,
                status: GateStatus::Dormant,
            });
        }

        let mut name_idx = rng.range_usize(STAR_NAMES.len());

        // 2. Place outer-ring starter systems (1 per civilization, evenly spaced).
        let spawn_count = civ_count.max(4);
        let spawn_base = rng.range_f64(0.0, TAU);
        let spawn_min_r = map_half_size * (3750.0 / MAP_HALF_SIZE);
        let spawn_max_r = (map_half_size * (4450.0 / MAP_HALF_SIZE))
            .min(map_half_size - 620.0)
            .max(spawn_min_r + 120.0);
        let angle_step = TAU / spawn_count as f64;
        let angle_jitter = (angle_step * 0.22).min(0.14);
        let stagger_rings = spawn_count > 12;
        let inner_spawn_min_r = map_half_size * (3100.0 / MAP_HALF_SIZE);
        let inner_spawn_max_r =
            (map_half_size * (3580.0 / MAP_HALF_SIZE)).max(inner_spawn_min_r + 80.0);
        let outer_spawn_min_r = (map_half_size * (4120.0 / MAP_HALF_SIZE))
            .min(map_half_size - 680.0)
            .max(inner_spawn_max_r + 120.0);
        let outer_spawn_max_r = (map_half_size * (4720.0 / MAP_HALF_SIZE))
            .min(map_half_size - 540.0)
            .max(outer_spawn_min_r + 80.0);
        for i in 0..spawn_count {
            let angle =
                spawn_base + (i as f64) * angle_step + rng.range_f64(-angle_jitter, angle_jitter);
            let dist = if stagger_rings {
                if i % 2 == 0 {
                    rng.range_f64(outer_spawn_min_r, outer_spawn_max_r)
                } else {
                    rng.range_f64(inner_spawn_min_r, inner_spawn_max_r)
                }
            } else {
                rng.range_f64(spawn_min_r, spawn_max_r)
            };
            let pos = Vec2::from_angle(angle) * dist;
            let id = push_star_system(
                &mut stars,
                &mut planets,
                &mut name_idx,
                pos,
                false,
                SystemArchetype::Starter,
                0,
                planet_rarity,
                &mut rng,
            );
            spawn_star_ids.push(id);
        }

        // Reorder spawn_star_ids via greedy farthest-point dispersion so any prefix of
        // sequential multiplayer seats (0, 1, 2, ...) spawns maximally scattered across
        // opposite sectors of the galaxy rather than on adjacent slices of the ring.
        if spawn_star_ids.len() > 2 {
            let mut remaining = spawn_star_ids;
            let mut scattered = Vec::with_capacity(remaining.len());
            scattered.push(remaining.swap_remove(0));
            while !remaining.is_empty() {
                let mut best_idx = 0;
                let mut best_min_dist_sq = -1.0f64;
                for (idx, &cand_id) in remaining.iter().enumerate() {
                    let cand_pos = stars[cand_id as usize].pos;
                    let mut min_d_sq = f64::MAX;
                    for &picked_id in &scattered {
                        let d_sq = cand_pos.dist_sq(stars[picked_id as usize].pos);
                        if d_sq < min_d_sq {
                            min_d_sq = d_sq;
                        }
                    }
                    if min_d_sq > best_min_dist_sq {
                        best_min_dist_sq = min_d_sq;
                        best_idx = idx;
                    }
                }
                scattered.push(remaining.swap_remove(best_idx));
            }
            spawn_star_ids = scattered;
        }

        // 3. Place Rare Pulse Stars in strategic mid-ring positions.
        let pulsar_base = spawn_base + 0.52;
        let pulsar_min_r = map_half_size * (2050.0 / MAP_HALF_SIZE);
        let pulsar_max_r = (map_half_size * (3050.0 / MAP_HALF_SIZE)).max(pulsar_min_r + 150.0);
        for i in 0..pulsar_count {
            let angle = pulsar_base
                + (i as f64) * (TAU / pulsar_count.max(1) as f64)
                + rng.range_f64(-0.28, 0.28);
            let dist = rng.range_f64(pulsar_min_r, pulsar_max_r);
            let pos = Vec2::from_angle(angle) * dist;
            push_star_system(
                &mut stars,
                &mut planets,
                &mut name_idx,
                pos,
                true,
                SystemArchetype::Balanced,
                i,
                planet_rarity,
                &mut rng,
            );
        }

        // Give one non-spawn system the same guaranteed food and ore as a starter.
        // Leave room for the innermost planet's full orbit and the cipher approach.
        // Count it against the ordinary star budget, not as an extra spawn.
        let convergence_star = (wall_close_speed > 0.0).then(|| {
            let radius = (wall_min_half * 0.5).min(wall_min_half - 520.0);
            let mut pos = Vec2::ZERO;
            let mut best_clearance = 0.0;
            for i in 0..12 {
                let candidate = Vec2::from_angle(gate_base_angle + TAU * i as f64 / 12.0) * radius;
                let clearance = gates.iter()
                    .map(|g| g.pos.dist_sq(candidate))
                    .fold(f64::INFINITY, f64::min);
                if clearance > best_clearance {
                    pos = candidate;
                    best_clearance = clearance;
                }
            }
            push_star_system(
                &mut stars,
                &mut planets,
                &mut name_idx,
                pos,
                false,
                SystemArchetype::Starter,
                0,
                planet_rarity,
                &mut rng,
            )
        });

        // 4. Fill remaining galaxy with generally lower-density, non-uniform structured stars.
        let area_scale = (map_half_size / MAP_HALF_SIZE).powi(2);
        let extra_stars = (8.5 * area_scale.powf(0.82) * star_density)
            .round()
            .clamp(0.0, 110.0) as usize;
        let target_stars = spawn_count + pulsar_count + extra_stars;
        let min_star_dist = (1640.0 / star_density.sqrt()).clamp(950.0, 2900.0);
        let min_star_dist_sq = min_star_dist * min_star_dist;
        let margin = (map_half_size * 0.12).clamp(550.0, 1400.0);
        let max_attempts = (target_stars * 55).max(700);
        let mut attempts = 0;
        while stars.len() < target_stars && attempts < max_attempts {
            attempts += 1;
            let pos = structure.sample_star_pos(map_half_size, margin, &mut rng);
            let too_close_star = stars.iter().any(|s| s.pos.dist_sq(pos) < min_star_dist_sq);
            let too_close_gate = gates.iter().any(|g| g.pos.dist_sq(pos) < 760.0 * 760.0);
            if !too_close_star && !too_close_gate {
                let archetype = match rng.range_usize(10) {
                    0..=1 => SystemArchetype::MiningCluster,
                    2..=3 => SystemArchetype::BioOasis,
                    4..=5 => SystemArchetype::RingedBelt,
                    6..=7 => SystemArchetype::SparseFuelDepot,
                    _ => SystemArchetype::Balanced,
                };
                push_star_system(
                    &mut stars,
                    &mut planets,
                    &mut name_idx,
                    pos,
                    false,
                    archetype,
                    0,
                    planet_rarity,
                    &mut rng,
                );
            }
        }

        // 5. Place irregular cosmic dust clouds in voids & interstellar corridors between stars.
        let dust_clouds = generate_dust_clouds(structure, map_half_size, &stars, &gates, &mut rng);

        // 6. Attach ancient anomalies / special projects to non-starter stars and planets.
        let special_projects = generate_special_projects(
            &stars,
            &planets,
            &spawn_star_ids,
            convergence_star,
            map_half_size,
            wall_min_half,
            civ_count,
            &mut rng,
        );

        // 7. Place paired wormholes with radial center-distance contrast and high pairwise star shortcut impact.
        let wormholes = generate_wormholes(map_half_size, &stars, &gates, &mut rng);

        // 8. Build static spatial grid over stars for O(local) physics & vision queries.
        let star_grid = StarSpatialGrid::build(&stars, map_half_size);

        Self {
            seed,
            map_half_size,
            wall_min_half,
            stars,
            planets,
            gates,
            wormholes,
            dust_clouds,
            special_projects,
            walls: DeathWalls::new(map_half_size, wall_close_speed),
            spawn_star_ids,
            star_grid,
        }
    }

    /// Whether the closing Death Walls have converged to their final arena bounds.
    #[inline]
    pub fn walls_closed_in(&self) -> bool {
        self.walls.max_x <= self.wall_min_half
            && self.walls.min_x >= -self.wall_min_half
            && self.walls.max_y <= self.wall_min_half
            && self.walls.min_y >= -self.wall_min_half
    }

    pub(crate) fn spent_convergence_cipher(&mut self) -> Option<&mut SpecialProject> {
        if !self.walls_closed_in() {
            return None;
        }
        // generate_special_projects seeds its dispersion with the convergence
        // system, so the first project is the one reserved for the final arena.
        let cipher = self.special_projects.first_mut()?;
        (cipher.kind == SpecialProjectKind::GateCipher
            && cipher.completed
            && self.gates.iter().all(|g| g.status == GateStatus::Dormant))
            .then_some(cipher)
    }

    #[inline]
    pub fn star_planets(&self, star_id: u16) -> &[Planet] {
        let s = &self.stars[star_id as usize];
        let start = s.planet_start as usize;
        &self.planets[start..start + s.planet_count as usize]
    }

    #[inline]
    pub fn planet_position(&self, planet_id: u16, time: f64) -> Vec2 {
        let p = &self.planets[planet_id as usize];
        let s = &self.stars[p.star_id as usize];
        p.position_at(s.pos, time)
    }

    #[inline]
    pub fn project_host_position(&self, host: ProjectHost, time: f64) -> Vec2 {
        match host {
            ProjectHost::Star { star_id } => self.stars[star_id as usize].pos,
            ProjectHost::Planet { planet_id } => self.planet_position(planet_id, time),
        }
    }

    /// Returns whether a world position is exposed by any Rare Pulse Star.
    #[inline]
    pub fn is_pulsar_exposed(&self, pos: Vec2) -> bool {
        self.stars.iter().any(|s| {
            s.is_pulsar && s.pos.dist_sq(pos) <= s.exposure_radius * s.exposure_radius
        })
    }

    /// Effective optical distance from `origin` to `target` accounting for cosmic dust clouds.
    /// Inside dust, each km costs `1 / vision_mult` km of sight range (`10×` for Lv1, `2.5×` for Lv2).
    /// Zero heap allocations.
    pub fn dust_optical_distance(&self, origin: Vec2, target: Vec2, vision_mult: f64) -> f64 {
        let delta = target - origin;
        let dist_sq = delta.len_sq();
        if dist_sq < 1e-12 || self.dust_clouds.is_empty() {
            return dist_sq.sqrt();
        }
        let dist = dist_sq.sqrt();
        let u = delta * (1.0 / dist);

        let mut intervals = [(0.0f64, 0.0f64); 32];
        let mut count = 0usize;

        for cloud in &self.dust_clouds {
            if segment_circle_interval(origin, u, dist, cloud.center, cloud.bound_radius).is_none()
            {
                continue;
            }
            for lobe in &cloud.lobes {
                if let Some(iv) = segment_circle_interval(
                    origin,
                    u,
                    dist,
                    Vec2::new(lobe.x, lobe.y),
                    lobe.radius,
                ) {
                    if count < intervals.len() {
                        intervals[count] = iv;
                        count += 1;
                    }
                }
            }
        }

        if count == 0 {
            return dist;
        }

        // Insertion sort small stack array by interval start.
        for i in 1..count {
            let key = intervals[i];
            let mut j = i;
            while j > 0 && intervals[j - 1].0 > key.0 {
                intervals[j] = intervals[j - 1];
                j -= 1;
            }
            intervals[j] = key;
        }

        let mut dust_len = 0.0;
        let (mut cur_a, mut cur_b) = intervals[0];
        for &(a, b) in &intervals[1..count] {
            if a <= cur_b {
                if b > cur_b {
                    cur_b = b;
                }
            } else {
                dust_len += cur_b - cur_a;
                cur_a = a;
                cur_b = b;
            }
        }
        dust_len += cur_b - cur_a;

        let clear_len = (dist - dust_len).max(0.0);
        clear_len + dust_len / vision_mult.max(0.01)
    }

    /// Strict Lv1 vision check (full entity visibility) respecting cosmic dust clouds.
    #[inline]
    pub fn can_see_lv1(&self, origin: Vec2, target: Vec2, lv1_range: f64) -> bool {
        if lv1_range <= 0.0 || origin.dist_sq(target) > lv1_range * lv1_range {
            return false;
        }
        self.dust_optical_distance(origin, target, DUST_LV1_VISION_MULT) <= lv1_range
    }

    /// Lv2 vision check (reveals star planets & anomalies) respecting cosmic dust clouds.
    #[inline]
    pub fn can_see_lv2(&self, origin: Vec2, target: Vec2, lv2_range: f64) -> bool {
        if lv2_range <= 0.0 || origin.dist_sq(target) > lv2_range * lv2_range {
            return false;
        }
        self.dust_optical_distance(origin, target, DUST_LV2_VISION_MULT) <= lv2_range
    }

    /// Effective sensor reach projected out of `exit_wh` when observing from `origin`
    /// through `exit_wh`'s partner wormhole (80% remaining sensor distance across the wormhole).
    #[inline]
    pub fn wormhole_vision_radius(
        &self,
        origin: Vec2,
        exit_wh: &Wormhole,
        range: f64,
        vision_mult: f64,
    ) -> f64 {
        if range <= 0.0 {
            return 0.0;
        }
        let Some(entry) = self.wormholes.get(exit_wh.partner_id as usize) else {
            return 0.0;
        };
        if origin.dist_sq(entry.pos) >= range * range {
            return 0.0;
        }
        let d_entry = self.dust_optical_distance(origin, entry.pos, vision_mult);
        if d_entry >= range {
            return 0.0;
        }
        (range - d_entry) * WORMHOLE_VISION_DISTANCE_FACTOR
    }

    /// Lv1 vision check including cross-wormhole scanning when `wormhole_vision` is active.
    #[inline]
    pub fn can_see_lv1_ex(
        &self,
        origin: Vec2,
        target: Vec2,
        lv1_range: f64,
        wormhole_vision: bool,
    ) -> bool {
        if self.can_see_lv1(origin, target, lv1_range) {
            return true;
        }
        if !wormhole_vision || self.wormholes.is_empty() {
            return false;
        }
        for exit_wh in &self.wormholes {
            let exit_r =
                self.wormhole_vision_radius(origin, exit_wh, lv1_range, DUST_LV1_VISION_MULT);
            if exit_r > 0.0 && self.can_see_lv1(exit_wh.pos, target, exit_r) {
                return true;
            }
        }
        false
    }

    /// Lv2 vision check including cross-wormhole scanning when `wormhole_vision` is active.
    #[inline]
    pub fn can_see_lv2_ex(
        &self,
        origin: Vec2,
        target: Vec2,
        lv2_range: f64,
        wormhole_vision: bool,
    ) -> bool {
        if self.can_see_lv2(origin, target, lv2_range) {
            return true;
        }
        if !wormhole_vision || self.wormholes.is_empty() {
            return false;
        }
        for exit_wh in &self.wormholes {
            let exit_r =
                self.wormhole_vision_radius(origin, exit_wh, lv2_range, DUST_LV2_VISION_MULT);
            if exit_r > 0.0 && self.can_see_lv2(exit_wh.pos, target, exit_r) {
                return true;
            }
        }
        false
    }

    /// Whether a point lies inside any cosmic dust cloud.
    #[inline]
    pub fn is_in_dust(&self, pos: Vec2) -> bool {
        self.dust_clouds.iter().any(|c| {
            c.center.dist_sq(pos) <= c.bound_radius * c.bound_radius
                && c.lobes
                    .iter()
                    .any(|l| Vec2::new(l.x, l.y).dist_sq(pos) <= l.radius * l.radius)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn direct_pair_impact(stars: &[Star], a: Vec2, b: Vec2) -> f64 {
        let n = stars.len();
        if n < 2 {
            return 0.0;
        }
        let mut total_pairs = 0usize;
        let mut impacted = 0usize;
        for i in 0..n {
            let da_i = stars[i].pos.dist(a) + WORMHOLE_DETOUR_OVERHEAD;
            let db_i = stars[i].pos.dist(b) + WORMHOLE_DETOUR_OVERHEAD;
            for j in (i + 1)..n {
                total_pairs += 1;
                let direct = stars[i].pos.dist(stars[j].pos);
                let via = (da_i + stars[j].pos.dist(b)).min(db_i + stars[j].pos.dist(a));
                if via < direct && direct > 1e-6 && (direct - via) / direct >= 0.08 {
                    impacted += 1;
                }
            }
        }
        impacted as f64 / total_pairs as f64
    }

    #[test]
    fn wormhole_pairs_have_radial_contrast_or_high_star_shortcut_impact() {
        let configs: &[(&str, usize, GalaxyConfig)] = &[
            ("default", 4, GalaxyConfig::default()),
            (
                "small_sparse",
                2,
                GalaxyConfig {
                    map_half_size: MIN_MAP_HALF_SIZE,
                    star_density: MIN_STAR_DENSITY,
                    pulsar_count: 1,
                    gate_count: 1,
                    ..GalaxyConfig::default()
                },
            ),
            (
                "small_dense",
                6,
                GalaxyConfig {
                    map_half_size: MIN_MAP_HALF_SIZE,
                    star_density: 2.0,
                    pulsar_count: 3,
                    gate_count: 4,
                    ..GalaxyConfig::default()
                },
            ),
            (
                "large",
                10,
                GalaxyConfig {
                    map_half_size: 12_000.0,
                    star_density: 1.4,
                    pulsar_count: 6,
                    gate_count: 4,
                    ..GalaxyConfig::default()
                },
            ),
            (
                "max_dense",
                31,
                GalaxyConfig {
                    map_half_size: MAX_MAP_HALF_SIZE,
                    star_density: MAX_STAR_DENSITY,
                    pulsar_count: 10,
                    gate_count: 6,
                    ..GalaxyConfig::default()
                },
            ),
        ];

        for &(label, civ_count, cfg) in configs {
            let seeds = if label == "max_dense" { 10 } else { 40 };
            let mut total_pairs = 0usize;
            let mut sum_radial_diff = 0.0f64;
            let mut sum_impact = 0.0f64;
            let mut galaxies_with_radial = 0usize;
            let mut edge_to_edge_low_impact = 0usize;

            for s in 0..seeds {
                let seed = 10_000 + (s as u64) * 7919 + label.len() as u64;
                let g = Galaxy::generate(seed, civ_count, cfg);
                let whs = &g.wormholes;
                assert!(
                    (4..=6).contains(&whs.len()) && whs.len() % 2 == 0,
                    "{label} seed={seed}: expected 4-6 wormholes, got {}",
                    whs.len()
                );

                let margin = (g.map_half_size * 0.14).clamp(580.0, 1400.0);
                let usable = (g.map_half_size - margin).max(1000.0);
                let min_pair = g.map_half_size * 0.72 * 0.75;
                let min_other = (g.map_half_size * 0.28).clamp(1050.0, 3200.0) * 0.70;

                let mut has_radial = false;
                for pair_idx in 0..(whs.len() / 2) {
                    let a = &whs[pair_idx * 2];
                    let b = &whs[pair_idx * 2 + 1];
                    assert_eq!(a.partner_id, b.id);
                    assert_eq!(b.partner_id, a.id);
                    assert!(
                        a.pos.dist(b.pos) >= min_pair,
                        "{label} seed={seed}: pair too close"
                    );
                    for wh in [a, b] {
                        for other in whs {
                            if other.id != wh.id {
                                assert!(
                                    wh.pos.dist(other.pos) >= min_other,
                                    "{label} seed={seed}: wormholes too close"
                                );
                            }
                        }
                        for star in &g.stars {
                            assert!(
                                wh.pos.dist(star.pos) >= star.radius + 300.0,
                                "{label} seed={seed}: wormhole too close to star"
                            );
                        }
                    }

                    let ra = a.pos.len() / usable;
                    let rb = b.pos.len() / usable;
                    let r_diff = (ra - rb).abs();
                    let inner_r = ra.min(rb);
                    let impacted = direct_pair_impact(&g.stars, a.pos, b.pos);

                    total_pairs += 1;
                    sum_radial_diff += r_diff;
                    sum_impact += impacted;

                    let is_radial = r_diff >= 0.24 && inner_r <= 0.55;
                    let is_high_impact = impacted >= 0.15;
                    if is_radial {
                        has_radial = true;
                    }
                    if !is_radial && !is_high_impact {
                        edge_to_edge_low_impact += 1;
                    }
                }
                if has_radial {
                    galaxies_with_radial += 1;
                }
            }

            assert_eq!(
                galaxies_with_radial, seeds,
                "{label}: every generated galaxy should include a radial-contrast wormhole pair"
            );
            assert_eq!(
                edge_to_edge_low_impact, 0,
                "{label}: every wormhole pair should either differ meaningfully in center distance or shorten many pairwise star routes"
            );
            assert!(
                sum_radial_diff / total_pairs as f64 >= 0.30,
                "{label}: average normalized radial difference too small"
            );
            assert!(
                sum_impact / total_pairs as f64 >= 0.18,
                "{label}: average pairwise star shortcut impact too small"
            );
        }
    }

    #[test]
    fn star_pair_distance_update_handles_multi_hop_wormholes() {
        let stars = [
            Vec2::new(0.0, 0.0),
            Vec2::new(10_000.0, 0.0),
        ];
        // Two wormhole pairs chained: (0,0) -> WH0(100,0) => WH1(4000,0) -> WH2(4100,0) => WH3(9900,0) -> (10000,0)
        // Total 2-hop distance = 100 + 240 + 100 + 240 + 100 = 780 << 10000.
        let whs = vec![
            Wormhole {
                id: 0,
                partner_id: 1,
                name: "WH-1A".into(),
                pos: Vec2::new(100.0, 0.0),
                radius: WORMHOLE_RADIUS,
            },
            Wormhole {
                id: 1,
                partner_id: 0,
                name: "WH-1B".into(),
                pos: Vec2::new(4000.0, 0.0),
                radius: WORMHOLE_RADIUS,
            },
            Wormhole {
                id: 2,
                partner_id: 3,
                name: "WH-2A".into(),
                pos: Vec2::new(4100.0, 0.0),
                radius: WORMHOLE_RADIUS,
            },
            Wormhole {
                id: 3,
                partner_id: 2,
                name: "WH-2B".into(),
                pos: Vec2::new(9900.0, 0.0),
                radius: WORMHOLE_RADIUS,
            },
        ];
        let mut dist = vec![0.0; 4];
        update_star_pair_distances(&stars, &whs, &mut dist);
        let expected = 100.0 + WORMHOLE_DETOUR_OVERHEAD + 100.0 + WORMHOLE_DETOUR_OVERHEAD + 100.0;
        assert!((dist[1] - expected).abs() < 1e-6, "got {} expected {}", dist[1], expected);
        assert!((dist[2] - expected).abs() < 1e-6);
    }

    #[test]
    fn scarce_maps_keep_a_habitable_cipher_orbit_and_gate_inside_the_final_walls() {
        for seed in [613817, 456789, 202501] {
            let g = Galaxy::generate(seed, 16, GalaxyConfig {
                map_half_size: 13200.0,
                star_density: 1.35,
                planet_rarity: 2.0,
                wall_close_speed: 30.0,
                ..GalaxyConfig::default()
            });
            let mut walls = g.walls;
            walls.step(500.0, 500.0, g.wall_min_half);
            assert!(g.gates.iter().any(|gate| walls.distance_to_nearest(gate.pos) >= GATE_EXTRACT_RADIUS));
            assert!(g.special_projects.iter().any(|sp| {
                let ProjectHost::Planet { planet_id } = sp.host else { return false };
                let p = &g.planets[planet_id as usize];
                sp.kind == SpecialProjectKind::GateCipher
                    && p.kind == PlanetKind::Habitable
                    && !g.spawn_star_ids.contains(&p.star_id)
                    && walls.distance_to_nearest(g.stars[p.star_id as usize].pos)
                        >= p.orbit_range + p.extract_distance()
            }), "no safe resupply and cipher for seed {seed}");
        }
    }

    #[test]
    fn wall_convergence_contains_a_warp_gate_across_map_sizes() {
        let cases = [
            (MIN_MAP_HALF_SIZE, 1),
            (MAP_HALF_SIZE, 1),
            (12_000.0, 1),
            (MAX_MAP_HALF_SIZE, 1),
            (MAP_HALF_SIZE, 4),
            (MIN_MAP_HALF_SIZE, MAX_GATE_COUNT),
        ];

        for (map_half_size, gate_count) in cases {
            for s in 0..200 {
                let seed = 42_000 + (s as u64) * 6367 + gate_count as u64;
                let g = Galaxy::generate(
                    seed,
                    4,
                    GalaxyConfig {
                        map_half_size,
                        gate_count,
                        ..GalaxyConfig::default()
                    },
                );
                let mut converged = g.walls;
                converged.step(WALL_GRACE_TIME + 1.0, 100_000.0, g.wall_min_half);
                assert!((converged.max_x - g.wall_min_half).abs() < 1e-6);
                assert!((converged.min_x + g.wall_min_half).abs() < 1e-6);

                assert!(
                    g.gates.iter().any(|gate| {
                        converged.distance_to_nearest(gate.pos) >= GATE_DOCK_RADIUS - 1e-6
                    }),
                    "no safe docking area: seed={seed} size={map_half_size} gates={gate_count}"
                );
            }
        }
    }

    #[test]
    fn gate_ciphers_distribute_uniformly_across_radial_bands_instead_of_rim() {
        let configs: &[(&str, usize, GalaxyConfig)] = &[
            ("default_8civ", 8, GalaxyConfig::default()),
            (
                "default_4civ",
                4,
                GalaxyConfig::default(),
            ),
            (
                "large_16civ",
                16,
                GalaxyConfig {
                    map_half_size: 12_000.0,
                    star_density: 1.4,
                    pulsar_count: 6,
                    gate_count: 4,
                    ..GalaxyConfig::default()
                },
            ),
            (
                "no_walls_10civ",
                10,
                GalaxyConfig {
                    map_half_size: 9_000.0,
                    star_density: 1.2,
                    pulsar_count: 4,
                    wall_close_speed: 0.0,
                    ..GalaxyConfig::default()
                },
            ),
        ];

        for &(label, civ_count, cfg) in configs {
            let seeds = 80;
            let mut total_free = 0usize;
            let mut inner_mid = 0usize; // r / usable < 0.70
            let mut outer = 0usize;     // r / usable >= 0.70
            let mut sum_norm_r = 0.0f64;

            for s in 0..seeds {
                let seed = 70_000 + (s as u64) * 7919 + label.len() as u64;
                let g = Galaxy::generate(seed, civ_count, cfg);
                let margin = (g.map_half_size * 0.12).clamp(550.0, 1400.0);
                let usable = (g.map_half_size - margin).max(1000.0);

                let ciphers: Vec<&SpecialProject> = g
                    .special_projects
                    .iter()
                    .filter(|sp| sp.kind == SpecialProjectKind::GateCipher)
                    .collect();
                assert_eq!(ciphers.len(), (civ_count / 2).max(1));

                let skip = usize::from(cfg.wall_close_speed > 0.0);
                for sp in ciphers.iter().skip(skip) {
                    let star_id = match sp.host {
                        ProjectHost::Star { star_id } => star_id,
                        ProjectHost::Planet { planet_id } => g.planets[planet_id as usize].star_id,
                    };
                    let norm_r = g.stars[star_id as usize].pos.len() / usable;
                    total_free += 1;
                    sum_norm_r += norm_r;
                    if norm_r < 0.70 {
                        inner_mid += 1;
                    } else {
                        outer += 1;
                    }
                }
            }

            let mean_r = sum_norm_r / total_free as f64;
            let inner_frac = inner_mid as f64 / total_free as f64;
            let outer_frac = outer as f64 / total_free as f64;

            // Uniform 2D area over [r_min, usable] places roughly 45-55% of points
            // inside r < 0.70*usable and mean r/usable around 0.65-0.75 (whereas
            // farthest-point sampling concentrates >85% on the outer rim).
            assert!(
                inner_frac >= 0.35 && outer_frac >= 0.25,
                "{label}: unbalanced radial split: inner_mid={inner_frac:.3} outer={outer_frac:.3} mean_r={mean_r:.3}"
            );
            assert!(
                (0.55..=0.78).contains(&mean_r),
                "{label}: mean normalized radius {mean_r:.3} outside uniform range (inner_mid={inner_frac:.3}, outer={outer_frac:.3})"
            );
        }
    }
}
