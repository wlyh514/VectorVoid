use crate::math::{Rng, Vec2, TAU};
use serde::{Deserialize, Serialize};

pub const MAP_HALF_SIZE: f64 = 5600.0;
pub const MIN_MAP_HALF_SIZE: f64 = 3200.0;
pub const MAX_MAP_HALF_SIZE: f64 = 12000.0;
pub const MIN_STAR_DENSITY: f64 = 0.4;
pub const MAX_STAR_DENSITY: f64 = 2.5;
pub const MIN_PLANET_RARITY: f64 = 0.4;
pub const MAX_PLANET_RARITY: f64 = 2.5;
pub const MIN_AI_COUNT: usize = 1;
pub const MAX_AI_COUNT: usize = 30;
pub const MAX_PULSAR_COUNT: usize = 8;
pub const MIN_GATE_COUNT: usize = 1;
pub const MAX_GATE_COUNT: usize = 8;
pub const MAX_WALL_CLOSE_SPEED: f64 = 30.0;
pub const DEFAULT_YEARS_PER_SECOND: f64 = 0.5;
pub const MIN_YEARS_PER_SECOND: f64 = 0.1;
pub const MAX_YEARS_PER_SECOND: f64 = 8.0;

pub const WALL_MIN_HALF: f64 = 780.0;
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

pub const PULSAR_EXPOSURE_RADIUS: f64 = 1280.0;
pub const PULSAR_RESEARCH_FLUX: f64 = 180_000.0;
pub const PULSAR_BONUS_CAP: f64 = 3.0; // Up to +3.0x (4.0x total research rate)

