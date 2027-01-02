//! Native implementation of the physical tray in shared/src/dice-physics.ts.
//! This only supports the game's convex dice, walls and flat floor. Contact,
//! inertia and solver math are adapted from cannon-es 0.20.0 (see CANNON-LICENSE).
mod angles;
mod contacts;
mod geometry;
mod math;
mod solver;
#[cfg(test)]
mod tests;
use anyhow::{Context, Result, bail, ensure};
use geometry::Hull;
use math::*;
use serde_json::{Value, json};
use solver::{Body, Solver};
use std::time::{Duration, Instant};

const DT: f64 = 1. / 120.;
const UNSETTLED: &str = "The dice did not settle on numbered faces. Please roll again.";
struct Random(Option<u32>);
impl Random {
    fn unit(&mut self) -> Result<f64> {
        let value = if let Some(n) = &mut self.0 {
            *n = n.wrapping_mul(1664525).wrapping_add(1013904223);
            *n
        } else {
            getrandom::u32().map_err(|_| anyhow::anyhow!("Random source failed"))?
        };
        Ok(f64::from(value) / 4294967296.)
    }
    fn spin(&mut self, range: f64) -> Result<V> {
        let mut next = || self.unit().map(|u| (u - 0.5) * range);
        Ok(V(next()?, next()?, next()?))
    }
    fn launch(&mut self, x: f64, y: f64, inverse: V) -> Result<Body> {
        let p = V(x, y, 1.4 + self.unit()? * 1.2);
        let u = self.unit()?;
        let a = self.unit()? * std::f64::consts::TAU;
        let b = self.unit()? * std::f64::consts::TAU;
        let (sa, ca) = angles::launch_angle(a);
        let (sb, cb) = angles::launch_angle(b);
        let q = Q(
            (1. - u).sqrt() * sa,
            (1. - u).sqrt() * ca,
            u.sqrt() * sb,
            u.sqrt() * cb,
        );
        let v = V(
            9. + self.unit()? * 6.,
            (self.unit()? - 0.5) * 9.,
            1. + self.unit()? * 3.,
        );
        Ok(Body::launched(p, q, v, self.spin(28.)?, inverse))
    }
    fn kick(&mut self, body: &mut Body) -> Result<()> {
        let mut inward = |pos: f64| -> Result<f64> {
            let sign = if pos == 0. { 0. } else { pos.signum() };
            Ok(-sign * (2. + self.unit()? * 2.))
        };
        let impulse = V(inward(body.p.0)?, inward(body.p.1)?, 5. + self.unit()?);
        body.kick(impulse, self.spin(22.)?);
        Ok(())
    }
}

fn coordinate(n: f64) -> f64 {
    // Math.round breaks ties towards positive infinity. The wire format
    // also maps both signs of zero to the same number.
    let scaled = n * 100_000.;
    let lower = scaled.floor();
    let q = if scaled - lower >= 0.5 {
        lower + 1.
    } else {
        lower
    };
    if q == 0. { 0. } else { q / 100_000. }
}
fn record(dice: &[Body]) -> Vec<f64> {
    let mut frame = Vec::with_capacity(7 * dice.len());
    for d in dice {
        let V(x, y, z) = d.p;
        let Q(a, b, c, w) = d.q;
        frame.extend([x, y, z, a, b, c, w].map(coordinate));
    }
    frame
}

pub(super) fn simulate(data: &Value, seed: Option<u32>) -> Result<Value> {
    until(data, seed, Instant::now() + Duration::from_secs(15))
}

struct Tray {
    width: f64,
    height: f64,
}
impl Tray {
    fn in_bounds(&self, p: V) -> bool {
        p.0.abs() <= self.width / 2. + 0.01
            && p.1.abs() <= self.height / 2. + 0.01
            && (0.0..=10.).contains(&p.2)
    }
    fn contains(&self, mesh: &Hull, p: V, q: Q) -> bool {
        // Contacts can leave a small numerical overlap. Check the entire
        // solid in the rounded pose, using the replay contract tolerance.
        let tolerance = 0.025;
        self.in_bounds(p)
            && (q.norm_sq() - 1.).abs() < 0.0001
            && mesh.vertices.iter().all(|&v| {
                let corner = p + q.rotate(v);
                corner.0.abs() <= self.width / 2. + tolerance
                    && corner.1.abs() <= self.height / 2. + tolerance
                    && corner.2 >= -tolerance
                    && corner.2 < 10.
            })
    }
}

