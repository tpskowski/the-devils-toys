//! Admission rules for authored dice. Keep face indices stable so saved
//! mappings and replays refer to the same polygon in both clients.
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
type Point = [f64; 3];
fn sub(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}
fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
#[derive(Deserialize)]
struct Geometry {
    vertices: Vec<Point>,
    faces: Vec<Vec<usize>>,
}
impl Geometry {
    fn normals(&self) -> Result<Vec<Point>> {
        let v = &self.vertices;
        ensure!(
            (4..=64).contains(&v.len()) && (4..=64).contains(&self.faces.len()),
            "Dice geometry needs 4–64 vertices and faces."
        );
        for (i, point) in v.iter().enumerate() {
            ensure!(
                point.iter().all(|x| x.is_finite() && x.abs() <= 10.),
                "Dice vertices must be finite coordinates between -10 and 10."
            );
            ensure!(!v[..i].contains(point), "Dice vertices must be distinct.");
        }
        let mut edges = HashSet::new();
        let mut used = HashSet::new();
        let mut normals = vec![];
        for f in &self.faces {
            ensure!(
                (3..=32).contains(&f.len())
                    && f.iter()
                        .enumerate()
                        .all(|(i, x)| *x < v.len() && !f[..i].contains(x)),
                "Invalid dice face indices."
            );
            let origin = v[f[0]];
            let n = cross(sub(v[f[1]], origin), sub(v[f[2]], origin));
            let length = n[0].hypot(n[1]).hypot(n[2]);
            ensure!(length >= 1e-6, "A dice face is degenerate.");
            let normal = n.map(|x| x / length);
            let distance = |p: Point| dot(normal, sub(p, origin));
            ensure!(
                f.iter().all(|i| distance(v[*i]).abs() <= 1e-5),
                "Dice faces must be planar."
            );
            ensure!(
                v.iter().all(|x| distance(*x) <= 1e-5),
                "Dice faces must point outward around a convex solid."
            );
            ensure!(
                v.iter().any(|x| distance(*x) < -1e-5),
                "Dice geometry must enclose a volume."
            );
            for i in 0..f.len() {
                let (a, b, c) = (f[i], f[(i + 1) % f.len()], f[(i + 2) % f.len()]);
                ensure!(
                    dot(cross(sub(v[b], v[a]), sub(v[c], v[b])), normal) > 1e-7,
                    "Dice faces must be convex polygons in winding order."
                );
                used.insert(a);
                ensure!(
                    edges.insert((a, b)),
                    "Dice geometry has duplicate directed edges."
                );
            }
            normals.push(normal);
        }
        ensure!(
            used.len() == v.len()
                && edges.iter().all(|(a, b)| edges.contains(&(*b, *a)))
                && v.len() + self.faces.len() == 2 + edges.len() / 2,
            "Dice geometry must be a closed connected solid."
        );
        Ok(normals)
    }
}
pub(super) fn check(die: &Value) -> Result<()> {
    let values = die["values"].as_array().context("Missing die values")?;
    ensure!(
        die["shape"].is_number() != die["geometry"].is_object(),
        "Choose one built-in shape or a custom geometry."
    );
    if let Some(shape) = die["shape"].as_u64() {
        ensure!(
            die.get("resultFaces").is_none() && values.len() == shape as usize,
            "A template needs one numeric value per outcome and no resultFaces."
        );
        return Ok(());
    }
    let mesh: Geometry = serde_json::from_value(die["geometry"].clone())?;
    let normals = mesh.normals()?;
    let indices = die["resultFaces"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_u64().map(|n| n as usize))
        .collect::<Vec<_>>();
    ensure!(
        indices.len() == values.len()
            && indices
                .iter()
                .enumerate()
                .all(|(i, x)| *x < normals.len() && !indices[..i].contains(x)),
        "Map each numeric outcome to a distinct result face."
    );
    for index in indices {
        ensure!(
            normals
                .iter()
                .any(|other| dot(normals[index], *other) < -0.99999),
            "Each custom result face needs a parallel opposite face for a stable face-up landing."
        );
    }
    Ok(())
}