pub const PLANET_EXTRACT_RANGE_FACTOR: f64 = 2.6; // Orbit within radius*2.6 + 85 km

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
        Vec2::new(
            -self.orbit_speed * dir.y,
            self.orbit_speed * dir.x,
        )
    }

    #[inline]
    pub fn extract_distance(&self) -> f64 {
        self.radius * PLANET_EXTRACT_RANGE_FACTOR + 95.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum GateStatus {
    Dormant,
    Activating {
        by_ship: u16,
        progress: f64,
    },
    Active { closes_at_tick: u64 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WarpGate {
    pub id: u8,
    pub name: String,
    pub pos: Vec2,
    pub status: GateStatus,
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

#[derive(Clone)]
pub struct Galaxy {
    pub seed: u64,
    pub map_half_size: f64,
    pub wall_min_half: f64,
    pub stars: Vec<Star>,
    pub planets: Vec<Planet>,
    pub gates: Vec<WarpGate>,
    pub walls: DeathWalls,
    pub spawn_star_ids: Vec<u16>,
}

const STAR_NAMES: &[&str] = &[
    "Ilex", "Antares", "Serein", "Lumen", "Oriel", "Aster", "Kestrel", "Lyra",
    "Calyx", "Tern", "Vesper", "Helios", "Cinder", "Nadir", "Solis", "Draco",
    "Tethys", "Orpheus", "Halcyon", "Aurelia", "Myra", "Vega", "Cygnus", "Corvus",
    "Boreal", "Zephyr", "Arctis", "Sable", "Altair", "Rigel", "Deneb", "Mira",
    "Talon", "Cetus", "Vela", "Pavo", "Lynx", "Aries", "Fornax", "Pyxis",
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
];

const PLANET_NAMES: &[&str] = &[
    "Pallas", "Mirra", "Eos", "Dione", "Leto", "Ione", "Hesper", "Vela",
    "Opal", "Enyo", "Rhea", "Thalassa", "Ceres", "Kora", "Nysa", "Leda",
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
];

fn push_star_system(
    stars: &mut Vec<Star>,
    planets: &mut Vec<Planet>,
    name_idx: &mut usize,
    pos: Vec2,
    is_pulsar: bool,
    guaranteed_starter: bool,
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
        match rng.range_usize(3) {
            0 => StarStyle::Ember,
            1 => StarStyle::Gold,
            _ => StarStyle::Blue,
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
    let planet_count = if guaranteed_starter {
        if rarity <= 0.65 {
            4
        } else if rarity <= 1.35 {
            3
        } else {
            2
        }
    } else if (rarity - 1.0).abs() < 1e-6 {
        if is_pulsar {
            2 + rng.range_usize(2)
        } else {
            2 + rng.range_usize(3)
        }
    } else {
        let abundance = 1.0 / rarity;
        let base_mean = (if is_pulsar { 2.5 } else { 3.0 }) * abundance;
        let raw = (base_mean + rng.range_f64(-0.9, 0.9)).clamp(0.0, 6.0);
        let whole = raw.floor() as usize;
        let frac = raw - (whole as f64);
        (whole + usize::from(rng.chance(frac))).min(6)
    };
    let direction = if rng.chance(0.5) { 1.0 } else { -1.0 };
    let p_name_base = rng.range_usize(PLANET_NAMES.len());

    for p in 0..planet_count {
        let kind = if guaranteed_starter {
            match p {
                0 => PlanetKind::Habitable,
                1 => PlanetKind::Rocky,
                2 => PlanetKind::Ringed,
                _ => match rng.range_usize(10) {
                    0..=3 => PlanetKind::Rocky,
                    4..=6 => PlanetKind::Habitable,
                    _ => PlanetKind::Ringed,
                },
            }
        } else {
            match rng.range_usize(10) {
                0..=3 => PlanetKind::Rocky,
                4..=6 => PlanetKind::Habitable,
                _ => PlanetKind::Ringed,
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

impl Galaxy {
    pub fn generate(seed: u64, civ_count: usize, cfg: GalaxyConfig) -> Self {
        let map_half_size = cfg.map_half_size.clamp(MIN_MAP_HALF_SIZE, MAX_MAP_HALF_SIZE);
        let star_density = cfg.star_density.clamp(MIN_STAR_DENSITY, MAX_STAR_DENSITY);
        let planet_rarity = cfg.planet_rarity.clamp(MIN_PLANET_RARITY, MAX_PLANET_RARITY);
        let pulsar_count = cfg.pulsar_count.min(MAX_PULSAR_COUNT);
        let gate_count = cfg.gate_count.clamp(MIN_GATE_COUNT, MAX_GATE_COUNT);
        let wall_close_speed = cfg.wall_close_speed.clamp(0.0, MAX_WALL_CLOSE_SPEED);
        let wall_min_half = (map_half_size * (WALL_MIN_HALF / MAP_HALF_SIZE)).clamp(480.0, 1200.0);

        let mut rng = Rng::new(seed);
        let mut stars = Vec::with_capacity(civ_count + 24);
        let mut planets = Vec::with_capacity((civ_count + 24) * 3);
        let mut spawn_star_ids = Vec::with_capacity(civ_count);

        // 1. Place Warp Gates scattered around the central arena.
        let mut gates = Vec::with_capacity(gate_count);
        let gate_base_angle = rng.range_f64(0.0, TAU);
        let gate_min_r = (map_half_size * (820.0 / MAP_HALF_SIZE)).max(380.0);
        let gate_max_r = (map_half_size * (1480.0 / MAP_HALF_SIZE)).max(gate_min_r + 180.0);
        for i in 0..gate_count {
            let angle = gate_base_angle
                + (i as f64) * (TAU / gate_count as f64)
                + rng.range_f64(-0.24, 0.24);
            let dist = rng.range_f64(gate_min_r, gate_max_r);
            gates.push(WarpGate {
                id: i as u8,
                name: GATE_NAMES[i % GATE_NAMES.len()].to_string(),
                pos: Vec2::from_angle(angle) * dist,
                status: GateStatus::Dormant,
            });
        }

        let mut name_idx = rng.range_usize(STAR_NAMES.len());

        // 2. Place outer-ring starter systems (1 per civilization, evenly spaced).
        // When spawning more than 12 civilizations, stagger odd/even systems across
        // inner and outer spawn rings so adjacent starter orbits remain well separated.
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
            let angle = spawn_base
                + (i as f64) * angle_step
                + rng.range_f64(-angle_jitter, angle_jitter);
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
                true,
                0,
                planet_rarity,
                &mut rng,
            );
            spawn_star_ids.push(id);
        }

        // 3. Place Rare Pulse Stars in the mid-ring (strategic research hotspots).
        let pulsar_base = spawn_base + 0.52;
        let pulsar_min_r = map_half_size * (2150.0 / MAP_HALF_SIZE);
        let pulsar_max_r = (map_half_size * (2900.0 / MAP_HALF_SIZE)).max(pulsar_min_r + 150.0);
        for i in 0..pulsar_count {
            let angle = pulsar_base
                + (i as f64) * (TAU / pulsar_count.max(1) as f64)
                + rng.range_f64(-0.22, 0.22);
            let dist = rng.range_f64(pulsar_min_r, pulsar_max_r);
            let pos = Vec2::from_angle(angle) * dist;
            push_star_system(
                &mut stars,
                &mut planets,
                &mut name_idx,
                pos,
                true,
                false,
                i,
                planet_rarity,
                &mut rng,
            );
        }

        // 4. Fill remaining galaxy with normal stars scaled by map area and star_density.
        let area_scale = (map_half_size / MAP_HALF_SIZE).powi(2);
        let extra_stars = (13.0 * area_scale * star_density).round().clamp(0.0, 72.0) as usize;
        let target_stars = spawn_count + pulsar_count + extra_stars;
        let min_star_dist = (1450.0 / star_density.sqrt()).clamp(880.0, 2200.0);
        let min_star_dist_sq = min_star_dist * min_star_dist;
        let margin = (map_half_size * 0.15).clamp(550.0, 950.0);
        let max_attempts = (target_stars * 45).max(600);
        let mut attempts = 0;
        while stars.len() < target_stars && attempts < max_attempts {
            attempts += 1;
            let pos = Vec2::new(
                rng.range_f64(-map_half_size + margin, map_half_size - margin),
                rng.range_f64(-map_half_size + margin, map_half_size - margin),
            );
            // Keep clear of other stars and warp gates.
            let too_close_star = stars.iter().any(|s| s.pos.dist_sq(pos) < min_star_dist_sq);
            let too_close_gate = gates.iter().any(|g| g.pos.dist_sq(pos) < 720.0 * 720.0);
            if !too_close_star && !too_close_gate {
                push_star_system(
                    &mut stars,
                    &mut planets,
                    &mut name_idx,
                    pos,
                    false,
                    false,
                    0,
                    planet_rarity,
                    &mut rng,
                );
            }
        }

        Self {
            seed,
            map_half_size,
            wall_min_half,
            stars,
            planets,
            gates,
            walls: DeathWalls::new(map_half_size, wall_close_speed),
            spawn_star_ids,
        }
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

    /// Returns whether a world position is exposed by any Rare Pulse Star.
    #[inline]
    pub fn is_pulsar_exposed(&self, pos: Vec2) -> bool {
        self.stars.iter().any(|s| {
            s.is_pulsar && s.pos.dist_sq(pos) <= s.exposure_radius * s.exposure_radius
        })
    }
}
