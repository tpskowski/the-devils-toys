//! Contact generation for the plane, four tray walls and convex dice.
//! Based on cannon-es 0.20.0 (MIT, see CANNON-LICENSE). Body, face, edge
//! and clipping order all affect the iterative solver. Keep them stable.
use super::{Body, geometry::Hull, math::*};
use anyhow::{Result, ensure};
use std::time::Instant;

pub(super) struct Contact {
    pub a: usize,
    pub b: usize,
    pub ra: V,
    pub rb: V,
    pub axis: V,
}

struct Placed<'a> {
    index: usize,
    hull: &'a Hull,
    p: V,
    q: Q,
}

impl Placed<'_> {
    fn project(&self, axis: V) -> (f64, f64) {
        let inverse = self.q.conjugate();
        let direction = inverse.rotate(axis);
        let offset = inverse.rotate(-self.p).dot(direction);
        let mut min = f64::INFINITY;
        let mut max = f64::NEG_INFINITY;
        for &vertex in &self.hull.vertices {
            let d = vertex.dot(direction);
            if d < min {
                min = d;
            }
            if d > max {
                max = d;
            }
        }
        (min - offset, max - offset)
    }
    /// The separating axis test returns immediately for disjoint hulls.
    /// Otherwise choose the smallest overlap, using the first axis on ties.
    fn separating_axis(&self, b: &Placed) -> Option<V> {
        let mut smallest = f64::INFINITY;
        let mut normal = ZERO;
        let mut consider = |axis: V| {
            let (lo, hi) = self.project(axis);
            let (other_lo, other_hi) = b.project(axis);
            if hi < other_lo || other_hi < lo {
                return None;
            }
            let depth = (hi - other_lo).min(other_hi - lo);
            if depth < smallest {
                smallest = depth;
                normal = axis;
            }
            Some(())
        };
        for body in [self, b] {
            for &axis in body.hull.axes() {
                consider(body.q.rotate(axis))?;
            }
        }
        for &edge in &self.hull.edges {
            let a = self.q.rotate(edge);
            for &second in &b.hull.edges {
                let axis = a.cross(b.q.rotate(second));
                if !axis.near_zero(1e-6) {
                    consider(axis.unit())?;
                }
            }
        }
        Some(if (b.p - self.p).dot(normal) > 0. {
            -normal
        } else {
            normal
        })
    }
    fn facing(&self, axis: V) -> usize {
        let mut best = 0;
        let mut score = f64::NEG_INFINITY;
        for (i, &normal) in self.hull.normals.iter().enumerate() {
            let d = self.q.rotate(normal).dot(axis);
            if d > score {
                score = d;
                best = i;
            }
        }
        best
    }
    fn plane(&self, i: usize) -> (V, f64) {
        let local = self.hull.normals[i];
        let normal = self.q.rotate(local);
        let offset = -local.dot(self.hull.vertices[self.hull.faces[i][0]]) - normal.dot(self.p);
        (normal, offset)
    }
    /// Reproduce the two translations in the shape-to-body conversion.
    /// Algebraically redundant translations still affect double rounding.
    fn relative(&self, point: V) -> V {
        (point - self.p) + self.p - self.p
    }
    fn collide(&self, b: &Placed, contacts: &mut Vec<Contact>) -> Result<()> {
        let Some(axis) = self.separating_axis(b) else {
            return Ok(());
        };
        let face = self.facing(-axis);
        let polygon = &self.hull.faces[face];
        let mut points = b.hull.faces[b.facing(axis)]
            .iter()
            .map(|&i| b.p + b.q.rotate(b.hull.vertices[i]))
            .collect::<Vec<_>>();
        let mut output = Vec::new();
        // The reference uses the first N faces sharing any vertex in
        // mesh order, where N is the size of the reference polygon.
        let adjacent = self
            .hull
            .faces
            .iter()
            .enumerate()
            .filter(|(i, f)| *i != face && f.iter().any(|v| polygon.contains(v)));
        for (i, _) in adjacent.take(polygon.len()) {
            if points.len() < 2 {
                return Ok(());
            }
            let (normal, offset) = self.plane(i);
            let mut first = points[points.len() - 1];
            let mut start = normal.dot(first) + offset;
            output.clear();
            for &last in &points {
                let end = normal.dot(last) + offset;
                if (start < 0.) != (end < 0.) {
                    output.push(first + (last - first) * (start / (start - end)));
                }
                if end < 0. {
                    output.push(last);
                }
                first = last;
                start = end;
            }
            // Clipping a convex polygon adds at most one vertex per plane.
            // Both authored faces have at most 32 vertices. Bound malformed
            // fixture input too, before another clipping pass can grow it.
            ensure!(output.len() <= 64, "Invalid die polygon.");
            std::mem::swap(&mut output, &mut points);
        }
        let (normal, offset) = self.plane(face);
        for point in points {
            let depth = (normal.dot(point) + offset).max(-100.);
            if depth <= 1e-6 {
                contacts.push(Contact {
                    a: self.index,
                    b: b.index,
                    ra: self.relative(point + (-normal) * depth),
                    rb: b.relative(point),
                    axis: -axis,
                });
            }
        }
        Ok(())
    }
    fn floor(&self, contacts: &mut Vec<Contact>) {
        if self.p.2 > self.hull.radius + 1e-6 {
            return;
        }
        for &vertex in &self.hull.vertices {
            let p = self.p + self.q.rotate(vertex);
            if p.2 <= 0. {
                contacts.push(Contact {
                    a: 0,
                    b: self.index,
                    ra: V(p.0, p.1, 0.),
                    rb: self.relative(p),
                    axis: Z,
                });
            }
        }
    }
}

/// Body zero is the infinite floor. All other bodies have one convex hull.
pub(super) fn detect(
    bodies: &[Body],
    hulls: &[Hull],
    moving: usize,
    out: &mut Vec<Contact>,
    deadline: Instant,
) -> Result<()> {
    out.clear();
    let placed = |i: usize| Placed {
        index: i,
        hull: &hulls[i - 1],
        p: bodies[i].p,
        q: bodies[i].q,
    };
    for i in moving..bodies.len() {
        let active = bodies[i].active();
        let b = placed(i);
        if active {
            b.floor(out);
        }
        for (j, body) in bodies.iter().enumerate().take(i).skip(1) {
            if !active && !body.active() {
                continue;
            }
            let a = placed(j);
            let sum = a.hull.radius + b.hull.radius;
            if (b.p - a.p).square() < sum * sum {
                ensure!(
                    Instant::now() < deadline,
                    "The physical throw timed out. Please roll again."
                );
                a.collide(&b, out)?;
            }
        }
    }
    Ok(())
}
