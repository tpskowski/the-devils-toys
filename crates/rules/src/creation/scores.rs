use super::*;
pub fn assignment(step: &Value, values: &Value) -> Value {
    let mut out = json!({});
    for (i, field) in list(&step["scores"]).iter().enumerate() {
        if let Some(value) = values.get(i) {
            out[text(&field["currentKey"])] = value.clone();
            if let Some(key) = field["maximumKey"].as_str() {
                out[key] = value.clone()
            }
        }
    }
    out
}
fn multiset(a: &[Value], b: &[Value]) -> bool {
    let sorted = |v: &[Value]| {
        let mut values = v.iter().map(|n| n.as_i64()).collect::<Vec<_>>();
        values.sort_unstable();
        values
    };
    sorted(a) == sorted(b)
}
/// At each mismatch at least one transposition must involve the first
/// misplaced item. Try all copies of its required value, never move an
/// already correct copy. This keeps duplicate arrays small.
fn reachable(a: &mut [Value], b: &[Value], left: usize) -> bool {
    let Some(i) = a.iter().zip(b).position(|(v, w)| v != w) else {
        return true;
    };
    if left == 0 || a.iter().zip(b).filter(|(v, w)| v != w).count() > left.saturating_mul(2) {
        return false;
    }
    for j in i + 1..a.len() {
        if a[j] != b[i] || a[j] == b[j] {
            continue;
        }
        a.swap(i, j);
        let ok = reachable(a, b, left - 1);
        a.swap(i, j);
        if ok {
            return true;
        }
    }
    false
}
pub fn validate(step: &Value, source: &str, rolled: &Value, assigned: &Value) -> Result<()> {
    let (assigned, rolled) = (list(assigned), list(rolled));
    ensure!(
        assigned
            .iter()
            .all(|v| v.as_f64().is_some_and(|n| n.fract() == 0.)),
        "An assigned score must be a whole number."
    );
    let n = assigned.len();
    if source == "array" {
        let array = step["array"]["values"]
            .as_array()
            .context("This step has no array of numbers to take; roll its dice instead.")?;
        ensure!(
            n == array.len(),
            "This step assigns {} values, and {n} came back.",
            array.len()
        );
        ensure!(
            multiset(assigned, array),
            "An array assignment uses each of {} exactly once.",
            array.iter().map(render).collect::<Vec<_>>().join(", ")
        );
        return Ok(());
    }
    let rearrange = &step["rearrange"];
    ensure!(
        rearrange.is_object(),
        "This step's scores are placed in the order they were rolled."
    );
    ensure!(
        n == rolled.len(),
        "This step rolled {} scores, and {n} came back.",
        rolled.len()
    );
    let count = rearrange["count"].as_u64().unwrap_or(0) as usize;
    if rearrange["kind"] == "substitute" {
        let value = &rearrange["value"];
        let changed = assigned
            .iter()
            .zip(rolled)
            .filter(|(a, b)| a != b)
            .map(|(a, _)| a)
            .collect::<Vec<_>>();
        ensure!(
            changed.iter().all(|v| *v == value),
            "A substitution replaces a rolled score with {value} and leaves the rest where they fell."
        );
        ensure!(
            changed.len() <= count,
            "At most {count} of the rolled scores may be replaced with {value}."
        );
    } else {
        ensure!(
            multiset(assigned, rolled),
            "An assignment uses each of the rolled numbers exactly once."
        );
        // Preserve the original large-array policy, where only the
        // multiset is checked for groups over eight with >2 swaps.
        ensure!(
            count >= n.saturating_sub(1)
                || count > 2 && n > 8
                || reachable(&mut rolled.to_vec(), assigned, count),
            "That rearrangement takes more than {count} swaps."
        );
    }
    Ok(())
}
