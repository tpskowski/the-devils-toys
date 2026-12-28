//! Prepare a collider and the separate face reader used to interpret it.
//! Contact geometry follows cannon-es 0.20.0 (MIT, see CANNON-LICENSE).
use super::math::*;
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::{collections::HashMap, sync::LazyLock};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Geometry {
    vertices: Vec<[f64; 3]>,
    faces: Vec<Vec<usize>>,
    result_faces: Option<Vec<usize>>,
}
static STANDARD: LazyLock<HashMap<usize, Geometry>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/DICE_MESHES")))
        .expect("build-time dice meshes")
});

pub(super) struct Reader(Vec<(V, Option<usize>)>);
impl Reader {
    pub fn face(&self, rotation: Q) -> Option<usize> {
        let mut best = None;
        let mut high = f64::NEG_INFINITY;
        for &(direction, face) in &self.0 {
            let z = rotation.rotate(direction).2;
            if z > high {
                high = z;
                best = face;
            }
        }
        if high < 0.985 { None } else { best }
    }
}
pub(super) struct Hull {
    pub vertices: Vec<V>,
    pub faces: Vec<Vec<usize>>,
    pub normals: Vec<V>,
    pub edges: Vec<V>,
    pub radius: f64,
    pub wall: bool,
}
impl Hull {
    pub fn die(die: &Value, radius: f64) -> Result<(Self, Reader)> {
        let shape = die["shape"].as_u64().context("Missing die shape")? as usize;
        let custom = &die["custom"];
        let supplied = custom
            .get("geometry")
            .filter(|g| !g.is_null())
            .map(|g| serde_json::from_value::<Geometry>(g.clone()))
            .transpose()?;
        let geometry = supplied
            .as_ref()
            .or_else(|| STANDARD.get(&shape))
            .context("Unknown die shape")?;
        let faces = &geometry.faces;
        let count = geometry.vertices.len();
        ensure!(
            (4..=64).contains(&count) && (4..=64).contains(&faces.len()),
            "Invalid die mesh."
        );
        ensure!(
            faces
                .iter()
                .all(|f| (3..=32).contains(&f.len()) && f.iter().all(|&i| i < count)),
            "Invalid die face."
        );
        // For a closed convex mesh there are V + F - 2 undirected
        // edges, each represented twice in the ordered face loops.
        ensure!(
            faces.iter().map(Vec::len).sum::<usize>() == 2 * (count + faces.len() - 2),
            "Invalid die edges."
        );
        let mut vertices = geometry
            .vertices
            .iter()
            .map(|&[x, y, z]| V(x, y, z))
            .collect::<Vec<_>>();
        // Normalize in the order used by shared/src/dice-physics.ts, then
        // apply the tray radius. Do not combine the two scaling operations.
        let V(x, y, z) = vertices.iter().copied().fold(ZERO, |a, b| a + b);
        let n = count as f64;
        let center = V(x / n, y / n, z / n);
        let max = vertices
            .iter()
            .map(|&v| (v - center).hypot())
            .fold(0., f64::max);
        ensure!(
            max.is_finite() && (1e-8..100.).contains(&max),
            "Invalid die radius."
        );
        for v in &mut vertices {
            let V(x, y, z) = *v - center;
            *v = V(x / max, y / max, z / max);
        }
        let tip = shape == 4 && supplied.is_none();
        let landing = shape == 7 && supplied.is_none();
        let labels = die["labels"].as_array().map_or(shape, Vec::len);
        ensure!((1..=64).contains(&labels), "Invalid die labels.");
        let order = if let Some(raw) = custom.get("resultFaces").filter(|v| !v.is_null()) {
            serde_json::from_value::<Vec<usize>>(raw.clone())?
        } else if let Some(indexes) = &geometry.result_faces {
            indexes.clone()
        } else if shape == 7 {
            [4, 5]
                .into_iter()
                .flat_map(|n| {
                    faces
                        .iter()
                        .enumerate()
                        .filter_map(move |(i, f)| (f.len() == n).then_some(i))
                })
                .collect()
        } else {
            faces
                .iter()
                .enumerate()
                .filter_map(|(i, f)| (shape != 3 || f.len() == 4).then_some(i))
                .collect()
        };
        ensure!(
            !order.is_empty()
                && order.len() <= faces.len()
                && order.iter().all(|&i| i < faces.len()),
            "Invalid die results."
        );
        let mut reader = Vec::new();
        if tip {
            for (i, &v) in vertices.iter().enumerate() {
                reader.push((v * (1. / v.hypot()), Some(i)));
            }
        } else {
            for (i, f) in faces.iter().enumerate() {
                let base = vertices[f[0]];
                let axis = (vertices[f[1]] - base).cross(vertices[f[2]] - base);
                let len = axis.hypot();
                ensure!(len.is_finite() && len > 0., "Degenerate die face.");
                let dir = axis * ((if landing { -1. } else { 1. }) / len);
                let result = order
                    .iter()
                    .position(|&index| index == i)
                    .map(|j| j % labels);
                reader.push((dir, result));
            }
        }
        for v in &mut vertices {
            *v = *v * radius;
        }
        Ok((Self::new(vertices, faces.clone(), false), Reader(reader)))
    }
    pub fn wall(x: f64, y: f64) -> Self {
        // The order of faces and vertices breaks ties between contact planes.
        let mut vertices = vec![];
        for z in [-5., 5.] {
            vertices.extend([V(-x, -y, z), V(x, -y, z), V(x, y, z), V(-x, y, z)]);
        }
        let faces = [
            [3, 2, 1, 0],
            [4, 5, 6, 7],
            [5, 4, 0, 1],
            [2, 3, 7, 6],
            [0, 4, 7, 3],
            [1, 2, 6, 5],
        ];
        Self::new(vertices, faces.map(Vec::from).into(), true)
    }
    fn new(vertices: Vec<V>, faces: Vec<Vec<usize>>, wall: bool) -> Self {
        let mut normals = Vec::new();
        let mut edges = Vec::<V>::new();
        for face in &faces {
            let (a, b, c) = (vertices[face[0]], vertices[face[1]], vertices[face[2]]);
            normals.push(-(c - b).cross(b - a).unit());
            for i in 0..face.len() {
                let edge = (vertices[face[i]] - vertices[face[(i + 1) % face.len()]]).unit();
                if !edges.iter().any(|&e| (e - edge).near_zero(1e-6)) {
                    edges.push(edge);
                }
            }
        }
        let radius = vertices
            .iter()
            .map(|v| v.square())
            .fold(0., f64::max)
            .sqrt();
        Self {
            vertices,
            faces,
            normals,
            edges,
            radius,
            wall,
        }
    }
    /// Cannon initializes the mass properties from the axis-aligned box
    /// *before* setting the launch rotation. The first step uses this frame.
    pub fn inverse_inertia(&self) -> V {
        let extent = |axis: V| {
            let coordinates = self.vertices.iter().map(|v| axis.dot(*v));
            coordinates.clone().fold(f64::NEG_INFINITY, f64::max)
                - coordinates.fold(f64::INFINITY, f64::min)
        };
        let (x, y, z) = (extent(X), extent(Y), extent(Z));
        let inv = |a: f64, b: f64| 1. / ((1. / 12.) * (a * a + b * b));
        V(inv(y, z), inv(x, z), inv(y, x))
    }
    pub fn axes(&self) -> &[V] {
        if self.wall { &[Z, Y, X] } else { &self.normals }
    }
}
