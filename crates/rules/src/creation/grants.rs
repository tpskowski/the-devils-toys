//! A grant has a stable key independent of a player's edits. Legacy entries
//! predate that key. Take a modified legacy copy only if there is one match.
use super::*;

fn stowed<'a>(record: &'a Value, field: &str) -> &'a [Value] {
    list(&record["applied"]["stow"])
        .iter()
        .find(|part| part["key"] == field)
        .map(|part| list(&part["items"]))
        .unwrap_or_default()
}
fn title<'a>(record: &'a Value, i: usize, fallback: &'a Value) -> &'a str {
    record["selectedEntries"][i]
        .as_str()
        .unwrap_or_else(|| text(&fallback["title"]))
}
fn locate(items: &[Value], old: &Value) -> Option<usize> {
    if !text(&old["creationGrant"]).is_empty() {
        return items
            .iter()
            .position(|item| item["creationGrant"] == old["creationGrant"]);
    }
    if let Some(i) = items
        .iter()
        .position(|v| crate::composition::concurrent::same(v, old))
    {
        return Some(i);
    }
    let mut matches = items.iter().enumerate().filter(|(_, item)| {
        item.is_object()
            && text(&item["creationGrant"]).is_empty()
            && if !text(&old["catalogueId"]).is_empty() {
                item["catalogueId"] == old["catalogueId"]
            } else {
                text(&item["catalogueId"]).is_empty() && item["title"] == old["title"]
            }
    });
    let (i, _) = matches.next()?;
    matches.next().is_none().then_some(i)
}
fn body(value: &str) -> &str {
    value
        .find(['\r', '\n'])
        .map(|i| &value[i..])
        .unwrap_or_default()
}
pub fn replace(
    sheet: &mut Value,
    step: &Value,
    previous: &Value,
    next: &mut Value,
    preserve: Option<usize>,
) -> Result<()> {
    let field = text(&step["entryInto"]["field"]);
    let rule = &step["entryChoices"];
    let mut kept = list(&sheet[field]).to_vec();
    let mut prior = serde_json::Map::new();
    let plain = text(&rule["entryText"]);
    let marked = rule
        .get("marking")
        .map(|m| format!("{plain} · {}", text(&m["label"])));
    let notes = |s: &str| {
        let first = header(s);
        if first == plain || Some(first) == marked.as_deref() {
            body(s).to_owned()
        } else if s.is_empty() {
            String::new()
        } else {
            format!("\n{s}")
        }
    };
    for (i, old) in stowed(previous, field).iter().enumerate() {
        let name = title(previous, i, old).to_owned();
        if previous["skipped"] == true {
            prior.insert(name, old.clone());
        } else if let Some(at) = locate(&kept, old) {
            prior.insert(name, kept.remove(at));
        }
    }
    if let (Some(count), Some(label), Some(chosen)) =
        (preserve, &marked, next["selectedEntries"].as_array())
    {
        let retained = chosen
            .iter()
            .filter(|v| match prior.get(text(v)) {
                Some(item) => header(text(&item["text"])) == label,
                None => list(&next["markedEntries"]).contains(v),
            })
            .take(count)
            .cloned()
            .collect();
        next["markedEntries"] = Value::Array(retained);
    }
    let mut items = vec![];
    for (i, entry) in stowed(next, field).iter().enumerate() {
        let name = title(next, i, entry);
        let current = prior.shift_remove(name).unwrap_or_default();
        let label = marked
            .as_deref()
            .filter(|_| strings(&next["markedEntries"]).any(|m| m == name))
            .unwrap_or(plain);
        let value = current["text"]
            .as_str()
            .unwrap_or_else(|| text(&entry["text"]));
        ensure!(entry.is_object(), "Invalid grant entry.");
        let mut item = entry.clone();
        if current["title"].is_string() {
            item["title"] = current["title"].clone();
        }
        item["creationGrant"] = json!(json!([step["id"], name]).to_string());
        item["text"] = json!(format!("{label}{}", notes(value)));
        items.push(item);
    }
    // Keep notes from a removed choice without retaining a dependency on its book.
    for (name, removed) in prior {
        let original = list(&rule["catalogue"])
            .iter()
            .find(|e| e["title"] == name)
            .map(|e| text(&e["text"]))
            .unwrap_or(plain);
        let extra = notes(text(&removed["text"]));
        let custom = extra.strip_prefix(body(original)).unwrap_or(&extra).trim();
        if !custom.is_empty() || removed["title"] != name {
            let title = removed["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(&name);
            kept.push(json!({"title":format!("Notes — {title}"),"text":custom}));
        }
    }
    next["applied"]["stow"] = json!([{"key":field,"items":items}]);
    if next["skipped"] != true {
        kept.extend(items);
    }
    sheet[field] = Value::Array(kept);
    Ok(())
}
