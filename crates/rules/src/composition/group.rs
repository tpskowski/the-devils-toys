//! Room pages are composed as one validated definition. A section can
//! grant Director visibility only to fields with the reserved prefix.
use super::*;

fn same(a: &Value, b: &Value) -> bool {
    serde_json::to_vec(a).ok() == serde_json::to_vec(b).ok()
}
pub fn assets(page: &Value) -> Vec<Value> {
    let assets = array(&page["groupAssets"]);
    if assets.is_empty()
        && let Some(sheet) = page.get("starshipSheet")
    {
        return vec![
            json!({"kind":"starship","label":"Starships","singularLabel":"Starship","emptyHint":"The party has no ship yet.","rulesQuery":"Starships","sheet":sheet}),
        ];
    }
    assets.to_vec()
}
fn validate_sections(page: &Value) -> Result<()> {
    let mut sections = HashSet::new();
    let mut keys = HashSet::new();
    for section in array(&page["sections"]) {
        ensure!(
            sections.insert(id(section)),
            "Duplicate group section: {}.",
            id(section)
        );
        for field in array(&section["fields"]) {
            let k = text(&field["key"]);
            ensure!(
                k.starts_with("$director.") == (section["visibility"] == "gm"),
                "Director group fields require the $director. prefix and a GM-only section: {k}."
            );
            ensure!(keys.insert(k), "Duplicate group field: {k}.");
            let mut choices = HashSet::new();
            ensure!(
                array(&field["options"])
                    .iter()
                    .all(|o| choices.insert(text(&o["value"]))),
                "Duplicate group option: {k}."
            );
        }
    }
    Ok(())
}
pub fn validate(page: &Value) -> Result<()> {
    validate_sections(page)?;
    let mut kinds = HashSet::new();
    for asset in array(&page["groupAssets"]) {
        let kind = text(&asset["kind"]);
        ensure!(
            !matches!(kind, "party" | "group" | "obligations") && kinds.insert(kind),
            "Duplicate or reserved group asset kind: {kind}."
        );
        ensure!(
            kind.encode_utf16().count() <= 40,
            "Group asset kind is too long: {kind}."
        );
        let profiles = array(&asset["profiles"]);
        let ids = profiles.iter().map(id).collect::<HashSet<_>>();
        ensure!(
            ids.len() == profiles.len(),
            "Duplicate group asset profile: {kind}."
        );
        if let Some(p) = asset["defaultProfile"].as_str() {
            ensure!(ids.contains(p), "Unknown default asset profile: {kind}.")
        }
        for (_, v) in pairs(&asset["defaultProfilesByBase"]) {
            ensure!(
                ids.contains(text(v)),
                "Unknown default asset profile: {kind}/{}.",
                text(v)
            )
        }
        validate_sections(&asset["sheet"])?;
        for p in profiles {
            validate_sections(&p["sheet"])?
        }
    }
    Ok(())
}
fn update(set: &mut Map<String, Value>, key: &str, v: &Value, error: &str) -> Result<()> {
    ensure!(set.get(key).is_none_or(|old| same(old, v)), "{error}.");
    set.insert(key.to_owned(), v.clone());
    Ok(())
}
fn changes(sections: &mut Map<String, Value>, variants: &[&Value]) -> Result<()> {
    let patches = variants
        .iter()
        .map(|v| &v["groupPageChanges"])
        .collect::<Vec<_>>();
    let removed = patches
        .iter()
        .flat_map(|v| strings(&v["removeSections"]))
        .collect::<HashSet<_>>();
    let hidden = patches
        .iter()
        .flat_map(|v| strings(&v["removeFields"]))
        .collect::<HashSet<_>>();
    let mut writes = Map::new();
    let mut fields = Map::new();
    for (index, patch) in patches.iter().enumerate() {
        for s in array(&patch["sections"]) {
            let key = id(s);
            ensure!(
                !removed.contains(key),
                "Conflicting group section replacement: {key}."
            );
            update(
                &mut writes,
                key,
                s,
                &format!("Conflicting group section replacement: {key}"),
            )?
        }
        for entry in array(&patch["fields"]) {
            let k = text(&entry["field"]["key"]);
            ensure!(
                !patches
                    .iter()
                    .enumerate()
                    .any(|(i, p)| i != index && strings(&p["removeFields"]).any(|s| s == k)),
                "Conflicting group field removal: {k}."
            );
            ensure!(
                !removed.contains(text(&entry["sectionId"])),
                "Conflicting group field replacement: {k}."
            );
            update(
                &mut fields,
                k,
                entry,
                &format!("Conflicting group field replacement: {k}"),
            )?
        }
    }
    sections.retain(|key, _| !removed.contains(key.as_str()));
    sections.extend(writes.clone());
    for section in sections.values_mut() {
        section["fields"]
            .as_array_mut()
            .context("Missing group fields")?
            .retain(|f| {
                let key = text(&f["key"]);
                !hidden.contains(key) && !fields.contains_key(key)
            });
    }
    for (k, v) in &fields {
        let parent = text(&v["sectionId"]);
        let section = sections
            .get_mut(parent)
            .with_context(|| format!("Missing group section for field: {parent}/{k}."))?;
        if let Some(replaced) = writes.get(parent)
            && let Some(old) = array(&replaced["fields"]).iter().find(|f| f["key"] == *k)
        {
            ensure!(
                same(old, &v["field"]),
                "Conflicting group field replacement: {k}."
            );
        }
        section["fields"]
            .as_array_mut()
            .context("Missing group fields")?
            .push(v["field"].clone());
    }
    Ok(())
}
fn extend(fields: &mut Map<String, Value>, modules: &[&Value]) -> Result<()> {
    let mut seen = HashSet::new();
    for section in fields.values_mut() {
        for field in section["fields"]
            .as_array_mut()
            .context("Missing group fields")?
        {
            let k = text(&field["key"]).to_owned();
            ensure!(seen.insert(k.clone()), "Duplicate group field: {k}.");
            let extensions = modules
                .iter()
                .flat_map(|m| array(&m["groupFieldOptions"]))
                .filter(|v| v["key"] == k)
                .collect::<Vec<_>>();
            if extensions.is_empty() {
                continue;
            }
            let removed = extensions
                .iter()
                .flat_map(|v| strings(&v["removeValues"]))
                .collect::<HashSet<_>>();
            ensure!(
                field["options"].is_array(),
                "Group option additions need an existing choice field: {k}."
            );
            let mut choices = array(&field["options"])
                .iter()
                .map(|o| (text(&o["value"]).to_owned(), o.clone()))
                .collect::<Map<_, _>>();
            for item in extensions.iter().flat_map(|e| array(&e["options"])) {
                let value = text(&item["value"]);
                ensure!(
                    !removed.contains(value),
                    "Conflicting group option removal: {k}/{value}."
                );
                update(
                    &mut choices,
                    value,
                    item,
                    &format!("Conflicting group option: {k}/{value}"),
                )?
            }
            choices.retain(|key, _| !removed.contains(key.as_str()));
            ensure!(
                !choices.is_empty(),
                "Group choice field has no options: {k}."
            );
            if let Some(default) = field.get("defaultValue")
                && !choices.contains_key(
                    &default
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| default.to_string()),
                )
            {
                field.as_object_mut().unwrap().shift_remove("defaultValue");
            }
            field["options"] = values(choices);
        }
    }
    Ok(())
}
fn values(m: Map<String, Value>) -> Value {
    Value::Array(m.into_iter().map(|(_, v)| v).collect())
}
pub fn compose(base: &Value, modules: &Value, variants: &[&Value]) -> Result<Value> {
    let mut variants = variants.to_vec();
    let tag = |v: &Value| format!("{}/{}", text(&v["mechanic"]), text(&v["variant"]));
    variants.sort_by(|a, b| compare(&tag(a), &tag(b)));
    let replacements = variants
        .iter()
        .filter_map(|v| v.get("groupPage"))
        .collect::<Vec<_>>();
    ensure!(
        replacements.iter().all(|v| same(v, replacements[0])),
        "Conflicting group page replacements."
    );
    let initial = replacements.first().copied().unwrap_or(base);
    let mut fragments = array(modules).iter().collect::<Vec<_>>();
    fragments.sort_by(|a, b| compare(id(a), id(b)));
    if initial.is_null()
        && !fragments.iter().any(|m| m["groupPage"].is_object())
        && !variants.iter().any(|v| v["groupPageChanges"].is_object())
    {
        return Ok(Value::Null);
    }
    let mut page = if initial.is_null() {
        json!({"sections":[]})
    } else {
        initial.clone()
    };
    validate(&page)?;
    let mut sections = array(&page["sections"])
        .iter()
        .map(|s| (id(s).to_owned(), s.clone()))
        .collect::<Map<_, _>>();
    let mut kinds = assets(&page)
        .into_iter()
        .map(|a| (text(&a["kind"]).to_owned(), a))
        .collect::<Map<_, _>>();
    for addition in fragments.iter().filter_map(|m| m.get("groupPage")) {
        validate(addition)?;
        for s in array(&addition["sections"]) {
            update(
                &mut sections,
                id(s),
                s,
                &format!("Conflicting group section: {}", id(s)),
            )?
        }
        for key in ["hirelings", "obligations", "starshipSheet"] {
            if let Some(v) = addition.get(key).filter(|v| *v != false) {
                ensure!(
                    page.get(key).is_none_or(|old| old == false || same(old, v)),
                    "Conflicting group feature: {key}."
                );
                page[key] = v.clone();
            }
        }
        for asset in assets(addition) {
            let kind = text(&asset["kind"]);
            update(
                &mut kinds,
                kind,
                &asset,
                &format!("Conflicting group asset: {kind}"),
            )?;
        }
    }
    changes(&mut sections, &variants)?;
    extend(&mut sections, &fragments)?;
    page["sections"] = values(sections);
    if !kinds.is_empty() {
        page["groupAssets"] = values(kinds)
    }
    validate(&page)?;
    Ok(page)
}
pub fn page(system: &Value, world: &Value) -> Result<Value> {
    if world.is_null() {
        return Ok(system["groupPage"].clone());
    }
    let enabled = array(&world["moduleIds"]);
    let available = |v: &Value| array(&v["requires"]).iter().all(|k| enabled.contains(k));
    let variants = array(&system["composition"]["mechanicVariants"])
        .iter()
        .filter(|v| world["mechanics"][text(&v["mechanic"])] == v["variant"] && available(v))
        .collect::<Vec<_>>();
    let mut page = compose(
        world["base"]
            .get("groupPage")
            .unwrap_or(&system["groupPage"]),
        &world["modules"],
        &variants,
    )?;
    if page.is_null() {
        return Ok(page);
    }
    let mut list = assets(&page);
    for item in &mut list {
        if array(&item["profiles"]).is_empty() {
            continue;
        }
        let profiles = array(&item["profiles"])
            .iter()
            .filter(|p| available(p))
            .cloned()
            .collect::<Vec<_>>();
        let preferred = item["defaultProfilesByBase"]
            .get(id(&world["base"]))
            .unwrap_or(&item["defaultProfile"]);
        let pick = profiles
            .iter()
            .find(|v| v["id"] == *preferred)
            .or_else(|| (profiles.len() == 1).then(|| &profiles[0]));
        let m = item.as_object_mut().context("Invalid group asset")?;
        m.shift_remove("defaultProfilesByBase");
        m.shift_remove("defaultProfile");
        if let Some(v) = pick {
            item["defaultProfile"] = v["id"].clone();
            if let Some(sheet) = v.get("sheet") {
                item["sheet"] = sheet.clone()
            }
        }
        item["profiles"] = Value::Array(profiles);
    }
    page["groupAssets"] = Value::Array(list);
    Ok(page)
}
