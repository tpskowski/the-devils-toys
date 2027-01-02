//! Catalogue rebuilds are additive. Preserve curated fields, source order,
//! retired gear and entries no longer offered by the book.
use super::*;
use devils_contracts::CharacterItem;
use devils_rules::book::{self, Reading};
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

fn markdown(data: &Content) -> Result<String> {
    let enabled = if data.system["composition"].is_object() {
        let composition = &data.system["composition"];
        devils_rules::composition::validate(composition, &Value::Null)?;
        let state =
            devils_rules::composition::resolve(composition, &Value::Null, &Value::Null, false)?;
        Some(api::strings(&state["contentModuleIds"]))
    } else {
        None
    };
    let mut parts = Vec::new();
    for source in data.system["sourceDocuments"]
        .as_array()
        .context("No sources")?
    {
        let code = text(source, "markdownFile")?;
        let markdown = data.rules.get(code).context("Missing rulebook")?;
        if let Some(enabled) = &enabled {
            let headings = data.system["contentModules"]
                .as_array()
                .context("No content modules")?
                .iter()
                .filter(|module| {
                    module["sourceDocumentId"] == source["id"]
                        && enabled.iter().any(|key| module["id"] == *key)
                })
                .flat_map(|module| api::strings(&module["rootHeadings"]))
                .collect::<Vec<_>>();
            if !headings.is_empty() {
                parts.push(book::sections(markdown, &headings, true));
            }
        } else {
            parts.push(markdown.clone());
        }
    }
    Ok(parts.join("\n\n"))
}

