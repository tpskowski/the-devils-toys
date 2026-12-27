use super::*;
pub fn fields(definition: &Value) -> impl Iterator<Item = &Value> {
    array(&definition["sections"])
        .iter()
        .flat_map(|s| array(&s["fields"]))
}
pub fn defaults(definition: &Value) -> Value {
    let mut out = json!({});
    for f in fields(definition) {
        if let Some(value) = f.get("defaultValue") {
            out[text(&f["key"])] = value.clone()
        }
    }
    out
}
pub fn choices(definition: &Value, sheet: &Value) -> Result<()> {
    for f in fields(definition) {
        let Some(options) = f.get("options") else {
            continue;
        };
        let Some(v) = sheet.get(text(&f["key"])) else {
            continue;
        };
        ensure!(
            v == "" || array(options).iter().any(|o| o["value"] == *v),
            "{} must be one of the options enabled by this system.",
            text(&f["label"])
        );
    }
    Ok(())
}
fn imported_issue(kind: &str, v: &Value) -> Option<&'static str> {
    let all = |f: fn(&Value) -> bool| v.as_array().is_some_and(|items| items.iter().all(f));
    match kind {
        "number" if !v.is_number() && v != "" => Some("must be a number or an empty string"),
        "text" | "textarea" if !v.is_string() => Some("must be text"),
        "checkbox" if !v.is_boolean() => Some("must be a boolean"),
        "list" if !all(|s| s.is_null() || s.is_string()) => Some("must be an array of text slots"),
        "entries"
            if !v.is_string()
                && !all(|e| {
                    e.is_string()
                        || e.is_object()
                            && (e["title"].is_string() || e["text"].is_string())
                            && ["title", "text", "catalogueId"]
                                .iter()
                                .all(|k| e.get(*k).is_none_or(Value::is_string))
                }) =>
        {
            Some("must contain text or character entries")
        }
        "vices"
            if !all(|e| {
                e.is_object()
                    && e["name"].is_string()
                    && ["triggers", "satisfying"]
                        .iter()
                        .all(|k| e.get(*k).is_none_or(Value::is_string))
            }) =>
        {
            Some("must be an array of named vices")
        }
        _ => None,
    }
}
pub fn imported(definition: &Value, sheet: &Value) -> Result<()> {
    for (k, kind) in fields(definition)
        .map(|f| (text(&f["key"]), text(&f["kind"])))
        .chain(
            array(&definition["lists"])
                .iter()
                .map(|f| (text(&f["key"]), "list")),
        )
    {
        if let Some(value) = sheet.get(k)
            && let Some(issue) = imported_issue(kind, value)
        {
            bail!("sheet.{k} {issue}.")
        }
    }
    choices(definition, sheet)
}
fn append(collection: &mut Vec<Value>, extra: &Value, key: &str, label: &str) -> Result<()> {
    for v in array(extra) {
        if let Some(old) = collection.iter().find(|old| old[key] == v[key]) {
            ensure!(
                serde_json::to_vec(old)? == serde_json::to_vec(v)?,
                "Conflicting sheet {label}: {}.",
                text(&v[key])
            )
        } else {
            collection.push(v.clone())
        }
    }
    Ok(())
}
pub fn compose(base: &Value, modules: &[&Value]) -> Result<Value> {
    let mut sections = array(&base["sections"]).to_vec();
    let mut lists = array(&base["lists"]).to_vec();
    let mut ordered = modules.to_vec();
    ordered.sort_by(|a, b| compare(id(a), id(b)));
    for m in ordered {
        append(
            &mut sections,
            &m["characterSheet"]["sections"],
            "id",
            "section",
        )?;
        append(&mut lists, &m["characterSheet"]["lists"], "key", "list")?;
    }
    let mut seen = HashSet::new();
    ensure!(
        sections
            .iter()
            .flat_map(|s| array(&s["fields"]))
            .chain(lists.iter())
            .all(|v| seen.insert(text(&v["key"]))),
        "Composed sheet fields and lists must have unique storage keys."
    );
    let mut def = base.clone();
    def["sections"] = Value::Array(sections);
    def["lists"] = Value::Array(lists);
    Ok(def)
}
pub fn patch(base: &mut Value, changes: &Value) -> Result<()> {
    let sections = base["sections"]
        .as_array_mut()
        .context("Missing sheet sections")?;
    sections.retain(|s| !array(&changes["removeSections"]).contains(&s["id"]));
    for section in sections.iter_mut() {
        section["fields"]
            .as_array_mut()
            .context("Missing fields")?
            .retain(|f| !array(&changes["removeFields"]).contains(&f["key"]));
    }
    for section in array(&changes["sections"]) {
        sections.retain(|s| s["id"] != section["id"]);
        sections.push(section.clone());
    }
    for change in array(&changes["fields"]) {
        let (name, f) = (&change["sectionId"], &change["field"]);
        let section = sections
            .iter_mut()
            .find(|s| s["id"] == *name)
            .with_context(|| {
                format!(
                    "Mechanic field {} needs section {}.",
                    text(&f["key"]),
                    text(name)
                )
            })?;
        let fields = section["fields"]
            .as_array_mut()
            .context("Missing section fields")?;
        fields.retain(|v| v["key"] != f["key"]);
        fields.push(f.clone());
    }
    if base["layout"]["kind"] == "folio" {
        for p in array(&changes["placements"]) {
            let region = base["layout"][text(&p["region"])]
                .as_array_mut()
                .context("Invalid placement")?;
            if !region.contains(&p["sectionId"]) {
                region.push(p["sectionId"].clone())
            }
        }
    }
    Ok(())
}

