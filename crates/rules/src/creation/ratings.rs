use super::*;
use regex::Regex;
use std::sync::LazyLock;
pub fn entry(s: &str) -> Value {
    let s = s.trim();
    for marker in ["***", "___", "**", "__", "*", "_"] {
        if let Some((name, rest)) = s.strip_prefix(marker).and_then(|v| v.split_once(marker))
            && !name.is_empty()
            && !name.contains(['*', '_'])
        {
            let name = name.trim().strip_suffix(':').unwrap_or(name.trim()).trim();
            let body = rest.trim().strip_prefix(':').unwrap_or(rest.trim()).trim();
            return json!({"title":name,"text":body});
        }
    }
    if let Some((name, rest)) = s.split_once(':')
        && !name.is_empty()
        && !name.contains('\n')
    {
        return json!({"title":name.trim(),"text":rest.trim()});
    }
    if s.encode_utf16().count() <= 60 {
        json!({"title":s,"text":""})
    } else {
        json!({"title":"","text":s})
    }
}
fn armor(values: &Value) -> f64 {
    static BONUS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\+([0-9]+)\s*armor\b").unwrap());
    static BASE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\b(?:armor\s*([0-9]+)|([0-9]+)\s*armor)\b").unwrap());
    let (mut base, mut bonus) = (0f64, 0f64);
    for item in list(values) {
        let value = render(item);
        for m in BONUS.captures_iter(&value) {
            bonus += m[1].parse::<f64>().unwrap_or(0.)
        }
        for m in BASE.captures_iter(&value) {
            if let Some(all) = m.get(0)
                && value[..all.start()].ends_with('+')
            {
                continue;
            }
            let amount = m
                .get(1)
                .or_else(|| m.get(2))
                .and_then(|s| s.as_str().parse().ok())
                .unwrap_or(0.);
            base = base.max(amount)
        }
    }
    (base + bonus).min(3.)
}
pub fn derive(sheet: &Value, rule: &Value) -> Option<Value> {
    let op = text(&rule["op"]);
    let fixed = rule["value"].as_f64().unwrap_or(0.);
    let mut value = match op {
        "constant" => fixed,
        "equipment-armor" => armor(&sheet[text(&rule["from"][0])]),
        _ => {
            let mut values = vec![];
            for key in strings(&rule["from"]) {
                if sheet[key] == "" {
                    return None;
                }
                values.push(number(&sheet[key])?);
            }
            let first = *values.first()?;
            let result = match text(&rule["pick"]) {
                "highest" => values.into_iter().fold(first, f64::max),
                "lowest" => values.into_iter().fold(first, f64::min),
                "" if op == "copy" => first,
                _ => values.iter().sum(),
            };
            match op {
                "copy" | "sum" => result,
                "difference" => fixed - result,
                "lookup" => {
                    list(&rule["ladder"])
                        .iter()
                        .filter_map(|r| Some((r["atLeast"].as_f64()?, r["value"].as_f64()?)))
                        .filter(|(min, _)| *min <= result)
                        .max_by(|a, b| a.0.total_cmp(&b.0))?
                        .1
                }
                _ => return None,
            }
        }
    };
    if let Some(offset) = rule.get("offsetByChoice") {
        let choice = sheet[text(&offset["field"])].as_str()?;
        value += offset["values"][choice].as_f64()?;
    }
    Some(numeric(
        rule["maximum"].as_f64().map_or(value, |max| max.min(value)),
    ))
}
fn specialty(rule: &Value, key: &str) -> bool {
    rule["groups"]
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
        .any(|v| v["specialties"].get(key).is_some())
}
pub fn selected(step: &Value, rule: &Value, sheet: &Value, ratings: &Value) -> Option<Value> {
    let result = derive(sheet, rule)?;
    let selection = &step["selection"];
    let key = text(&rule["key"]);
    if selection.is_object() {
        if list(ratings).contains(&rule["key"]) {
            return Some(numeric(
                result.as_f64()? * selection["multiplier"].as_f64()?,
            ));
        }
        if specialty(selection, key) {
            return None;
        }
    }
    Some(result)
}
pub fn selection(step: &Value, sheet: &Value, ratings: &Value) -> Result<()> {
    let rule = &step["selection"];
    ensure!(rule.is_object(), "This step has no selectable ratings.");
    let group = &rule["groups"][render(&sheet[text(&rule["groupField"])])];
    let count = rule["counts"][render(&sheet[text(&rule["countField"])])].as_u64();
    let Some(n) = count.filter(|_| group.is_object()) else {
        bail!("Complete the earlier choices that determine eligible ratings.")
    };
    let picks = strings(ratings).collect::<HashSet<_>>();
    ensure!(
        picks.len() == list(ratings).len() && picks.len() as u64 == n,
        "Select {n} distinct ratings."
    );
    ensure!(
        picks
            .iter()
            .all(|k| list(&step["derive"]).iter().any(|v| v["key"] == *k)),
        "Select only ratings offered by this step."
    );
    let choices = picks
        .iter()
        .copied()
        .filter(|k| specialty(rule, k))
        .collect::<Vec<_>>();
    let mut eligible = strings(&group["fields"]).collect::<HashSet<_>>();
    if group["specialties"].is_object() {
        ensure!(
            choices.len() == 1 && group["specialties"].get(choices[0]).is_some(),
            "Select one eligible specialty."
        );
        eligible.insert(choices[0]);
        eligible.extend(strings(&group["specialties"][choices[0]]));
    } else {
        ensure!(choices.is_empty(), "This group has no eligible specialty.")
    }
    let minimum = rule["groupMinimum"].as_u64().unwrap_or(0);
    ensure!(
        picks.intersection(&eligible).count() as u64 >= minimum,
        "Select at least {minimum} ratings from the group list."
    );
    Ok(())
}
pub fn changed(step: &Value, record: &Value, sheet: &Value) -> Value {
    let mut out = json!({});
    for rule in list(&step["derive"]) {
        let key = text(&rule["key"]);
        let new = selected(step, rule, sheet, &record["selectedRatings"]);
        if new.as_ref() != record["applied"]["set"].get(key) {
            out[key] = new.unwrap_or_default()
        }
    }
    out
}
pub fn review(d: &Value, draft: &Value, sheet: &Value) -> Value {
    let mut out = json!({});
    for step in ledger::available(d, draft) {
        let id = text(&step["id"]);
        let record = &draft["steps"][id];
        if step["kind"] == "derive"
            && step["reviewChanges"] == true
            && record["applied"].is_object()
            && record["skipped"] != true
        {
            let changes = changed(step, record, sheet);
            if nonempty(&changes) {
                out[id] = changes
            }
        }
    }
    out
}

