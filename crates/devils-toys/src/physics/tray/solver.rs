//! Tray-specific form of cannon-es 0.20.0's Gauss–Seidel solver
//! (MIT, see CANNON-LICENSE). Unit mass, zero external torque and
//! fixed materials let us omit a general constraint or force API.
use super::{DT, contacts::Contact, math::*};

const GRAVITY: V = V(0., 0., -22.);
const SLEEP_SPEED_SQ: f64 = 0.45 * 0.45;
const RELAX: f64 = 1. + 4. * 3.;
const STIFFNESS: f64 = 1e7;
const EPS: f64 = 4. / (DT * DT * STIFFNESS * RELAX);
const A: f64 = 4. / (DT * RELAX);
const B: f64 = 4. * 3. / RELAX;
// Math.pow(1 - damping, dt), evaluated once on the reference engine.
const LINEAR: f64 = 0.9983476088812665;
const ANGULAR: f64 = 0.9950304144479952;

#[derive(Clone, Copy, PartialEq)]
enum State {
    Fixed,
    Awake,
    Sleepy(f64),
    Sleeping,
}
pub(super) struct Body {
    pub p: V,
    pub q: Q,
    v: V,
    spin: V,
    state: State,
    inverse: V,
    world: Matrix,
}
impl Body {
    pub fn fixed(p: V, q: Q) -> Self {
        Self {
            p,
            q,
            v: ZERO,
            spin: ZERO,
            inverse: ZERO,
            world: Matrix::default(),
            state: State::Fixed,
        }
    }
    pub fn launched(p: V, q: Q, v: V, spin: V, inverse: V) -> Self {
        Self {
            p,
            q,
            v,
            spin,
            state: State::Awake,
            inverse,
            world: Matrix::rotated(inverse, IDENTITY),
        }
    }
    pub fn active(&self) -> bool {
        matches!(self.state, State::Awake | State::Sleepy(_))
    }
    pub fn sleeping(&self) -> bool {
        self.state == State::Sleeping
    }
    fn mass(&self) -> f64 {
        if self.active() { 1. } else { 0. }
    }
    fn inertia(&self, v: V) -> V {
        if self.active() {
            self.world.times(v)
        } else {
            ZERO
        }
    }
    fn speed2(&self) -> f64 {
        self.v.square() + self.spin.square()
    }
    pub fn slow(&self) -> bool {
        self.v.length() < 0.6 && self.spin.length() < 3.
    }
    pub fn kick(&mut self, impulse: V, spin: V) {
        self.state = State::Awake;
        self.v = self.v + impulse;
        self.spin = spin;
    }
    pub fn advance(&mut self, time: f64) {
        if !self.active() {
            return;
        }
        self.v = self.v * LINEAR + GRAVITY * DT;
        self.spin = self.spin * ANGULAR;
        self.p = self.p + self.v * DT;
        self.q = self.q.step(self.spin, DT);
        if self.inverse.0 != self.inverse.1 || self.inverse.1 != self.inverse.2 {
            self.world = Matrix::rotated(self.inverse, self.q);
        }
        let speed = self.speed2();
        self.state = match self.state {
            State::Awake if speed < SLEEP_SPEED_SQ => State::Sleepy(time),
            State::Sleepy(_) if speed > SLEEP_SPEED_SQ => State::Awake,
            State::Sleepy(since) if time - since > 0.2 => {
                self.v = ZERO;
                self.spin = ZERO;
                State::Sleeping
            }
            other => other,
        };
    }
}

/// Linear and angular velocity changes accumulated during one step.
#[derive(Default, Clone, Copy)]
struct Delta {
    v: V,
    spin: V,
}

struct Part {
    id: usize,
    axis: V,
    arm: V,
    linear: V,
    angular: V,
}
impl Part {
    fn new(id: usize, body: &Body, axis: V, arm: V) -> Self {
        Self {
            id,
            axis,
            arm,
            linear: axis * body.mass(),
            angular: body.inertia(arm),
        }
    }
    fn velocity(&self, deltas: &[Delta]) -> f64 {
        let d = deltas[self.id];
        d.v.dot(self.axis) + d.spin.dot(self.arm)
    }
    fn apply(&self, deltas: &mut [Delta], step: f64) {
        let d = &mut deltas[self.id];
        d.v = d.v + self.linear * step;
        d.spin = d.spin + self.angular * step;
    }
}

