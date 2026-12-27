use super::*;
fn entries(v: &Value) -> Vec<Value> {
    let mut feats = vec![];
    let items = if v.is_string() {
        std::slice::from_ref(v)
    } else {
        list(v)
    };
    for entry in items {
        if let Some(s) = entry.as_str() {
            if !s.trim().is_empty() {
                feats.push(json!({"title":"","text":s}))
            }
        } else if entry.is_object() || entry.is_array() {
            let mut feat = json!({"title":text(&entry["title"]),"text":text(&entry["text"])});
            if entry["catalogueId"].is_string() {
                feat["catalogueId"] = entry["catalogueId"].clone()
            }
            feats.push(feat)
        }
    }
    feats
}
fn reference(entry: &Value) -> &str {
    entry["catalogueId"].as_str().unwrap_or_else(|| {
        let title = text(&entry["title"]);
        if title.is_empty() {
            text(&entry["text"]).trim()
        } else {
            title.trim()
        }
    })
}
fn skill(d: &Value, sheet: &Value, patch: &mut Value, key: &str, delta: i64) -> Result<()> {
    let field = list(&d["skills"])
        .iter()
        .find(|v| v["key"] == key)
        .ok_or_else(|| anyhow::anyhow!("Choose a Core Skill."))?;
    let prior = patch.get(key).unwrap_or(&sheet[key]);
    let next = if prior.is_null() {
        Some(1 + delta)
    } else {
        prior.as_i64().and_then(|v| v.checked_add(delta))
    };
    patch[key] = json!(
        next.filter(|v| (1..=3).contains(v))
            .ok_or_else(|| anyhow::anyhow!(
                "{} must stay between 1 and 3.",
                text(&field["label"])
            ))?
    );
    Ok(())
}
fn int(v: &Value, default: i64, max: i64) -> Option<i64> {
    if v.is_null() {
        Some(default)
    } else {
        v.as_i64().filter(|n| (0..=max).contains(n))
    }
}
pub fn change(
    d: &Value,
    sheet: &Value,
    milestone: &str,
    c: &Value,
    catalogue: &Value,
) -> Result<Value> {
    let count = int(&sheet["advancements"], 0, 3).ok_or_else(|| {
        anyhow::anyhow!("Correct the Hero’s advancement count before applying a milestone.")
    })?;
    let action = if milestone == "between-campaigns" {
        "campaign-change"
    } else if count < 3 {
        "advance"
    } else {
        "refine"
    };
    ensure!(
        c["type"] == action,
        "The Hero’s advancement options have changed. Review the sheet."
    );
    let mut patch = json!({});
    let mut summary = vec![];
    let feats = entries(&sheet["feats"]);
    let find = |id: &Value| -> Result<&Value> {
        let option = list(catalogue)
            .iter()
            .find(|f| f["catalogueId"] == *id && *id != d["youngFeat"])
            .ok_or_else(|| anyhow::anyhow!("Choose an available Core Feat."))?;
        let title = text(&option["title"]).to_lowercase();
        ensure!(
            !feats
                .iter()
                .any(|e| e["catalogueId"] == *id || text(&e["title"]).to_lowercase() == title),
            "This Hero already has that Feat."
        );
        Ok(option)
    };
    if action == "advance" {
        ensure!(list(&c["skills"]).len() == 2, "Assign both Skill points.");
        for k in list(&c["skills"]) {
            skill(d, sheet, &mut patch, text(k), 1)?
        }
        let feat = find(&c["feat"])?;
        patch["advancements"] = json!(count + 1);
        let mut next = feats.clone();
        next.push(feat.clone());
        patch["feats"] = Value::Array(next);
        summary.push(format!("Learned {}", text(&feat["title"])));
    } else {
        let remove = list(&c["remove"]);
        let add = list(&c["add"]);
        if action == "refine" && (!remove.is_empty() || !add.is_empty()) {
            ensure!(
                remove.len() == 2 && add.len() == 2 && !remove.iter().any(|k| add.contains(k)),
                "Move exactly two points between different Skills."
            );
            for k in remove {
                skill(d, sheet, &mut patch, text(k), -1)?
            }
            for k in add {
                skill(d, sheet, &mut patch, text(k), 1)?
            }
        }
        if let Some(swap) = c.get("swap") {
            let i = n(&swap["index"]) as usize;
            let original = feats
                .get(i)
                .filter(|e| swap["expected"] == reference(e))
                .ok_or_else(|| anyhow::anyhow!("The Feat to replace has changed."))?;
            let feat = find(&swap["feat"])?;
            let mut next = feats.clone();
            next[i] = feat.clone();
            patch["feats"] = Value::Array(next);
            let prior = original["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or("an existing Feat");
            summary.push(format!("Replaced {prior} with {}", text(&feat["title"])));
        }
        if action == "campaign-change"
            && let Some(id) = c.get("identity")
        {
            let field = text(&id["field"]);
            let value = &id["value"];
            let (kind, label) = if field == "role" {
                ("roles", "Role")
            } else {
                ("tropes", "Trope")
            };
            let picked = list(&d[kind])
                .iter()
                .find(|f| f["id"] == *value && sheet[field] != *value && sheet[field] != f["label"])
                .ok_or_else(|| anyhow::anyhow!("Choose a different Role or Trope."))?;
            patch[field] = value.clone();
            summary.push(format!("Changed {label} to {}", text(&picked["label"])));
        }
    }
    if action == "advance"
        || action == "refine" && list(&c["remove"]).is_empty() && c["swap"].is_null()
    {
        let value = int(&sheet["adrenaline"], 1, 6).ok_or_else(|| {
            anyhow::anyhow!("Correct the Hero’s Adrenaline before applying a reward.")
        })?;
        patch["adrenaline"] = json!(6.min(value + 1));
        summary.push(
            if value < 6 {
                "Gained 1 Adrenaline"
            } else {
                "Adrenaline already full"
            }
            .to_owned(),
        );
    }
    for field in list(&d["skills"]) {
        if let Some(v) = patch.get(text(&field["key"])) {
            summary.push(format!("{} {v}", text(&field["label"])))
        }
    }
    Ok(json!({"patch":patch,"summary":summary}))
}