fn grant_issue(step: &Value, draft: &Value, sheet: &Value, record: &Value) -> Option<&'static str> {
    let mut issue = None;
    if let Some(rule) = step.get("loadouts") {
        let group = &rule["groups"][render(&sheet[text(&rule["field"])])];
        if !list(&group["sets"])
            .iter()
            .any(|v| v["name"] == record["chosen"])
        {
            issue = Some("Choose equipment for the current group.")
        } else if list(&record["applied"]["stow"]).iter().any(|filed| {
            let current = &sheet[text(&filed["key"])];
            !current.is_array() || !ledger::without(list(&filed["items"]), list(current)).is_empty()
        }) {
            issue = Some("Review the equipment on the sheet.")
        }
    }
    if let Some(required) = step["requiredEntriesFrom"].as_object()
        && let Some(field) = step["entryInto"]["field"].as_str()
    {
        let filed = list(&record["applied"]["stow"])
            .iter()
            .find(|e| e["key"] == field)
            .map(|e| list(&e["items"]))
            .unwrap_or_default();
        let actual = list(&sheet[field]);
        let titles = filed
            .iter()
            .filter(|v| {
                actual
                    .iter()
                    .any(|item| crate::composition::concurrent::same(item, v))
            })
            .map(|v| text(&v["title"]))
            .collect::<HashSet<_>>();
        let mut eligible = HashSet::new();
        for (source, count) in required {
            let options = list(&draft["steps"][source]["candidates"])
                .iter()
                .map(|v| text(&entry(text(&v["text"]))["title"]).to_owned())
                .collect::<Vec<_>>();
            let n = count
                .as_u64()
                .map_or(options.len(), |n| options.len().min(n as usize));
            if options
                .iter()
                .filter(|s| titles.contains(s.as_str()))
                .count()
                != n
            {
                issue = Some("Review the abilities granted by your current choices.")
            }
            eligible.extend(options);
        }
        if titles
            .iter()
            .any(|s| s.is_empty() || !eligible.contains(*s))
        {
            issue = Some("Replace abilities from earlier choices.")
        }
    }
    issue
}
pub fn issues(d: &Value, draft: &Value, sheet: &Value) -> Value {
    let mut out = json!({});
    for step in ledger::available(d, draft) {
        if step["optional"] == true || step["kind"] == "rules" {
            continue;
        }
        let id = text(&step["id"]);
        let record = &draft["steps"][id];
        let scores = list(&step["scores"]);
        if record["skipped"] == true
            && step["kind"] == "roll-scores"
            && scores.iter().all(|s| {
                sheet[text(&s["currentKey"])]
                    .as_f64()
                    .is_some_and(|v| v.fract() == 0.)
            })
        {
            continue;
        }
        if record["skipped"] == true || !record["applied"].is_object() {
            out[id] = json!("Complete this step.");
            continue;
        }
        let issue = match text(&step["kind"]) {
            "packet"
                if text(&record["chosen"]).is_empty()
                    || step["into"]["field"]
                        .as_str()
                        .is_some_and(|k| record["chosen"] != sheet[k]) =>
            {
                Some("Confirm the current choice.")
            }
            "roll-scores" if step["sequential"].is_object() || step["sequential"] == true => {
                if record["scores"]
                    .as_array()
                    .is_none_or(|v| v.len() != scores.len())
                {
                    Some("Finish assigning the rolls.")
                } else if scores
                    .iter()
                    .any(|s| !sheet[text(&s["currentKey"])].is_number())
                {
                    Some("Assign every score.")
                } else {
                    None
                }
            }
            "roll-scores"
                if scores
                    .iter()
                    .any(|s| !sheet[text(&s["currentKey"])].is_number()) =>
            {
                Some("Assign every score.")
            }
            "roll-table"
                if step["joinInto"]["field"]
                    .as_str()
                    .is_some_and(|k| render(&sheet[k]).trim().is_empty()) =>
            {
                Some("Enter or roll a value.")
            }
            "derive" => {
                let ratings = &record["selectedRatings"];
                if step["selection"].is_object()
                    && let Err(e) = selection(step, sheet, ratings)
                {
                    out[id] = json!(e.to_string());
                    continue;
                }
                if list(&step["derive"]).iter().any(|rule| {
                    let key = text(&rule["key"]);
                    if specialty(&step["selection"], key) && !list(ratings).contains(&rule["key"]) {
                        return false;
                    }
                    selected(step, rule, sheet, ratings)
                        .is_none_or(|v| v != record["applied"]["set"][key] || v != sheet[key])
                }) {
                    Some("Review and apply the current ratings.")
                } else {
                    None
                }
            }
            "grant" => grant_issue(step, draft, sheet, record),
            _ => None,
        };
        if let Some(issue) = issue {
            out[id] = json!(issue)
        }
    }
    out
}