pub(super) fn adjust(
    def: &mut Value,
    modules: &[&Value],
    sheet: &Value,
    options: &character::Options,
    world: &Value,
) -> Result<()> {
    let mut defaults = Map::new();
    for m in modules {
        for (k, v) in pairs(&m["characterSheet"]["defaultValues"]) {
            ensure!(
                defaults.get(k).is_none_or(|old| old == v),
                "Conflicting starting values for character field {k}."
            );
            defaults.insert(k.clone(), v.clone());
        }
    }
    let checked = fields(def)
        .filter(|f| f["kind"] == "checkbox")
        .map(|f| text(&f["key"]))
        .filter(|k| !options.hidden.contains(k) && sheet[*k] == true)
        .collect::<HashSet<_>>();
    let markers = modules
        .iter()
        .flat_map(|m| array(&m["characterSheet"]["meterMarkerOverrides"]))
        .filter(|m| checked.contains(text(&m["whenChecked"])))
        .collect::<Vec<_>>();
    for section in def["sections"]
        .as_array_mut()
        .context("Missing sheet sections")?
    {
        let mut result = vec![];
        for field in array(&section["fields"]) {
            let k = text(&field["key"]);
            if options.hidden.contains(k) {
                continue;
            }
            let mut item = field.clone();
            if let Some(c) = options.combined.get(k) {
                item["label"] = c["label"].clone()
            }
            result.push(item);
            for extra in options.extra.iter().filter(|e| e["fieldKey"] == k) {
                let mut item = field.clone();
                item["key"] = extra["key"].clone();
                item["label"] = extra["label"].clone();
                result.push(item)
            }
        }
        for f in &mut result {
            let key = text(&f["key"]).to_owned();
            if let Some(v) = defaults.get(&key) {
                f["defaultValue"] = v.clone()
            }
            if f.get("meter").is_some() {
                let mut values = array(&f["meter"]["markers"]).to_vec();
                let mut touched = false;
                for m in markers.iter().filter(|m| m["fieldKey"] == key) {
                    touched = true;
                    values.retain(|x| x["at"] != m["at"]);
                    let mut entry = json!({"at":m["at"],"label":m["label"]});
                    if let Some(r) = m.get("reminder") {
                        entry["reminder"] = r.clone()
                    }
                    values.push(entry);
                }
                if touched {
                    values.sort_by_key(|m| m["at"].as_i64());
                    f["meter"]["markers"] = Value::Array(values);
                }
            }
            if let Some(source) = options.source(&key) {
                f["options"] = options.choices(source, &sheet[&key], world)?;
            }
        }
        section["fields"] = Value::Array(result);
    }
    Ok(())
}
