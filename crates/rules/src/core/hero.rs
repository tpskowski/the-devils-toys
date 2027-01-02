//! Guided creation uses the same ratings and catalogue keys in the
//! preview, final validation and normal sheet editor.
use super::*;
use std::collections::HashSet;
fn folded(title: &str) -> String {
    title
        .to_lowercase()
        .replace(['\'', '’', '!'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
pub fn has(sheet: &Value, feat: &str) -> bool {
    let label = feat.replace('-', " ");
    let suffix = format!("/core/feat/{feat}");
    list(&sheet["feats"]).iter().any(|entry| {
        if let Some(name) = entry.as_str() {
            name.ends_with(&suffix) || folded(name) == label
        } else if let Some(id) = entry["catalogueId"].as_str() {
            id.ends_with(&suffix)
        } else {
            folded(text(&entry["title"])) == label
        }
    })
}
fn option<'a>(def: &'a Value, key: &str, id: &Value) -> Option<&'a Value> {
    list(&def[key]).iter().find(|v| v["id"] == *id)
}
pub fn scores(d: &Value, c: &Value) -> Value {
    let (Some(role), Some(trope)) = (
        option(d, "roles", &c["role"]),
        option(d, "tropes", &c["trope"]),
    ) else {
        return Value::Null;
    };
    let main = &role["attributes"][0];
    let mut attributes = json!({});
    let mut skills = json!({});
    for field in list(&d["attributes"]) {
        let k = &field["key"];
        attributes[text(k)] = json!(2 + i64::from(k == main || *k == c["tropeAttribute"]))
    }
    for field in list(&d["skills"]) {
        let k = &field["key"];
        skills[text(k)] = json!(
            1 + i64::from(list(&role["skills"]).contains(k))
                + i64::from(list(&trope["skills"]).contains(k))
        )
    }
    let mut out = json!({"role":role,"trope":trope,"attributes":attributes,"skills":skills});
    if !main.is_null() {
        out["roleAttribute"] = main.clone()
    }
    out
}
fn feats<'a>(d: &'a Value, c: &Value, role: &Value, trope: &Value) -> Result<Vec<&'a Value>> {
    let young = c["age"] == "Young";
    let old = c["age"] == "Old";
    let mut ids = list(&c["roleFeats"]).iter().collect::<Vec<_>>();
    let allowed = |id: &Value| list(&role["feats"]).contains(id);
    ensure!(
        ids.len() == if young { 1 } else { 2 } && ids.iter().all(|v| allowed(v)),
        "Choose the Role Feats allowed for this age."
    );
    let trope_feats = list(&trope["feats"]);
    ensure!(
        trope_feats.contains(&c["tropeFeat"]),
        "Choose a Feat from the Trope."
    );
    ids.push(&c["tropeFeat"]);
    if old {
        let feat = &c["oldFeat"];
        ensure!(
            !text(feat).is_empty() && (allowed(feat) || trope_feats.contains(feat)),
            "Choose one extra Role or Trope Feat for the Old Hero."
        );
        ids.push(feat)
    } else {
        ensure!(
            text(&c["oldFeat"]).is_empty() && text(&c["experience"]).is_empty(),
            "Only an Old Hero can choose an extra Feat or starting Experience."
        );
        if young {
            ids.push(&d["youngFeat"])
        }
    }
    let mut seen = HashSet::new();
    ensure!(
        ids.iter().all(|id| seen.insert(text(id))),
        "Choose distinct starting Feats."
    );
    ids.into_iter()
        .map(|id| {
            list(&d["feats"])
                .iter()
                .find(|v| v["catalogueId"] == *id)
                .ok_or_else(|| anyhow::anyhow!("A starting Feat is missing from the system."))
        })
        .collect()
}
fn gear(sheet: &mut Value, role: &Value, c: &Value, def: &Value, catalogue: &Value) -> Result<()> {
    let choices = list(&c["gear"]);
    ensure!(
        choices.len() == list(&role["gear"]).len(),
        "Choose all of the Role’s starting gear."
    );
    let mut inventory = vec![];
    let mut grants = vec![];
    for (i, selection) in choices.iter().enumerate() {
        let field = &role["gear"][i];
        let item = &field["choices"][n(&selection["choice"]) as usize];
        let name = if item["nameRequired"] == true {
            text(&selection["name"]).trim()
        } else {
            text(&item["label"])
        };
        ensure!(
            item.is_object() && (item["nameRequired"] != true || !name.is_empty()),
            "Complete the gear choice for {}.",
            text(&field["label"])
        );
        let carried = item.get("rideSpeed").is_none();
        if let Some(m) = item["mag"].as_str().filter(|v| !v.is_empty()) {
            grants.push((m, carried.then_some(inventory.len())))
        }
        if carried {
            inventory.push(json!(name))
        } else {
            sheet["ride.name"] = json!(name);
            sheet["ride.speed"] = item["rideSpeed"].clone()
        }
    }
    sheet["inventory"] = Value::Array(inventory);
    if grants.is_empty() {
        return Ok(());
    }
    let weapons = equipment::weapons(def, sheet, catalogue)?;
    let mut mags = vec![];
    for (name, slot) in grants {
        if let Some(i) = slot
            && weapons
                .iter()
                .any(|v| v["index"] == i && v["singleShot"] != true)
        {
            equipment::set(
                sheet,
                "inventory",
                i,
                &json!({"coreAmmo":{"loaded":true,"reserve":1}}),
            )
        } else {
            mags.push(format!("1 Mag ({name})"))
        }
    }
    if !mags.is_empty() {
        sheet["mags"] = json!(mags.join("\n"))
    }
    Ok(())
}
pub fn start(d: &Value, c: &Value, def: &Value, catalogue: &Value) -> Result<Value> {
    let initial = scores(d, c);
    ensure!(initial.is_object(), "Choose a Core Role and Trope.");
    let role = &initial["role"];
    let trope = &initial["trope"];
    let attr = &c["tropeAttribute"];
    ensure!(
        list(&trope["attributes"]).contains(attr) && initial["roleAttribute"] != *attr,
        "Choose a Trope Attribute that is different from the Role’s Attribute."
    );
    ensure!(
        list(&c["freeSkills"]).len() == 2,
        "Allocate both free Skill points."
    );
    let mut skills = initial["skills"].clone();
    for k in list(&c["freeSkills"]) {
        let key = text(k);
        let before = skills[key]
            .as_i64()
            .filter(|v| *v < 3)
            .ok_or_else(|| anyhow::anyhow!("Free Skill points cannot raise a Skill above 3."))?;
        skills[key] = json!(before + 1);
    }
    let mut sheet = initial["attributes"].clone();
    sheet
        .as_object_mut()
        .unwrap()
        .extend(skills.as_object().unwrap().clone());
    sheet["feats"] = json!(feats(d, c, role, trope)?);
    gear(&mut sheet, role, c, def, catalogue)?;
    for field in ["role", "trope", "age", "job", "catchphrase", "flaw"] {
        if let Some(v) = c.get(field) {
            sheet[field] = v.clone()
        }
    }
    sheet["adrenaline"] = json!(if c["age"] == "Young" { 2 } else { 1 });
    sheet["spotlight"] = json!(1);
    sheet["cash"] = json!(if has(&sheet, "cash-flow") { 3 } else { 1 });
    sheet["lethalBullets"] = json!(if c["age"] == "Old" { 2 } else { 1 });
    if c["age"] == "Old" && !text(&c["experience"]).is_empty() {
        sheet["experiences"] = json!([{"title":c["experience"]}])
    }
    Ok(sheet)
}
pub fn catalogue(system: &Value) -> &[Value] {
    list(&system["entryCatalogues"])
        .iter()
        .find(|c| c["fieldKey"] == "feats")
        .map(|c| list(&c["options"]))
        .unwrap_or_default()
}