fn traits(lines: &[&str], headings: &[String]) -> Vec<Value> {
    static DEFINITION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^-\s+\*\*(.+?):?\*\*:?\s*(.*)$").unwrap());
    static CONDITION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\((.+?)\)\s*").unwrap());
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for heading in headings {
        for line in book::section(lines, heading) {
            let Some(m) = DEFINITION.captures(line.trim()) else {
                continue;
            };
            let label = m[1].trim();
            let id = book::slug(label);
            if id.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            let content = &m[2];
            let condition = CONDITION.captures(content);
            let description = condition
                .as_ref()
                .map_or(content, |c| &content[c[0].len()..])
                .trim();
            let mut item = json!({"id":id,"label":label,"description":description});
            if let Some(m) = condition {
                item["appliesTo"] = json!(m[1].trim());
            }
            item["category"] = json!(heading);
            results.push(item);
        }
    }
    results
}
fn offers(lines: &[&str], list: &Value) -> Result<Vec<CharacterItem>> {
    static BULKY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(?-u:\b)bulky(?-u:\b)").unwrap());
    let reading = Reading::new(list)?;
    let skipped = api::strings(&list["skipCategories"])
        .into_iter()
        .map(|s| s.to_lowercase())
        .collect::<HashSet<_>>();
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for heading in api::strings(&list["itemHeadings"]) {
        for row in book::prices(book::section(lines, &heading)) {
            if skipped.contains(&row.category.to_lowercase()) || row.cost.is_empty() {
                continue;
            }
            let (name, spec, detail) = book::split_cell(row.cell);
            if name.is_empty() {
                continue;
            }
            let label = if spec.is_empty() {
                name.clone()
            } else {
                format!("{name} ({spec})")
            };
            if !seen.insert(label.clone()) {
                continue;
            }
            let info = reading.classification(&name, &row.category, &spec, &detail)?;
            let slots = book::slot_types(&spec);
            items.push(CharacterItem {
                id: String::new(),
                requires: None,
                category: row.category,
                name,
                bulky: BULKY.is_match(&spec),
                spec,
                detail,
                cost: row.cost,
                weapon: info.weapon,
                damage: info.damage,
                traits: info.traits,
                range: info.range,
                allowed_slot_types: (!slots.is_empty()).then_some(slots),
                label,
            });
        }
    }
    Ok(items)
}
fn items(data: &Content, lines: &[&str]) -> Result<Vec<(String, Vec<CharacterItem>)>> {
    let lists = data.system["characterSheet"]["lists"]
        .as_array()
        .context("Missing lists")?
        .clone();
    let mut counts = HashMap::<String, usize>::new();
    let mut result = Vec::new();
    for list in lists {
        if api::strings(&list["itemHeadings"]).is_empty() {
            continue;
        }
        let group = offers(lines, &list)?;
        for item in &group {
            *counts.entry(item.name.clone()).or_default() += 1;
        }
        result.push((text(&list, "key")?.into(), group));
    }
    let mut claimed = HashSet::new();
    for (_, entries) in &mut result {
        for item in entries {
            let name = &item.name;
            let mut id = format!("{}/{}", data.id()?, book::slug(name));
            let qualifier = book::slug(&item.spec);
            if counts[name] > 1 && !qualifier.is_empty() {
                id.push_str("--");
                id.push_str(&qualifier);
            }
            ensure!(
                claimed.insert(id.clone()),
                "Multiple items share id {id}. Use a distinct name or parenthetical."
            );
            item.id = id;
        }
    }
    Ok(result)
}
pub fn generate(repo: &Path, check: bool) -> Result<()> {
    ensure!(repo.is_dir(), "Specify a system directory");
    let root = Paths::new(repo)?;
    let data = Content::read(repo)?;
    let source = text(&data.system["sourceDocuments"][0], "markdownFile")?.to_owned();
    let markdown = markdown(&data)?;
    let lines = markdown.split('\n').collect::<Vec<_>>();
    let fresh = items(&data, &lines)?;
    let fresh_traits = traits(
        &lines,
        &api::strings(&data.system["traitCatalog"]["headings"]),
    );
    let retired = api::strings(&data.items["retired"]);
    let mut known = retired.iter().cloned().collect::<HashSet<_>>();
    let mut unlisted = Vec::new();
    let mut added = Vec::new();
    let mut lists = data.items["lists"].clone();
    let by_id = fresh
        .iter()
        .flat_map(|(_, items)| items)
        .map(|item| (item.id.as_str(), item))
        .collect::<HashMap<_, _>>();
    for entries in lists.as_object_mut().context("Missing lists")?.values_mut() {
        for item in entries.as_array_mut().context("Invalid list")? {
            let id = text(item, "id")?.to_owned();
            known.insert(id.clone());
            if let Some(other) = by_id.get(id.as_str()) {
                // Only seed absent fields. Keep hand edits and unknown fields intact.
                let seed = serde_json::to_value(other)?;
                for (field, value) in seed.as_object().context("Invalid gear")? {
                    if item.get(field).is_none() {
                        item[field] = value.clone();
                    }
                }
            } else {
                unlisted.push(id);
            }
        }
    }
    for (key, entries) in fresh {
        for item in entries {
            let id = item.id.clone();
            if !known.insert(id.clone()) {
                continue;
            }
            if lists[&key].is_null() {
                lists[&key] = json!([]);
            }
            lists[&key]
                .as_array_mut()
                .context("Invalid list")?
                .push(serde_json::to_value(item)?);
            added.push(id);
        }
    }
    let mut gear = json!({"system":data.id()?,"source":source,"lists":lists});
    if !retired.is_empty() {
        gear["retired"] = json!(retired);
    }
    let mut entries = data.traits["traits"]
        .as_array()
        .context("Missing traits")?
        .clone();
    let mut included = HashSet::new();
    for entry in &entries {
        let id = text(entry, "id")?;
        included.insert(id.to_owned());
        if !fresh_traits.iter().any(|t| t["id"] == id) {
            unlisted.push(id.to_owned());
        }
    }
    for item in fresh_traits {
        let id = text(&item, "id")?.to_owned();
        if included.insert(id.clone()) {
            entries.push(item);
            added.push(id);
        }
    }
    let definitions = json!({"system":data.id()?,"source":source,"traits":entries});
    write(&root.data("items.json")?, &pretty(&gear), check)?;
    write(&root.data("traits.json")?, &pretty(&definitions), check)?;
    println!(
        "{} items and traits added, {} unmatched and kept.",
        added.len(),
        unlisted.len()
    );
    for id in added {
        println!("  + {id}");
    }
    for id in unlisted {
        println!("  ? {id}");
    }
    Ok(())
}