struct Equation {
    left: Part,
    right: Part,
    rhs: f64,
    inv_c: f64,
    min: f64,
    max: f64,
    lambda: f64,
}
impl Equation {
    fn new(bodies: &[Body], c: &Contact, tangent: Option<V>) -> Self {
        let Contact { a, b, ra, rb, axis } = *c;
        let (friction, restitution) = match a {
            0 => (0.55, 0.38),
            1..=4 => (0.08, 0.5),
            _ => (0.3, 0.35),
        };
        let (i, j) = (&bodies[a], &bodies[b]);
        let n = tangent.unwrap_or(axis);
        let (u, v) = (ra.cross(n), rb.cross(n));
        let left = Part::new(a, i, -n, -u);
        let right = Part::new(b, j, n, v);
        let force = (GRAVITY * i.mass()).dot(-n) + (GRAVITY * j.mass()).dot(n);
        let (rhs, min, max) = if tangent.is_some() {
            let velocity = (i.v.dot(-n) + i.spin.dot(-u)) + (j.v.dot(n) + j.spin.dot(v));
            // Friction uses the full reduced mass, even for sleeping dice.
            let limit =
                friction * GRAVITY.length() * if i.state == State::Fixed { 1. } else { 0.5 };
            (-velocity * B - DT * force, -limit, limit)
        } else {
            let g = n.dot(j.p + rb - i.p - ra);
            let e = 1. + restitution;
            let velocity = e * j.v.dot(n) - e * i.v.dot(n) + j.spin.dot(v) - i.spin.dot(u);
            (-g * A - velocity * B - DT * force, 0., 1e6)
        };
        let inv_c = 1.
            / (i.mass()
                + j.mass()
                + left.angular.dot(left.arm)
                + right.angular.dot(right.arm)
                + EPS);
        Self {
            left,
            right,
            rhs,
            inv_c,
            min,
            max,
            lambda: 0.,
        }
    }
    fn improve(&mut self, deltas: &mut [Delta]) -> f64 {
        let speed = self.left.velocity(deltas) + self.right.velocity(deltas);
        let mut step = self.inv_c * (self.rhs - speed - EPS * self.lambda);
        if self.lambda + step < self.min {
            step = self.min - self.lambda;
        } else if self.lambda + step > self.max {
            step = self.max - self.lambda;
        }
        self.lambda += step;
        self.left.apply(deltas, step);
        self.right.apply(deltas, step);
        step.abs()
    }
}

#[derive(Default)]
pub(super) struct Solver {
    equations: Vec<Equation>,
    deltas: Vec<Delta>,
}
impl Solver {
    pub fn solve(&mut self, bodies: &mut [Body], contacts: &[Contact]) {
        if contacts.is_empty() {
            return;
        }
        // Mark sleeping dice before waking any of them. A newly awakened
        // die must not wake a whole chain in this same pass.
        let mut wake = 0u64;
        for c in contacts {
            for (a, b) in [(c.a, c.b), (c.b, c.a)] {
                if bodies[a].sleeping()
                    && bodies[b].state == State::Awake
                    && bodies[b].speed2() >= SLEEP_SPEED_SQ * 2.
                {
                    wake |= 1 << a;
                }
            }
        }
        for (i, body) in bodies.iter_mut().enumerate() {
            if wake & (1 << i) != 0 {
                body.state = State::Awake;
            }
        }
        let equations = &mut self.equations;
        equations.clear();
        for c in contacts {
            for t in c.axis.tangents() {
                equations.push(Equation::new(bodies, c, Some(t)));
            }
        }
        for c in contacts {
            equations.push(Equation::new(bodies, c, None));
        }
        self.deltas.clear();
        self.deltas.resize(bodies.len(), Delta::default());
        for _ in 0..16 {
            let mut total = 0.;
            for e in &mut *equations {
                total += e.improve(&mut self.deltas);
            }
            if total * total < 1e-7 * 1e-7 {
                break;
            }
        }
        for (body, delta) in bodies.iter_mut().zip(&self.deltas) {
            body.v = body.v + delta.v;
            body.spin = body.spin + delta.spin;
        }
    }
}
