use serde::{Deserialize, Serialize};
use std::ops::{Add, AddAssign, Mul, Neg, Sub, SubAssign};

pub const TAU: f64 = std::f64::consts::TAU;

// Pure-Rust IEEE-754 transcendentals so native and wasm32 simulations stay bit-identical.
#[inline]
pub fn sin(x: f64) -> f64 {
    libm::sin(x)
}

#[inline]
pub fn cos(x: f64) -> f64 {
    libm::cos(x)
}

#[inline]
pub fn atan2(y: f64, x: f64) -> f64 {
    libm::atan2(y, x)
}

#[inline]
pub fn hypot(x: f64, y: f64) -> f64 {
    libm::hypot(x, y)
}

#[inline]
pub fn exp2(x: f64) -> f64 {
    libm::exp2(x)
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Vec2 {
    pub x: f64,
    pub y: f64,
}

impl Vec2 {
    pub const ZERO: Self = Self { x: 0.0, y: 0.0 };

    #[inline]
    pub const fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    #[inline]
    pub fn dot(self, rhs: Self) -> f64 {
        self.x * rhs.x + self.y * rhs.y
    }

    #[inline]
    pub fn cross(self, rhs: Self) -> f64 {
        self.x * rhs.y - self.y * rhs.x
    }

    #[inline]
    pub fn len_sq(self) -> f64 {
        self.x * self.x + self.y * self.y
    }

    #[inline]
    pub fn len(self) -> f64 {
        self.len_sq().sqrt()
    }

    #[inline]
    pub fn dist_sq(self, other: Self) -> f64 {
        (self - other).len_sq()
    }

    #[inline]
    pub fn dist(self, other: Self) -> f64 {
        self.dist_sq(other).sqrt()
    }

    #[inline]
    pub fn normalized_or_zero(self) -> Self {
        let l = self.len();
        if l > 1e-9 {
            Self {
                x: self.x / l,
                y: self.y / l,
            }
        } else {
            Self::ZERO
        }
    }

    #[inline]
    pub fn clamped_len(self, max_len: f64) -> Self {
        let l2 = self.len_sq();
        if l2 > max_len * max_len && l2 > 0.0 {
            let scale = max_len / l2.sqrt();
            Self {
                x: self.x * scale,
                y: self.y * scale,
            }
        } else {
            self
        }
    }

    #[inline]
    pub fn angle(self) -> f64 {
        atan2(self.y, self.x)
    }

    #[inline]
    pub fn from_angle(angle: f64) -> Self {
        Self {
            x: cos(angle),
            y: sin(angle),
        }
    }
}

impl Add for Vec2 {
    type Output = Self;
    #[inline]
    fn add(self, rhs: Self) -> Self {
        Self {
            x: self.x + rhs.x,
            y: self.y + rhs.y,
        }
    }
}

impl AddAssign for Vec2 {
    #[inline]
    fn add_assign(&mut self, rhs: Self) {
        self.x += rhs.x;
        self.y += rhs.y;
    }
}

impl Sub for Vec2 {
    type Output = Self;
    #[inline]
    fn sub(self, rhs: Self) -> Self {
        Self {
            x: self.x - rhs.x,
            y: self.y - rhs.y,
        }
    }
}

impl SubAssign for Vec2 {
    #[inline]
    fn sub_assign(&mut self, rhs: Self) {
        self.x -= rhs.x;
        self.y -= rhs.y;
    }
}

impl Mul<f64> for Vec2 {
    type Output = Self;
    #[inline]
    fn mul(self, rhs: f64) -> Self {
        Self {
            x: self.x * rhs,
            y: self.y * rhs,
        }
    }
}

impl Neg for Vec2 {
    type Output = Self;
    #[inline]
    fn neg(self) -> Self {
        Self {
            x: -self.x,
            y: -self.y,
        }
    }
}

/// Deterministic SplitMix64 PRNG so native and wasm32 simulations stay bit-identical.
#[derive(Debug, Clone, Copy)]
pub struct Rng {
    state: u64,
}

impl Rng {
    #[inline]
    pub fn new(seed: u64) -> Self {
        Self {
            state: seed.wrapping_add(0x9e37_79b9_7f4a_7c15),
        }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    #[inline]
    pub fn next_u32(&mut self) -> u32 {
        (self.next_u64() >> 32) as u32
    }

    #[inline]
    pub fn next_f64(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64) * (1.0 / ((1u64 << 53) as f64))
    }

    #[inline]
    pub fn range_f64(&mut self, min: f64, max: f64) -> f64 {
        min + (max - min) * self.next_f64()
    }

    #[inline]
    pub fn range_usize(&mut self, len: usize) -> usize {
        if len <= 1 {
            0
        } else {
            // Modulo in u64 so 32-bit wasm32 and 64-bit native select identical indices.
            (self.next_u64() % (len as u64)) as usize
        }
    }

    #[inline]
    pub fn chance(&mut self, p: f64) -> bool {
        self.next_f64() < p
    }
}

/// Solve |p + u*t| = radius for smallest t in [0, inf), matching gravity's swept impact check.
#[inline]
pub fn impact_fraction(p: Vec2, u: Vec2, radius: f64) -> f64 {
    let c = p.len_sq() - radius * radius;
    if c <= 0.0 {
        return 0.0;
    }
    let b = p.dot(u);
    if b >= 0.0 {
        return f64::INFINITY;
    }
    let a = u.len_sq();
    let disc = b * b - a * c;
    if disc < 0.0 {
        f64::INFINITY
    } else {
        c / (-b + disc.sqrt())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_usize_uses_full_u64_modulus_for_wasm_parity() {
        let mut a = Rng::new(42071);
        let mut b = Rng::new(42071);
        assert_eq!(a.range_usize(1), 0);
        for len in [2usize, 3, 7, 10, 29] {
            for _ in 0..8 {
                let expected = (b.next_u64() % (len as u64)) as usize;
                assert_eq!(a.range_usize(len), expected);
            }
        }
    }
}
