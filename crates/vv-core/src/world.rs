use crate::math::{Rng, Vec2, TAU};
use serde::{Deserialize, Serialize};

pub const MAP_HALF_SIZE: f64 = 5600.0;
pub const WALL_MIN_HALF: f64 = 780.0;
pub const WALL_GRACE_TIME: f64 = 20.0;
pub const WALL_CLOSE_SPEED: f64 = 8.5;
pub const WALL_DPS: f64 = 16.0;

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
        let angle = self.orbit_phase + self.orbit_rate * time;
        Vec2::new(
            star_pos.x + self.orbit_range * angle.cos(),
            star_pos.y + self.orbit_range * angle.sin(),
        )
    }

    #[inline]
    pub fn velocity_at(&self, time: f64) -> Vec2 {
        let angle = self.orbit_phase + self.orbit_rate * time;
        Vec2::new(
            -self.orbit_speed * angle.sin(),
            self.orbit_speed * angle.cos(),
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
    Active,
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
    pub fn step(&mut self, match_time: f64, dt: f64) {
        if match_time < WALL_GRACE_TIME {
            self.active = false;
            return;
        }
        self.active = true;
        let delta = self.shrink_speed * dt;
        self.min_x = (self.min_x + delta).min(-WALL_MIN_HALF);
        self.max_x = (self.max_x - delta).max(WALL_MIN_HALF);
        self.min_y = (self.min_y + delta).min(-WALL_MIN_HALF);
        self.max_y = (self.max_y - delta).max(WALL_MIN_HALF);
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

pub struct Galaxy {
    pub seed: u64,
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
    "Boreal", "Zephyr", "Arctis", "Sable",
];

const PULSAR_NAMES: &[&str] = &["Vela-X Pulsar", "Chronos Beacon", "Aether Pulsar", "Kerr-9 Pulsar"];

const PLANET_NAMES: &[&str] = &[
    "Pallas", "Mirra", "Eos", "Dione", "Leto", "Ione", "Hesper", "Vela",
    "Opal", "Enyo", "Rhea", "Thalassa", "Ceres", "Kora", "Nysa", "Leda",
];

const GATE_NAMES: &[&str] = &["Gate Alpha", "Gate Beta", "Gate Gamma", "Gate Delta"];

fn push_star_system(
    stars: &mut Vec<Star>,
    planets: &mut Vec<Planet>,
    name_idx: &mut usize,
    pos: Vec2,
    is_pulsar: bool,
    guaranteed_starter: bool,
    pulsar_name_idx: usize,
    rng: &mut Rng,
) -> u16 {
    let star_id = stars.len() as u16;
    let name = if is_pulsar {
        PULSAR_NAMES[pulsar_name_idx % PULSAR_NAMES.len()].to_string()
    } else {
        let n = STAR_NAMES[*name_idx % STAR_NAMES.len()];
        *name_idx += 1;
        n.to_string()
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
    let planet_count = if guaranteed_starter {
        3
    } else if is_pulsar {
        2 + rng.range_usize(2)
    } else {
        2 + rng.range_usize(3)
    };
    let direction = if rng.chance(0.5) { 1.0 } else { -1.0 };
    let p_name_base = rng.range_usize(PLANET_NAMES.len());

    for p in 0..planet_count {
        let kind = if guaranteed_starter {
            match p {
                0 => PlanetKind::Habitable,
                1 => PlanetKind::Rocky,
                _ => PlanetKind::Ringed,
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
    pub fn generate(seed: u64, civ_count: usize) -> Self {
        let mut rng = Rng::new(seed);
        let mut stars = Vec::with_capacity(28);
        let mut planets = Vec::with_capacity(96);
        let mut spawn_star_ids = Vec::with_capacity(civ_count);

        // 1. Place 4 Warp Gates scattered around the central arena.
        let mut gates = Vec::with_capacity(4);
        let gate_base_angle = rng.range_f64(0.0, TAU);
        for (i, &name) in GATE_NAMES.iter().enumerate() {
            let angle = gate_base_angle + (i as f64) * (TAU / 4.0) + rng.range_f64(-0.28, 0.28);
            let dist = rng.range_f64(820.0, 1480.0);
            gates.push(WarpGate {
                id: i as u8,
                name: name.to_string(),
                pos: Vec2::from_angle(angle) * dist,
                status: GateStatus::Dormant,
            });
        }

        let mut name_idx = rng.range_usize(STAR_NAMES.len());

        // 2. Place outer-ring starter systems (1 per civilization, evenly spaced).
        let spawn_count = civ_count.max(4);
        let spawn_base = rng.range_f64(0.0, TAU);
        for i in 0..spawn_count {
            let angle = spawn_base + (i as f64) * (TAU / spawn_count as f64) + rng.range_f64(-0.14, 0.14);
            let dist = rng.range_f64(3750.0, 4450.0);
            let pos = Vec2::from_angle(angle) * dist;
            let id = push_star_system(&mut stars, &mut planets, &mut name_idx, pos, false, true, 0, &mut rng);
            spawn_star_ids.push(id);
        }

        // 3. Place 3 Rare Pulse Stars in the mid-ring (strategic research hotspots).
        let pulsar_base = spawn_base + 0.52;
        for i in 0..3 {
            let angle = pulsar_base + (i as f64) * (TAU / 3.0) + rng.range_f64(-0.22, 0.22);
            let dist = rng.range_f64(2150.0, 2900.0);
            let pos = Vec2::from_angle(angle) * dist;
            push_star_system(&mut stars, &mut planets, &mut name_idx, pos, true, false, i, &mut rng);
        }

        // 4. Fill remaining galaxy with 12-14 normal stars using Poisson-like rejection sampling.
        let mut attempts = 0;
        let target_stars = spawn_count + 3 + 13;
        while stars.len() < target_stars && attempts < 500 {
            attempts += 1;
            let pos = Vec2::new(
                rng.range_f64(-MAP_HALF_SIZE + 850.0, MAP_HALF_SIZE - 850.0),
                rng.range_f64(-MAP_HALF_SIZE + 850.0, MAP_HALF_SIZE - 850.0),
            );
            // Keep clear of other stars and warp gates.
            let too_close_star = stars.iter().any(|s| s.pos.dist_sq(pos) < 1450.0 * 1450.0);
            let too_close_gate = gates.iter().any(|g| g.pos.dist_sq(pos) < 760.0 * 760.0);
            if !too_close_star && !too_close_gate {
                push_star_system(&mut stars, &mut planets, &mut name_idx, pos, false, false, 0, &mut rng);
            }
        }

        Self {
            seed,
            stars,
            planets,
            gates,
            walls: DeathWalls::default(),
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
