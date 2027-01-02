use super::*;
use book::folded;
pub fn item<'a>(
    stock: &'a Value,
    raw: &str,
    preferred: Option<&str>,
) -> Option<(&'a str, &'a Value)> {
    let wanted = folded(raw);
    let groups = keys(stock)
        .filter(|k| Some(*k) == preferred)
        .chain(keys(stock).filter(|k| Some(*k) != preferred));
    for key in groups {
        if let Some(row) = list(&stock[key]).iter().find(|v| {
            v["id"] == raw
                || folded(text(&v["label"])) == wanted
                || folded(text(&v["name"])) == wanted
        }) {
            return Some((key, row));
        }
    }
    None
}
pub fn fixed(step: &Value, stock: &Value) -> Vec<Value> {
    strings(&step["items"])
        .map(|s| {
            item(stock, s, step["listKey"].as_str())
                .and_then(|(_, v)| v.get("label"))
                .cloned()
                .unwrap_or_else(|| json!(s))
        })
        .collect()
}
pub fn editable(step: &Value, write: &mut Value) {
    let Some(key) = step["editable"]["stowInto"].as_str() else {
        return;
    };
    let Some(joined) = list(&write["join"])
        .iter()
        .find(|e| e["field"] == step["joinInto"]["field"])
    else {
        return;
    };
    let line = strings(&joined["lines"])
        .collect::<Vec<_>>()
        .join(text(&joined["separator"]));
    let mut stow = list(&write["stow"])
        .iter()
        .filter(|v| v["key"] != key)
        .cloned()
        .collect::<Vec<_>>();
    let value = line.trim();
    stow.push(json!({"key":key,"items":if value.is_empty(){vec![]}else{vec![value]}}));
    write["stow"] = Value::Array(stow)
}
fn grouped(groups: &mut Value, key: &str, items: impl IntoIterator<Item = Value>) -> Result<()> {
    if groups.get(key).is_none() {
        groups[key] = json!([])
    }
    groups[key]
        .as_array_mut()
        .context("Invalid list")?
        .extend(items);
    Ok(())
}
fn candidates(step: &Value, record: &Value, change: &Value, stock: &Value) -> Result<Value> {
    let destinations = [
        ("inventory", "take"),
        ("description", "describe"),
        ("talents", "entry"),
    ];
    for (name, left) in destinations {
        for (other, right) in destinations {
            if left != right
                && let Some(m) = strings(&change[left])
                    .find(|s| !s.is_empty() && strings(&change[right]).any(|v| v == *s))
            {
                bail!("\"{m}\" cannot be added to both {name} and {other}.")
            }
        }
    }
    let offers = list(&record["candidates"]);
    let find = |value: &str| {
        offers
            .iter()
            .find(|v| v["text"] == value)
            .with_context(|| format!("\"{value}\" is not one of the things this step offered."))
    };
    let mut write = record.get("applied").cloned().unwrap_or_else(|| json!({}));
    let mut extra = json!({});
    for s in strings(&change["take"]) {
        let entry = find(s)?;
        let key = entry["listKey"].as_str().with_context(|| {
            format!(
                "\"{s}\" matches nothing in the catalogue, so put it in a slot in your own words."
            )
        })?;
        grouped(
            &mut extra,
            key,
            [entry.get("label").unwrap_or(&entry["text"]).clone()],
        )?
    }
    if let Some(lines) = change.get("describe") {
        let dest = match text(&step["kind"]) {
            "grant" => &step["describeInto"],
            "roll-table" => &step["joinInto"],
            _ => &Value::Null,
        };
        ensure!(
            dest.is_object(),
            "This step does not offer a description destination."
        );
        let mut parts = vec![];
        for line in strings(lines) {
            let item = find(line)?;
            parts.push(item.get("description").unwrap_or(&item["text"]))
        }
        let mut joins = list(&write["join"])
            .iter()
            .filter(|e| e["field"] != dest["field"])
            .cloned()
            .collect::<Vec<_>>();
        joins.push(json!({"field":dest["field"],"separator":dest["separator"],"lines":parts}));
        write["join"] = Value::Array(joins)
    }
    if let Some(items) = change.get("entry") {
        let field = step["entryInto"]["field"]
            .as_str()
            .filter(|_| matches!(text(&step["kind"]), "grant" | "roll-table"))
            .context("This step does not offer an entries destination.")?;
        let items = strings(items)
            .map(|s| Ok(ratings::entry(text(&find(s)?["text"]))))
            .collect::<Result<Vec<_>>>()?;
        grouped(&mut extra, field, items)?;
    }
    if change.get("take").is_some() || change.get("entry").is_some() {
        let fixed = if step["kind"] == "grant" {
            fixed(step, stock)
        } else {
            vec![]
        };
        let offered = offers
            .iter()
            .map(|e| e.get("label").unwrap_or(&e["text"]))
            .collect::<Vec<_>>();
        let texts = offers
            .iter()
            .map(|e| ratings::entry(text(&e["text"])).to_string())
            .collect::<HashSet<_>>();
        let mut groups = json!({});
        for entry in list(&write["stow"]) {
            let values = list(&entry["items"])
                .iter()
                .filter(|v| {
                    fixed.contains(v) || !offered.contains(v) && !texts.contains(&v.to_string())
                })
                .cloned()
                .collect::<Vec<_>>();
            groups[text(&entry["key"])] = Value::Array(values)
        }
        for key in keys(&extra) {
            grouped(&mut groups, key, list(&extra[key]).iter().cloned())?
        }
        write["stow"] = Value::Array(
            keys(&groups)
                .map(|key| json!({"key":key,"items":groups[key]}))
                .collect(),
        );
    }
    Ok(write)
}
pub fn apply(
    step: &Value,
    change: &Value,
    stock: &Value,
    sheet: &mut Value,
    draft: &mut Value,
) -> Result<()> {
    let id = text(&step["id"]);
    let mut record = draft["steps"].get(id).cloned().unwrap_or_else(|| json!({}));
    let previous = record["applied"].clone();
    draft["stepId"] = step["id"].clone();
    if let Some(skip) = change["skip"].as_bool() {
        if previous.is_object()
            && skip != (record["skipped"] == true)
            && step["kind"] == "grant"
            && step["entryChoices"].is_object()
            && step["entryInto"].is_object()
        {
            record["skipped"] = json!(skip);
            grants::replace(
                sheet,
                step,
                &draft["steps"][id],
                &mut record,
                Some(ledger::limit(&step["entryChoices"], sheet)),
            )?;
        } else if skip && record["skipped"] != true && previous.is_object() {
            ledger::revert(sheet, &previous)?
        } else if !skip && record["skipped"] == true && previous.is_object() {
            ledger::apply(sheet, &previous, &Value::Null)?
        }
        record["skipped"] = json!(skip);
    }
    if let Some(values) = change.get("assign").or_else(|| change.get("array")) {
        ensure!(
            step["kind"] == "roll-scores",
            "Only a step that rolls scores assigns them."
        );
        let source = if change.get("assign").is_some() {
            "rolled"
        } else {
            "array"
        };
        let scores = list(&record["scores"]);
        ensure!(
            step["sequential"].is_null()
                || step["sequential"] == false
                || scores.len() == list(&step["scores"]).len(),
            "Assign every score before rearranging them."
        );
        ensure!(
            source != "rolled" || !scores.is_empty(),
            "Roll this step's scores before placing them."
        );
        let totals = Value::Array(scores.iter().map(|v| v["total"].clone()).collect());
        scores::validate(step, source, &totals, values)?;
        let write = json!({"set":scores::assignment(step,values)});
        ledger::apply(sheet, &write, &previous)?;
        record["applied"] = write;
        record["source"] = json!(source);
        record["skipped"] = json!(false);
        if source == "array" {
            record
                .as_object_mut()
                .context("Missing draft")?
                .remove("scores");
        }
    }
    if let Some(value) = change["text"].as_str() {
        let write = if step["kind"] == "text" {
            json!({"set":{(text(&step["field"])):value}})
        } else {
            ensure!(
                step["kind"] == "roll-table"
                    && step["editable"].is_object()
                    && step["joinInto"].is_object(),
                "This step does not accept a custom value."
            );
            let mut write = record.get("applied").cloned().unwrap_or_else(|| json!({}));
            let join = &step["joinInto"];
            let mut lines = list(&write["join"])
                .iter()
                .filter(|item| item["field"] != join["field"])
                .cloned()
                .collect::<Vec<_>>();
            let parts = if step["editable"]["multiline"] == true {
                value
                    .lines()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .collect()
            } else {
                vec![value.trim()]
            };
            lines.push(json!({"field":join["field"],"separator":join["separator"],"lines":parts}));
            write["join"] = Value::Array(lines);
            editable(step, &mut write);
            write
        };
        ledger::apply(
            sheet,
            &write,
            if record["skipped"] == true {
                &Value::Null
            } else {
                &previous
            },
        )?;
        record["applied"] = write;
        record["chosen"] = json!(value);
        record["skipped"] = json!(false);
    }
    if ["entry", "take", "describe"]
        .iter()
        .any(|k| change.get(k).is_some())
    {
        let write = candidates(step, &record, change, stock)?;
        ledger::apply(sheet, &write, &previous)?;
        record["applied"] = write;
        record["skipped"] = json!(false);
    }
    draft["steps"][id] = record;
    Ok(())
}
