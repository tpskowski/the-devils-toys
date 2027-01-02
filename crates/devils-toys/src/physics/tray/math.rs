//! Vector, quaternion and inertia operations for the tray. Preserve the
//! operation order in cannon-es 0.20.0 (MIT, see CANNON-LICENSE). A tiny
//! difference at launch can become a different collision later in a throw.
use std::ops::{Add, Mul, Neg, Sub};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct V(pub f64, pub f64, pub f64);
pub(super) const ZERO: V = V(0., 0., 0.);
pub(super) const X: V = V(1., 0., 0.);
pub(super) const Y: V = V(0., 1., 0.);
pub(super) const Z: V = V(0., 0., 1.);
impl Add for V {
    type Output = Self;
    fn add(self, b: Self) -> Self {
        V(self.0 + b.0, self.1 + b.1, self.2 + b.2)
    }
}
impl Sub for V {
    type Output = Self;
    fn sub(self, b: Self) -> Self {
        V(self.0 - b.0, self.1 - b.1, self.2 - b.2)
    }
}
impl Neg for V {
    type Output = Self;
    fn neg(self) -> Self {
        V(-self.0, -self.1, -self.2)
    }
}
impl Mul<f64> for V {
    type Output = Self;
    fn mul(self, k: f64) -> Self {
        V(self.0 * k, self.1 * k, self.2 * k)
    }
}
impl V {
    pub fn dot(self, b: V) -> f64 {
        self.0 * b.0 + self.1 * b.1 + self.2 * b.2
    }
    pub fn cross(self, b: V) -> V {
        let V(x, y, z) = self;
        V(y * b.2 - z * b.1, z * b.0 - x * b.2, x * b.1 - y * b.0)
    }
    pub fn square(self) -> f64 {
        self.dot(self)
    }
    pub fn length(self) -> f64 {
        self.square().sqrt()
    }
    pub fn unit(self) -> V {
        let n = self.length();
        if n > 0. { self * (1. / n) } else { ZERO }
    }
    pub fn tangents(self) -> [V; 2] {
        let normal = self.unit();
        let first = normal.cross(if normal.0.abs() < 0.9 { X } else { Y });
        [first, normal.cross(first)]
    }
    pub fn near_zero(self, limit: f64) -> bool {
        self.0.abs() <= limit && self.1.abs() <= limit && self.2.abs() <= limit
    }
    /// JS Math.hypot first rescales, then sums the squared terms with
    /// compensation. This is used only in preparing the input geometry.
    pub fn hypot(self) -> f64 {
        let V(x, y, z) = self;
        let scale = x.abs().max(y.abs()).max(z.abs());
        if scale == 0. {
            return 0.;
        }
        let mut sum = 0.;
        let mut correction = 0.;
        for coord in [x, y, z] {
            let n = coord / scale;
            let term = n * n - correction;
            let next = sum + term;
            correction = (next - sum) - term;
            sum = next;
        }
        scale * sum.sqrt()
    }
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Q(pub f64, pub f64, pub f64, pub f64);
pub(super) const IDENTITY: Q = Q(0., 0., 0., 1.);
impl Q {
    pub fn conjugate(self) -> Self {
        Q(-self.0, -self.1, -self.2, self.3)
    }
    pub fn rotate(self, v: V) -> V {
        let Q(a, b, c, d) = self;
        let V(x, y, z) = v;
        let u = d * x + b * z - c * y;
        let r = d * y + c * x - a * z;
        let s = d * z + a * y - b * x;
        let t = -a * x - b * y - c * z;
        V(
            u * d + t * -a + r * -c - s * -b,
            r * d + t * -b + s * -a - u * -c,
            s * d + t * -c + u * -b - r * -a,
        )
    }
    pub fn norm_sq(self) -> f64 {
        let Q(x, y, z, w) = self;
        x * x + y * y + z * z + w * w
    }
    pub fn normalized(self) -> Self {
        let Q(x, y, z, w) = self;
        let scale = 1. / self.norm_sq().sqrt();
        Q(x * scale, y * scale, z * scale, w * scale)
    }
    pub fn step(self, omega: V, dt: f64) -> Self {
        let Q(x, y, z, w) = self;
        let V(a, b, c) = omega;
        let h = dt * 0.5;
        let next = Q(
            x + h * (a * w + b * z - c * y),
            y + h * (b * w + c * x - a * z),
            z + h * (c * w + a * y - b * x),
            w + h * (-a * x - b * y - c * z),
        );
        next.normalized()
    }
}

/// Inverse inertia in world coordinates. All moving dice have unit mass.
#[derive(Clone, Copy, Default)]
pub(super) struct Matrix([V; 3]);
impl Matrix {
    pub fn times(self, v: V) -> V {
        V(self.0[0].dot(v), self.0[1].dot(v), self.0[2].dot(v))
    }
    pub fn rotated(inverse: V, q: Q) -> Self {
        let Q(x, y, z, w) = q;
        let (x2, y2, z2) = (x + x, y + y, z + z);
        let rows = [
            V(1. - (y * y2 + z * z2), x * y2 - w * z2, x * z2 + w * y2),
            V(x * y2 + w * z2, 1. - (x * x2 + z * z2), y * z2 - w * x2),
            V(x * z2 - w * y2, y * z2 + w * x2, 1. - (x * x2 + y * y2)),
        ];
        Self(rows.map(|V(a, b, c)| {
            let scaled = V(a * inverse.0, b * inverse.1, c * inverse.2);
            V(
                scaled.dot(rows[0]),
                scaled.dot(rows[1]),
                scaled.dot(rows[2]),
            )
        }))
    }
}
