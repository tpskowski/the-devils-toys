//! The ledger tracks only the contribution of each step. Replace a single
//! matching entry per previous item so duplicate grants, player purchases,
//! and edits made between rolls remain distinguishable.
use super::*;

pub fn without(values: &[Value], unwanted: &[Value]) -> Vec<Value> {
    // The key is JSON.stringify, including object property order.
    let mut remove = std::collections::HashMap::<String, usize>::new();
    for value in unwanted {
        *remove.entry(value.to_string()).or_default() += 1
    }
    values
        .iter()
        .filter(|value| {
            if let Some(n) = remove.get_mut(&value.to_string())
                && *n > 0
            {
                *n -= 1;
                return false;
            }
            true
        })
        .cloned()
        .collect()
}
pub fn apply(target: &mut Value, write: &Value, previous: &Value) -> Result<()> {
    let mut seen = HashSet::new();
    for key in keys(&previous["add"]).chain(keys(&write["add"])) {
        if !seen.insert(key) {
            continue;
        }
        let base = if target[key].is_null() {
            0.
        } else {
            number(&target[key]).unwrap_or(f64::NAN)
        };
        target[key] = numeric(
            base - number(&previous["add"][key]).unwrap_or(0.)
                + number(&write["add"][key]).unwrap_or(0.),
        );
    }
    for entry in list(&write["join"]) {
        let field = text(&entry["field"]);
        let separator = text(&entry["separator"]);
        let value = text(&target[field]);
        let current = if field == "$name" || value.is_empty() {
            vec![]
        } else if separator.is_empty() {
            vec![json!(value)]
        } else {
            value.split(separator).map(Value::from).collect()
        };
        let removed = list(&previous["join"])
            .iter()
            .find(|e| e["field"] == field)
            .map(|e| list(&e["lines"]))
            .unwrap_or_default();
        target[field] = json!(
            without(&current, removed)
                .iter()
                .chain(list(&entry["lines"]))
                .map(render)
                .collect::<Vec<_>>()
                .join(separator)
        );
    }
    for entry in list(&write["stow"]) {
        let key = text(&entry["key"]);
        let removed = list(&previous["stow"])
            .iter()
            .find(|e| e["key"] == key)
            .map(|e| list(&e["items"]))
            .unwrap_or_default();
        let mut next = without(list(&target[key]), removed);
        next.extend(list(&entry["items"]).iter().cloned());
        target[key] = Value::Array(next);
    }
    if let Some(set) = write["set"].as_object() {
        target
            .as_object_mut()
            .context("Expected a creation target")?
            .extend(set.clone())
    }
    Ok(())
}
pub fn revert(target: &mut Value, previous: &Value) -> Result<()> {
    let mut write = previous.clone();
    for (group, values) in [("join", "lines"), ("stow", "items")] {
        for entry in write[group].as_array_mut().into_iter().flatten() {
            entry[values] = json!([])
        }
    }
    let obj = write.as_object_mut().context("Invalid creation write")?;
    obj.remove("add");
    obj.remove("set");
    apply(target, &write, previous)
}
fn first(d: &Value) -> &Value {
    let steps = list(&d["steps"]);
    steps
        .iter()
        .find(|v| v["automatic"] != true)
        .or_else(|| steps.first())
        .unwrap_or(&Value::Null)
}
pub fn initial(system: &str, d: &Value) -> Value {
    json!({"system":system,"stepId":first(d)["id"],"steps":{}})
}
pub fn read(d: &Value, system: &str, raw: &Value) -> Option<Value> {
    if !d.is_object() {
        return None;
    }
    let saved: Value = serde_json::from_str(raw.as_str()?).ok()?;
    if saved["system"] != system {
        return None;
    }
    let declared = declared(d).map(|s| text(&s["id"])).collect::<HashSet<_>>();
    let mut draft = initial(system, d);
    for key in keys(&saved["steps"]) {
        if declared.contains(key) && saved["steps"][key].is_object() {
            draft["steps"][key] = saved["steps"][key].clone()
        }
    }
    if saved["stepId"]
        .as_str()
        .is_some_and(|id| declared.contains(id))
    {
        draft["stepId"] = saved["stepId"].clone()
    } else if !nonempty(&draft["steps"]) {
        return None;
    }
    if saved["existingCharacter"] == true {
        draft["existingCharacter"] = json!(true);
    }
    Some(draft)
}
pub fn declared(d: &Value) -> impl Iterator<Item = &Value> {
    list(&d["steps"]).iter().flat_map(|step| {
        std::iter::once(step).chain(
            list(&step["then"])
                .iter()
                .filter(|_| step["kind"] == "save"),
        )
    })
}
pub fn available<'a>(d: &'a Value, draft: &Value) -> Vec<&'a Value> {
    let mut out = vec![];
    for step in list(&d["steps"]) {
        if step["automatic"] == true {
            continue;
        }
        out.push(step);
        if step["kind"] == "save" && draft["steps"][text(&step["id"])]["save"]["matched"] == true {
            out.extend(list(&step["then"]))
        }
    }
    out
}
pub fn totals(draft: &Value) -> Value {
    let mut totals = json!({});
    for id in keys(&draft["steps"]) {
        let record = &draft["steps"][id];
        if record["total"].is_number() && record["skipped"] != true {
            totals[id] = record["total"].clone()
        }
    }
    totals
}
pub fn eligible<'a>(rule: &'a Value, sheet: &Value, records: &Value) -> Option<Vec<&'a str>> {
    if sheet[text(&rule["requires"]["field"])] != rule["requires"]["value"] {
        return None;
    }
    let record = &records[text(&rule["ratingStep"])];
    if record["skipped"] == true {
        return None;
    }
    let rating = strings(&record["selectedRatings"]).find(|k| rule["byRating"].get(k).is_some())?;
    Some(
        strings(&rule["common"])
            .chain(strings(&rule["byRating"][rating]))
            .collect(),
    )
}
pub fn limit(rule: &Value, sheet: &Value) -> usize {
    let marking = &rule["marking"];
    let n = number(&sheet[text(&marking["field"])]).unwrap_or(f64::NEG_INFINITY);
    list(&marking["ladder"])
        .iter()
        .filter(|v| v["atLeast"].as_f64().is_some_and(|min| n >= min))
        .filter_map(|v| v["value"].as_u64())
        .max()
        .unwrap_or(0) as usize
}
pub fn entries(rule: &Value, chosen: &[&str], marked: &[&str]) -> Value {
    let label = text(&rule["entryText"]);
    Value::Array(
        chosen
            .iter()
            .map(|title| {
                let value = if rule["marking"].is_object() && marked.contains(title) {
                    format!("{label} · {}", text(&rule["marking"]["label"]))
                } else {
                    label.to_owned()
                };
                let mut entry = list(&rule["catalogue"])
                    .iter()
                    .find(|v| v["title"] == **title)
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                let extra = text(&entry["text"]).strip_prefix(label).unwrap_or_default();
                let combined = format!("{value}{extra}");
                entry["title"] = json!(title);
                entry["text"] = json!(combined);
                entry
            })
            .collect(),
    )
}
pub fn prune(d: &Value, draft: &mut Value, target: &mut Value) -> Result<()> {
    for step in available(d, draft) {
        let rule = &step["entryChoices"];
        if step["kind"] != "grant" || rule.is_null() || step["entryInto"].is_null() {
            continue;
        }
        let id = text(&step["id"]);
        let entry = &draft["steps"][id];
        if entry["selectedEntries"].is_null() || entry["applied"].is_null() {
            continue;
        }
        let offered = eligible(rule, target, &draft["steps"]).unwrap_or_default();
        let selected = strings(&entry["selectedEntries"])
            .filter(|v| offered.contains(v))
            .collect::<Vec<_>>();
        let marked = strings(&entry["markedEntries"])
            .filter(|v| selected.contains(v))
            .take(limit(rule, target))
            .collect::<Vec<_>>();
        if selected.len() == list(&entry["selectedEntries"]).len()
            && marked.len() == list(&entry["markedEntries"]).len()
        {
            continue;
        }
        let write = json!({"stow":[{"key":step["entryInto"]["field"],"items":entries(rule,&selected,&marked)}]});
        let mut next = entry.clone();
        next["selectedEntries"] = json!(selected);
        next["markedEntries"] = json!(marked);
        next["applied"] = write;
        grants::replace(target, step, entry, &mut next, Some(limit(rule, target)))?;
        draft["steps"][id] = next;
    }
    Ok(())
}