fn until(data: &Value, seed: Option<u32>, deadline: Instant) -> Result<Value> {
    let dice = data["dice"].as_array().context("Missing dice")?;
    let n = dice.len();
    let fixed = &data["fixed"];
    let held = fixed["dice"].as_array().map_or(&[][..], Vec::as_slice);
    ensure!(
        n > 0 && n + held.len() <= 40,
        "A physical throw needs 1–40 dice."
    );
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
    let tray = Tray { width, height };
    let mut draws = Random(seed);
    let mut bodies = vec![Body::fixed(ZERO, IDENTITY)];
    let mut hulls = Vec::new();
    let (x, y) = (width / 2., height / 2.);
    for (dx, dy, sx, sy) in [
        (-x - 0.25, 0., 0.25, y + 1.),
        (x + 0.25, 0., 0.25, y + 1.),
        (0., -y - 0.25, x + 1., 0.25),
        (0., y + 0.25, x + 1., 0.25),
    ] {
        bodies.push(Body::fixed(V(dx, dy, 5.), IDENTITY));
        hulls.push(Hull::wall(sx, sy));
    }
    for item in held {
        let (mesh, _) = Hull::die(&item["die"], radius)?;
        let [x, y, z, a, b, c, d] = serde_json::from_value::<[f64; 7]>(item["pose"].clone())?;
        let q = Q(a, b, c, d);
        ensure!(tray.contains(&mesh, V(x, y, z), q), "Invalid held die pose");
        bodies.push(Body::fixed(V(x, y, z), q));
        hulls.push(mesh);
    }
    let moving = bodies.len();
    let columns = (n as f64).sqrt().ceil() as usize;
    let rows = n.div_ceil(columns);
    let mut readers = Vec::new();
    for (i, die) in dice.iter().enumerate() {
        let (mesh, reader) = Hull::die(die, radius)?;
        let x = -width / 2. + radius * 1.6 + (i % columns) as f64 * radius * 2.2;
        let y = -height / 2. + ((i / columns) as f64 + 0.5) * height / rows as f64;
        let inverse = mesh.inverse_inertia();
        ensure!(inverse.square().is_finite(), "Invalid die inertia.");
        bodies.push(draws.launch(x, y, inverse)?);
        hulls.push(mesh);
        readers.push(reader);
    }
    let mut time = 0.;
    let mut frames = vec![record(&bodies[moving..])];
    let mut solver = Solver::default();
    let mut contacts = Vec::new();
    let mut kicks = vec![0; n];
    let mut cocked_time = vec![0.; n];
    for step in 1..=2400 {
        ensure!(
            Instant::now() < deadline,
            "The physical throw timed out. Please roll again."
        );
        contacts::detect(&bodies, &hulls, moving, &mut contacts, deadline)?;
        solver.solve(&mut bodies, &contacts);
        let dice = &mut bodies[moving..];
        for (i, die) in dice.iter_mut().enumerate() {
            die.advance(time);
            ensure!(
                tray.in_bounds(die.p) && die.q.norm_sq().is_finite(),
                "{UNSETTLED}"
            );
            let cocked = readers[i].face(die.q).is_none();
            cocked_time[i] = if cocked && die.slow() {
                cocked_time[i] + DT
            } else {
                0.
            };
            if cocked && (die.sleeping() || cocked_time[i] > 0.75) && kicks[i] < 6 {
                cocked_time[i] = 0.;
                draws.kick(die)?;
                kicks[i] += 1;
            }
        }
        time += DT;
        let settled = dice.iter().all(Body::sleeping);
        if step % 4 == 0 || settled {
            frames.push(record(dice));
        }
        if settled {
            let mut faces = Vec::with_capacity(n);
            let last = frames.last_mut().context(UNSETTLED)?;
            for (i, pose) in last.as_chunks_mut::<7>().0.iter_mut().enumerate() {
                let [x, y, z, a, b, c, d] = *pose;
                let mut q = Q(a, b, c, d);
                let face = readers[i].face(dice[i].q).context(UNSETTLED)?;
                // At the 0.985 threshold, five decimals can turn a legal
                // landing into a cocked die. Preserve the actual rotation
                // for that final sample only. The client normalizes it.
                let readable = |rotation: Q| {
                    readers[i].face(rotation) == Some(face)
                        && readers[i].face(rotation.normalized()) == Some(face)
                };
                if !readable(q) {
                    q = dice[i].q;
                    ensure!(readable(q), "{UNSETTLED}");
                    pose[3..].copy_from_slice(&[q.0, q.1, q.2, q.3]);
                }
                ensure!(
                    tray.contains(&hulls[moving + i - 1], V(x, y, z), q),
                    "{UNSETTLED}"
                );
                faces.push(face);
            }
            return Ok(
                json!({"faces":faces,"replay":{"width":width,"height":height,"radius":radius,"stepMs":1000./30.,"frames":frames}}),
            );
        }
    }
    bail!(UNSETTLED)
}
