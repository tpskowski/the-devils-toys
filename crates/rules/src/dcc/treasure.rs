//! Separate coins from handwritten notes without spending the tail of a
//! malformed thousands group. Keep punctuation within an unparsed note.
use super::*;
fn parts(s: &str) -> Vec<(&str, &str)> {
    let mut out = vec![];
    let mut sep = "";
    let mut start = 0;
    for (i, c) in s.match_indices(['+', ',']) {
        let grouping = c == ","
            && s.as_bytes()[..i].last().is_some_and(u8::is_ascii_digit)
            && s.as_bytes()[i + 1..]
                .first()
                .is_some_and(u8::is_ascii_digit);
        if !grouping {
            out.push((sep, &s[start..i]));
            sep = c;
            start = i + 1
        }
    }
    out.push((sep, &s[start..]));
    out
}
fn coin(s: &str) -> Option<(i64, String)> {
    static COIN: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)\s*([a-zA-Z]+)$").unwrap());
    let caps = COIN.captures(s.trim())?;
    let count = caps[1].replace(',', "").parse::<i64>().ok()?;
    (count <= 9_007_199_254_740_991).then(|| (count, caps[2].to_lowercase()))
}
pub fn copper(s: &str, rules: &Value) -> Option<i64> {
    if s.trim().is_empty() {
        return Some(0);
    }
    let mut sum = 0i64;
    for (_, part) in parts(s) {
        let (count, unit) = coin(part)?;
        sum = sum.checked_add(count.checked_mul(rules["coinValues"][&unit].as_i64()?)?)?;
    }
    (sum <= 9_007_199_254_740_991).then_some(sum)
}
pub fn wallet(s: &str, rules: &Value) -> (Option<i64>, String) {
    let mut counts = std::collections::HashMap::<String, i64>::new();
    let mut notes = vec![];
    let mut pending = String::new();
    for (sep, part) in parts(s) {
        if let Some((amount, unit)) = coin(part)
            && rules["coinValues"].get(&unit).is_some()
            && let Some(count) = counts
                .get(&unit)
                .copied()
                .unwrap_or(0)
                .checked_add(amount)
                .filter(|v| *v <= 9_007_199_254_740_991)
        {
            counts.insert(unit, count);
            if !pending.trim().is_empty() {
                notes.push(pending.trim().to_owned())
            }
            pending.clear()
        } else {
            if !pending.is_empty() {
                pending.push_str(sep)
            }
            pending.push_str(part)
        }
    }
    if !pending.trim().is_empty() {
        notes.push(pending.trim().to_owned())
    }
    let total = counts
        .into_iter()
        .try_fold(0i64, |sum, (unit, n)| {
            sum.checked_add(n.checked_mul(rules["coinValues"][&unit].as_i64()?)?)
        })
        .filter(|v| *v <= 9_007_199_254_740_991);
    (total, notes.join(" + "))
}
pub fn purse(mut amount: i64, rules: &Value) -> Result<String> {
    let mut parts = vec![];
    for unit in list(&rules["changeCoins"]) {
        let unit = text(unit);
        let value = rules["coinValues"][unit]
            .as_i64()
            .filter(|v| *v > 0)
            .context("Invalid coin value.")?;
        let count = amount / value;
        if count > 0 {
            parts.push(format!("{count} {unit}"))
        }
        amount %= value;
    }
    if parts.is_empty() {
        parts.push(format!(
            "0 {}",
            text(
                list(&rules["changeCoins"])
                    .last()
                    .context("Missing unit.")?
            )
        ))
    }
    Ok(parts.join(" + "))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn thousands_and_unknowns() {
        let d = json!({"coinValues":{"cp":1,"gp":100}});
        assert_eq!(copper("1,011 gp, 2 CP", &d), Some(101102));
        assert_eq!(
            wallet("art, pins + 2,3 gp + 12 cp, maps", &d),
            (Some(12), "art, pins + 2,3 gp + maps".to_owned())
        );
    }
}
