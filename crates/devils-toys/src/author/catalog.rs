//! Catalogue rebuilds are additive. Preserve curated fields, source order,
//! retired gear and entries no longer offered by the book.
use super::*;
use devils_rules::book::{self, Reading};
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

fn markdown(data: &mut Content) -> Result<String> {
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
fn offers(data: &mut Content, lines: &[&str], list: &Value) -> Result<Vec<Value>> {
    static BULKY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(?-u:\b)bulky(?-u:\b)").unwrap());
    let reading = Reading::new(list);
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
            let mut item = json!({"id":"","category":row.category,"name":name,"spec":spec,"detail":detail,"cost":row.cost,"bulky":BULKY.is_match(&spec)});
            let classified = if let Ok(ref rules) = reading {
                rules.classify(&name, &row.category, &spec, &detail)
            } else {
                // JS-only expressions such as lookahead are part of existing
                // authors' data. Keep the original matcher for those patterns.
                data.check("classify",&json!([{"category":row.category,"name":name,"spec":spec,"detail":detail,
                     "weaponCategories":list["weaponCategories"],"weaponRange":list["weaponRange"]}]))?[0].take()
            };
            for (field, value) in classified.as_object().context("Invalid gear")? {
                item[field] = value.clone();
            }
            let slots = book::slot_types(&spec);
            if !slots.is_empty() {
                item["allowedSlotTypes"] = json!(slots);
            }
            item["label"] = json!(label);
            items.push(item);
        }
    }
    Ok(items)
}
fn items(data: &mut Content, lines: &[&str]) -> Result<Vec<(String, Vec<Value>)>> {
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
        let group = offers(data, lines, &list)?;
        for item in &group {
            *counts.entry(text(item, "name")?.into()).or_default() += 1;
        }
        result.push((text(&list, "key")?.into(), group));
    }
    let mut claimed = HashSet::new();
    for (_, entries) in &mut result {
        for item in entries {
            let name = text(item, "name")?;
            let mut id = format!("{}/{}", data.id()?, book::slug(name));
            let qualifier = book::slug(text(item, "spec")?);
            if counts[name] > 1 && !qualifier.is_empty() {
                id.push_str("--");
                id.push_str(&qualifier);
            }
            ensure!(
                claimed.insert(id.clone()),
                "Multiple items share id {id}. Use a distinct name or parenthetical."
            );
            item["id"] = json!(id);
        }
    }
    Ok(result)
}
pub fn generate(repo: &Path, check: bool) -> Result<()> {
    ensure!(repo.is_dir(), "Specify a system directory");
    let root = Paths::new(repo)?;
    let mut data = Content::read(repo)?;
    let source = text(&data.system["sourceDocuments"][0], "markdownFile")?.to_owned();
    let markdown = markdown(&mut data)?;
    let lines = markdown.split('\n').collect::<Vec<_>>();
    let fresh = items(&mut data, &lines)?;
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
        .filter_map(|item| Some((item["id"].as_str()?, item)))
        .collect::<HashMap<_, _>>();
    for entries in lists.as_object_mut().context("Missing lists")?.values_mut() {
        for item in entries.as_array_mut().context("Invalid list")? {
            let id = text(item, "id")?.to_owned();
            known.insert(id.clone());
            if let Some(other) = by_id.get(id.as_str()) {
                for (field, value) in other.as_object().context("Invalid gear")? {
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
            let id = text(&item, "id")?.to_owned();
            if !known.insert(id.clone()) {
                continue;
            }
            if lists[&key].is_null() {
                lists[&key] = json!([]);
            }
            lists[&key]
                .as_array_mut()
                .context("Invalid list")?
                .push(item);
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
    write(&root.data("items.json")?, &pretty(&gear)?, check)?;
    write(&root.data("traits.json")?, &pretty(&definitions)?, check)?;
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
