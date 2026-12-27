//! Use client mesh vertices for contact and the original client face order
//! for outcome lookup. Rapier may triangulate and reorder its convex hull.
use super::*;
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
pub(super) struct Mesh {
    pub vertices: Vec<Vector>,
    directions: Vec<Vector>,
    results: Vec<Option<usize>>,
}
impl Mesh {
    pub fn load(die: &Value, radius: f64) -> Result<Self> {
        let shape = die["shape"].as_u64().context("Missing die shape")? as usize;
        let custom = &die["custom"];
        let geometry = custom
            .get("geometry")
            .filter(|g| !g.is_null())
            .map(|v| serde_json::from_value::<Geometry>(v.clone()))
            .transpose()?;
        let g = geometry
            .as_ref()
            .or_else(|| STANDARD.get(&shape))
            .context("Unknown die shape")?;
        ensure!(
            (4..=64).contains(&g.vertices.len()) && (4..=64).contains(&g.faces.len()),
            "Invalid die mesh."
        );
        let mut vertices = g
            .vertices
            .iter()
            .map(|v| Vector::from_array(*v))
            .collect::<Vec<_>>();
        let center = vertices.iter().copied().sum::<Vector>() / vertices.len() as f64;
        let max = vertices
            .iter()
            .map(|&v| (v - center).length())
            .fold(0f64, f64::max);
        ensure!(
            max.is_finite() && max > 1e-8 && max < 100.,
            "Invalid die radius."
        );
        for v in &mut vertices {
            *v = (*v - center) * (radius / max)
        }
        let tip = shape == 4 && geometry.is_none();
        let landing = shape == 7 && geometry.is_none();
        let mut directions = Vec::new();
        if tip {
            directions.extend(vertices.iter().map(|v| v.normalize()));
        } else {
            for face in &g.faces {
                ensure!(
                    (3..=32).contains(&face.len()) && face.iter().all(|&i| i < vertices.len()),
                    "Invalid face"
                );
                let base = vertices[face[0]];
                let normal = (vertices[face[1]] - base)
                    .cross(vertices[face[2]] - base)
                    .try_normalize()
                    .context("Degenerate face")?;
                directions.push(if landing { -normal } else { normal });
            }
        }
        let faces = if let Some(raw) = custom.get("resultFaces").filter(|v| !v.is_null()) {
            serde_json::from_value::<Vec<usize>>(raw.clone())?
        } else if let Some(indexes) = &g.result_faces {
            indexes.clone()
        } else if shape == 7 {
            [4, 5]
                .into_iter()
                .flat_map(|n| {
                    g.faces
                        .iter()
                        .enumerate()
                        .filter_map(move |(i, f)| (f.len() == n).then_some(i))
                })
                .collect()
        } else {
            g.faces
                .iter()
                .enumerate()
                .filter_map(|(i, f)| (shape != 3 || f.len() == 4).then_some(i))
                .collect()
        };
        let len = die["labels"].as_array().map_or(shape, Vec::len);
        ensure!((1..=64).contains(&len), "Invalid die labels");
        let results = (0..directions.len())
            .map(|i| {
                if tip {
                    Some(i)
                } else {
                    faces.iter().position(|&f| f == i).map(|j| j % len)
                }
            })
            .collect();
        Ok(Self {
            vertices,
            directions,
            results,
        })
    }
    pub fn face(&self, q: &Rotation) -> Option<usize> {
        let mut best = None;
        let mut high = f64::NEG_INFINITY;
        for (i, direction) in self.directions.iter().enumerate() {
            let z = (*q * *direction).z;
            if z > high {
                high = z;
                best = self.results[i]
            }
        }
        if high < 0.985 { None } else { best }
    }
    pub fn collider(&self) -> Result<ColliderBuilder> {
        Ok(ColliderBuilder::convex_hull(&self.vertices)
            .context("Invalid die hull.")?
            .mass(1.)
            .friction(0.3)
            .restitution(0.35))
    }
}
