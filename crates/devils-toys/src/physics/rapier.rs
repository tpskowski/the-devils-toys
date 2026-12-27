//! Experimental alternative to Cannon. Work in Z-up tray coordinates at
//! 120 Hz, recording the launch and one seven-number pose per die at 30 Hz.
mod mesh;
use anyhow::{Context, Result, bail, ensure};
use mesh::Mesh;
use rapier3d_f64::prelude::*;
use serde_json::{Value, json};
use std::time::{Duration, Instant};

const DT: f64 = 1. / 120.;
const UNSETTLED: &str = "The dice did not settle on numbered faces. Please roll again.";
struct Random(Option<u32>);
impl Random {
    fn unit(&mut self) -> Result<f64> {
        let v = if let Some(n) = &mut self.0 {
            *n = n.wrapping_mul(1664525).wrapping_add(1013904223);
            *n
        } else {
            getrandom::u32().map_err(|_| anyhow::anyhow!("Random source failed"))?
        };
        Ok(f64::from(v) / 4294967296.)
    }
    fn ranged(&mut self, a: f64, b: f64) -> Result<f64> {
        Ok(a + self.unit()? * (b - a))
    }
    fn spin(&mut self, max: f64) -> Result<Vector> {
        Ok(Vector::new(
            self.ranged(-max, max)?,
            self.ranged(-max, max)?,
            self.ranged(-max, max)?,
        ))
    }
    fn rotation(&mut self) -> Result<Rotation> {
        let u = self.unit()?;
        // Match Rapier's enhanced-determinism math. The host C library's
        // sin/cos can vary by one ulp, enough to change a later collision.
        let (s1, c1) = libm::sincos(self.unit()? * std::f64::consts::TAU);
        let (s2, c2) = libm::sincos(self.unit()? * std::f64::consts::TAU);
        let (a, b) = ((1. - u).sqrt(), u.sqrt());
        Ok(Rotation::from_xyzw(a * s1, a * c1, b * s2, b * c2))
    }
}
struct Tray {
    width: f64,
    height: f64,
    radius: f64,
}
impl Tray {
    fn new(n: usize, fixed: &Value) -> Result<Self> {
        let width = fixed["width"]
            .as_f64()
            .unwrap_or_else(|| 12f64.max((n as f64).sqrt() * 3.2));
        let height = fixed["height"].as_f64().unwrap_or(width * 0.72);
        let radius = fixed["radius"].as_f64().unwrap_or(0.55);
        ensure!(
            (0.1..=2.).contains(&radius)
                && (4. * radius..=100.).contains(&width)
                && (4. * radius..=100.).contains(&height),
            "Invalid tray"
        );
        Ok(Self {
            width,
            height,
            radius,
        })
    }
    fn world(&self) -> PhysicsWorld {
        let mut world = PhysicsWorld::new();
        world.gravity = Vector::new(0., 0., -22.);
        world.integration_parameters.dt = DT;
        world.integration_parameters.num_solver_iterations = 8;
        world.integration_parameters.max_ccd_substeps = 2;
        let (x, y) = (self.width / 2., self.height / 2.);
        world.insert_collider(
            ColliderBuilder::cuboid(x + 1., y + 1., 0.25)
                .translation(Vector::new(0., 0., -0.25))
                .friction(0.8)
                .restitution(0.41),
            None,
        );
        for (dx, dy, sx, sy) in [
            (-x - 0.25, 0., 0.25, y + 1.),
            (x + 0.25, 0., 0.25, y + 1.),
            (0., -y - 0.25, x + 1., 0.25),
            (0., y + 0.25, x + 1., 0.25),
        ] {
            world.insert_collider(
                ColliderBuilder::cuboid(sx, sy, 5.)
                    .translation(Vector::new(dx, dy, 5.))
                    .friction(0.08)
                    .friction_combine_rule(CoefficientCombineRule::Min)
                    .restitution(0.65),
                None,
            );
        }
        world
    }
    fn contains(&self, mesh: &Mesh, p: Vector, q: Rotation) -> bool {
        let epsilon = 0.015;
        mesh.vertices.iter().all(|&v| {
            let point = p + q * v;
            point.x.abs() <= self.width / 2. + epsilon
                && point.y.abs() <= self.height / 2. + epsilon
                && point.z >= -epsilon
                && point.z < 10.
        })
    }
}
struct Die {
    mesh: Mesh,
    body: RigidBodyHandle,
    kicks: u8,
    cocked: u16,
}
fn coordinate(value: f64) -> f64 {
    // JSON.stringify emits 0 for either sign of zero. Keep poses stable
    // across the browser's parse/save cycle even when rounding a small negative.
    let q = (value * 100_000.).round();
    if q == 0. { 0. } else { q / 100_000. }
}

#[test]
fn poses_round_trip_through_json_numbers() {
    assert_eq!(coordinate(-0.000001).to_bits(), 0f64.to_bits());
    assert_eq!(coordinate(-0.000009), -0.00001);
    assert_eq!(coordinate(0.000009), 0.00001);
}

fn record(world: &PhysicsWorld, dice: &[Die]) -> Vec<f64> {
    let mut pose = Vec::with_capacity(7 * dice.len());
    for die in dice {
        let body = &world.bodies[die.body];
        pose.extend(
            body.translation()
                .to_array()
                .into_iter()
                .chain(body.rotation().to_array())
                .map(coordinate),
        );
    }
    pose
}
fn rotation(p: &[f64]) -> Rotation {
    Rotation::from_xyzw(p[3], p[4], p[5], p[6]).normalize()
}
pub(super) fn simulate(data: &Value, seed: Option<u32>) -> Result<Value> {
    let deadline = Instant::now() + Duration::from_secs(15);
    let dice = data["dice"].as_array().context("Missing dice")?;
    let n = dice.len();
    let held = data["fixed"]["dice"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    ensure!(
        n > 0 && n + held.len() <= 40,
        "A physical throw needs 1–40 dice."
    );
    let tray = Tray::new(n, &data["fixed"])?;
    let mut rng = Random(seed);
    let mut world = tray.world();
    let mut fixed = Vec::new();
    for item in held {
        let mesh = Mesh::load(&item["die"], tray.radius)?;
        let value = serde_json::from_value::<[f64; 7]>(item["pose"].clone())?;
        let p = Vector::new(value[0], value[1], value[2]);
        let q = rotation(&value);
        ensure!(
            q.is_finite() && tray.contains(&mesh, p, q),
            "Invalid held die pose"
        );
        world.insert(
            RigidBodyBuilder::fixed().pose(Pose::from_parts(p, q)),
            mesh.collider()?,
        );
        fixed.push(p);
    }
    let columns = (n as f64).sqrt().ceil() as usize;
    let rows = n.div_ceil(columns);
    let mut moving = Vec::with_capacity(n);
    for (i, die) in dice.iter().enumerate() {
        let mesh = Mesh::load(die, tray.radius)?;
        let mut start = Vector::new(
            -tray.width / 2. + tray.radius * 1.6 + (i % columns) as f64 * tray.radius * 2.2,
            -tray.height / 2. + ((i / columns) as f64 + 0.5) * tray.height / rows as f64,
            rng.ranged(1.4, 2.6)?,
        );
        for pos in &fixed {
            if (start - *pos).length() < 2.05 * tray.radius {
                start.z = start.z.max(pos.z + 2.05 * tray.radius);
            }
        }
        let pose = Pose::from_parts(start, rng.rotation()?);
        let velocity = Vector::new(
            rng.ranged(9., 15.)?,
            rng.ranged(-4.5, 4.5)?,
            rng.ranged(1., 4.)?,
        );
        let (body, _) = world.insert(
            RigidBodyBuilder::dynamic()
                .pose(pose)
                .linvel(velocity)
                .angvel(rng.spin(14.)?)
                .linear_damping(0.2)
                .angular_damping(0.6)
                .ccd_enabled(true),
            mesh.collider()?,
        );
        let sleep = world.bodies[body].activation_mut();
        sleep.normalized_linear_threshold = 0.20;
        sleep.angular_threshold = 0.35;
        sleep.time_until_sleep = 0.25;
        moving.push(Die {
            body,
            mesh,
            kicks: 0,
            cocked: 0,
        });
    }
    let mut frames = vec![record(&world, &moving)];

    for step in 1..=2400 {
        if step % 8 == 0 && Instant::now() >= deadline {
            bail!("The physical throw timed out. Please roll again.")
        }
        world.step();
        let mut sleeping = true;
        for die in &mut moving {
            let body = &mut world.bodies[die.body];
            let p = body.translation();
            if !p.is_finite() || p.z > 10. || p.z < -0.1 {
                bail!(UNSETTLED)
            }
            let invalid = die.mesh.face(body.rotation()).is_none();
            die.cocked = if invalid && body.linvel().length() < 0.6 && body.angvel().length() < 3. {
                die.cocked + 1
            } else {
                0
            };
            if invalid && (body.is_sleeping() || die.cocked > 90) && die.kicks < 6 {
                die.cocked = 0;
                let impulse = Vector::new(
                    -p.x.signum() * rng.ranged(2., 4.)?,
                    -p.y.signum() * rng.ranged(2., 4.)?,
                    rng.ranged(5., 6.)?,
                );
                body.apply_impulse(impulse, true);
                body.set_angvel(rng.spin(11.)?, true);
                die.kicks += 1;
            }
            sleeping &= body.is_sleeping();
        }
        if step % 4 == 0 || sleeping {
            frames.push(record(&world, &moving));
        }
        if sleeping {
            // Read the same rounded values the browser will receive. Do not
            // report a face from an earlier, higher precision orientation.
            let last = frames.last().context(UNSETTLED)?;
            let mut faces = Vec::with_capacity(n);
            for (die, p) in moving.iter().zip(last.as_chunks::<7>().0) {
                let q = rotation(p);
                let at = Vector::new(p[0], p[1], p[2]);
                ensure!(tray.contains(&die.mesh, at, q), "{UNSETTLED}");
                faces.push(die.mesh.face(&q).context(UNSETTLED)?)
            }
            return Ok(
                json!({"faces":faces,"replay":{"width":tray.width,"height":tray.height,"radius":tray.radius,"stepMs":1000./30.,"frames":frames}}),
            );
        }
    }
    bail!(UNSETTLED)
}
