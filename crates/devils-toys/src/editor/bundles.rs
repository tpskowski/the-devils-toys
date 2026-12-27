//! Import and export are data-only. A preview never writes. Bound the actual
//! inflated contents and the sum of manifest references, including repeats.
use super::*;
use devils_archives::{Limits, open_file, write_bytes};
use regex::Regex;
use std::{collections::BTreeMap, fs, sync::LazyLock};
use tags::Tag;

fn flag(r: &Request<'_>, key: &str) -> bool {
    r.body()[key] == "true" || r.body()[key] == true
}
fn unique(name: &str, taken: &mut HashSet<String>, fallback: &str) -> String {
    static NON_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new("[^a-z0-9]+").unwrap());
    let lower = name.to_lowercase();
    let slug = NON_WORD.replace_all(&lower, "-");
    let slug = slug.trim_matches('-');
    let base = if slug.is_empty() { fallback } else { slug };
    let mut candidate = base.to_owned();
    let mut n = 2;
    while !taken.insert(candidate.clone()) {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}
fn pretty(value: &Value) -> Result<Vec<u8>> {
    let mut bytes = serde_json::to_vec_pretty(value)?;
    bytes.push(b'\n');
    Ok(bytes)
}

struct Incoming {
    name: String,
    markdown: String,
    tags: Vec<String>,
}
struct Bundle {
    sets: Vec<Incoming>,
    new_tags: Vec<Tag>,
}

impl Editor<'_> {
    pub(super) fn csv(&mut self) -> Result<Output> {
        let missing_table = || missing("Table not found.");
        let result = self.find().map_err(|_| missing_table())?;
        let table = result
            .tables
            .into_iter()
            .find(|t| t.id == self.r.param("tableId"))
            .ok_or_else(missing_table)?;
        Ok(Output::bytes(
            "text/csv; charset=utf-8",
            tables::csv::to_csv(&table).into_bytes(),
        )
        .attachment(&format!("{}.csv", table.id)))
    }
    pub(super) fn import_csv(&self) -> Result<Output> {
        self.edit()?;
        let set = sets::by_id(self.r.db, self.r.param("setId"))?;
        let data = fs::read(self.r.upload("Choose a CSV file to import.")?)?;
        let tables::csv::Import {
            mut tables,
            problems,
        } = tables::csv::from_csv(&String::from_utf8_lossy(&data));
        let mut seen = HashSet::new();
        let unknown = sets::table_tags(&tables)
            .filter(|tag| seen.insert(*tag) && !self.vocab.has(tag))
            .collect::<Vec<_>>();
        if !flag(self.r, "commit") {
            let preview = tables
                .iter()
                .map(|t| {
                    json!({"name":t.name,"dice":t.dice,"columns":t.columns,"tags":t.tags,
                "rows":&t.rows[..t.rows.len().min(8)],"rowCount":t.rows.len()})
                })
                .collect::<Vec<_>>();
            return Ok(Output::ok(
                json!({"preview":preview,"problems":problems,"unknownTags":unknown}),
            ));
        }
        if tables.is_empty() {
            return Err(bad("Nothing in that file could be read as a table."));
        }
        if let Some(tag) = unknown.first() {
            return Err(bad(format!("Unknown table tag \"{tag}\".")));
        }
        for t in &mut tables {
            t.tags = self.vocab.known(&t.tags);
        }
        let markdown = if flag(self.r, "replace") {
            tables::serialize_set(&tables, Some(&set.name))
        } else {
            let mut text = set.markdown;
            for table in &tables {
                text.truncate(text.trim_end().len());
                if !text.is_empty() {
                    text.push_str("\n\n");
                }
                text.push_str(&table.serialize(3).join("\n"));
            }
            text
        };
        self.r.db.execute(
            "UPDATE table_sets SET markdown=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
            params![markdown, set.id],
        )?;
        Ok(Output::json(
            201,
            json!({"imported":tables.len(),"problems":problems}),
        ))
    }
    pub(super) fn export(&mut self) -> Result<Output> {
        let repo = self.r.resource() != "/api/table-export";
        if repo {
            self.admin()?;
        }
        let stamp = api::iso_now()?;
        let date = &stamp[..10];
        let name = if repo {
            format!("devils-tables-repository-{date}.zip")
        } else {
            format!("devils-tables-{date}.zip")
        };
        let (sets, name) = if self.r.resource().ends_with("/repo-bundle") {
            let set = self.find()?;
            if set.tables.is_empty() {
                return Err(bad("That set has no tables to merge."));
            }
            let name = format!("{}-repo.zip", set.id.replace(':', "-"));
            (vec![set], name)
        } else {
            let wanted = self.r.data["query"]["ids"]
                .as_str()
                .unwrap_or_default()
                .split(',')
                .filter_map(|s| s.trim().parse::<i64>().ok())
                .filter(|id| *id > 0)
                .collect::<HashSet<_>>();
            let sets = sets::custom(self.r.db)?
                .into_iter()
                .filter(|row| wanted.is_empty() || wanted.contains(&row.id))
                .map(|row| self.set_from_record(row))
                .filter(|s| !repo || !s.tables.is_empty())
                .collect::<Vec<_>>();
            if sets.is_empty() {
                return Err(missing(if repo {
                    "There are no custom tables to export."
                } else {
                    "There are no custom sets to export."
                }));
            }
            (sets, name)
        };
        let mut files = BTreeMap::<String, Vec<u8>>::new();
        let mut taken = HashSet::new();
        let mut entries = Vec::new();
        let mut used = HashSet::new();
        for mut set in sets {
            let id = unique(&set.name, &mut taken, "set");
            if repo {
                for table in &mut set.tables {
                    table.source = None;
                    table.classification = None;
                    table.requires = None;
                    for row in &mut table.rows {
                        if row.next_table_id.as_deref() == Some("") {
                            row.next_table_id = None;
                        }
                    }
                }
                let file = format!("sets/{id}.json");
                entries.push(json!({"id":id,"name":set.name,"file":file}));
                files.insert(
                    file,
                    pretty(&json!({"formatVersion":1,"setName":set.name,"tables":set.tables}))?,
                );
            } else {
                used.extend(
                    set.tags
                        .iter()
                        .chain(sets::table_tags(&set.tables))
                        .cloned(),
                );
                let file = format!("sets/{id}.md");
                entries.push(json!({"file":file,"name":set.name,"tags":set.tags}));
                files.insert(
                    file,
                    set.custom
                        .context("Expected custom set")?
                        .markdown
                        .into_bytes(),
                );
            }
        }
        let manifest = if repo {
            files.insert(
                "import-tables.mjs".into(),
                include_bytes!(concat!(env!("OUT_DIR"), "/REPOSITORY_TABLE_IMPORT_SCRIPT"))
                    .to_vec(),
            );
            files.insert(
                "README.md".into(),
                include_bytes!(concat!(env!("OUT_DIR"), "/REPOSITORY_TABLE_README")).to_vec(),
            );
            json!({"formatVersion":1,"app":"devils-tables-repository","exportedAt":stamp,"sets":entries})
        } else {
            let tags = self
                .vocab
                .0
                .iter()
                .filter(|tag| used.contains(&tag.slug))
                .collect::<Vec<_>>();
            json!({"bundleVersion":1,"exportedAt":stamp,"app":"devils-tables","sets":entries,"tags":tags})
        };
        files.insert("manifest.json".into(), pretty(&manifest)?);
        Ok(Output::bytes("application/zip", write_bytes(&files)?).attachment(&name))
    }
    fn bundle(&self) -> Result<Bundle> {
        let path = self.r.upload("Choose a bundle to import.")?;
        let limits = Limits {
            entries: 4096,
            bytes: 64 << 20,
        };
        let files = open_file(&path, limits)
            .and_then(|zip| zip.into_files())
            .map_err(|_| bad("That file is not a readable zip archive."))?;
        let meta = files
            .get("manifest.json")
            .ok_or_else(|| bad("The archive has no manifest.json, so it is not a table bundle."))?;
        let manifest: Value = serde_json::from_slice(meta)
            .map_err(|_| bad("The bundle's manifest.json could not be read."))?;
        if manifest["app"] != "devils-tables" {
            return Err(bad("That bundle was not written by The Devil's Tables."));
        }
        let version = manifest["bundleVersion"].as_u64().unwrap_or(1);
        if version > 2 {
            return Err(bad(format!(
                "That bundle was written by a newer version ({version}). Update this one first."
            )));
        }
        let entries = manifest["sets"]
            .as_array()
            .ok_or_else(|| bad("The bundle's manifest lists no sets."))?;
        let mut new_tags = Vec::new();
        let mut known = self
            .vocab
            .0
            .iter()
            .map(|t| t.slug.clone())
            .collect::<HashSet<_>>();
        for tag in manifest["tags"].as_array().into_iter().flatten() {
            let Ok(tag) = serde_json::from_value::<Tag>(tag.clone()) else {
                continue;
            };
            if known.insert(tag.slug.clone()) {
                new_tags.push(tag);
            }
        }
        let mut sets = Vec::new();
        let mut total = 0u64;
        if entries.len() > limits.entries {
            return Err(bad("Too many sets in that bundle."));
        }
        for entry in entries {
            let name = entry["name"]
                .as_str()
                .unwrap_or("Untitled set")
                .chars()
                .scan(0, |n, c| {
                    *n += c.len_utf16();
                    (*n <= 80).then_some(c)
                })
                .collect::<String>();
            let tags = api::strings(&entry["tags"]);
            let key = entry["file"].as_str().unwrap_or_default();
            let bytes = files.get(key).ok_or_else(|| {
                bad(format!(
                    "The bundle names \"{key}\" but does not contain it."
                ))
            })?;
            total += bytes.len() as u64;
            if total > limits.bytes {
                return Err(bad("That bundle exceeds the uncompressed size limit."));
            }
            let markdown = if version <= 1 || key.to_lowercase().ends_with(".md") {
                String::from_utf8_lossy(bytes).into_owned()
            } else {
                custom_json(bytes, &name, &known).map_err(|_| {
                    bad(format!(
                        "The bundle's table JSON for \"{name}\" could not be read."
                    ))
                })?
            };
            sets.push(Incoming {
                name,
                markdown,
                tags,
            });
        }
        Ok(Bundle { sets, new_tags })
    }
    pub(super) fn import(&self) -> Result<Output> {
        self.edit()?;
        let Bundle { sets, new_tags } = self.bundle()?;
        let existing = sets::custom(self.r.db)?;
        let find = |name: &str| {
            existing
                .iter()
                .find(|s| s.name.to_lowercase() == name.to_lowercase())
        };
        if !flag(self.r, "commit") {
            let info=sets.iter().map(|s|{
                let status=match find(&s.name){None=>"new",Some(a) if a.markdown==s.markdown=>"identical",Some(_)=>"conflict"};
                json!({"name":s.name,"tags":s.tags,"status":status,"tables":tables::parse(&s.markdown,&[]).len()})
            }).collect::<Vec<_>>();
            return Ok(Output::ok(json!({"sets":info,"newTags":new_tags})));
        }
        let actions = self.r.body()["actions"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(serde_json::from_str::<Value>)
            .transpose()
            .map_err(|_| bad("Invalid import actions."))?
            .filter(|obj| {
                obj.as_object().is_some_and(|map| {
                    map.values()
                        .all(|v| matches!(v.as_str(), Some("skip" | "overwrite" | "create")))
                })
            })
            .unwrap_or_default();
        let mut created = 0;
        let mut overwritten = 0;
        let mut skipped = 0;
        for (index, tag) in new_tags.iter().enumerate() {
            self.r.db.execute(
                "INSERT OR IGNORE INTO table_tags(slug,label,builtin,sort_order) VALUES (?,?,0,?)",
                params![tag.slug, tag.label, self.vocab.next() + index as i64],
            )?;
        }
        let vocab = Vocabulary::read(self.r.db)?;
        for s in sets {
            let action = &actions[&s.name];
            if action == "skip" {
                skipped += 1;
                continue;
            }
            let tags = vocab.known(&s.tags);
            let tables = tables::parse(&s.markdown, &[]);
            if let Some(unknown) = sets::table_tags(&tables).find(|t| !vocab.has(t)) {
                return Err(bad(format!("Unknown table tag \"{unknown}\".")));
            }
            if let Some(problem) = tables::link_problems(&tables).first() {
                return Err(bad(problem));
            }
            let clash = find(&s.name);
            if let Some(old) = clash
                && action == "overwrite"
            {
                self.r.db.execute("UPDATE table_sets SET markdown=?,tags_json=?,updated_at=CURRENT_TIMESTAMP WHERE name=?",params![s.markdown,serde_json::to_string(&tags)?,old.name])?;
                overwritten += 1;
            } else {
                let name = if clash.is_some() {
                    format!("{} (imported)", s.name)
                } else {
                    s.name
                };
                self.insert(&name, &s.markdown, &tags)?;
                created += 1;
            }
        }
        Ok(Output::json(
            201,
            json!({"created":created,"overwritten":overwritten,"skipped":skipped,"tagsCreated":new_tags.len()}),
        ))
    }
}

/// Legacy v2 bundles can carry normalized JSON. They have no Markdown ranges
/// to retain. Never accept system classification or file provenance here.
fn js_string(v: &Value) -> String {
    match v {
        Value::Object(_) => "[object Object]".into(),
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(label).collect::<Vec<_>>().join(","),
        _ => devils_archives::wire::compact(v),
    }
}
fn label(v: &Value) -> String {
    if v.is_null() {
        String::new()
    } else {
        js_string(v)
    }
}
fn string_list(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().map(js_string).collect()
}
fn number(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Bool(b) => Some(if *b { 1. } else { 0. }),
        Value::Null => Some(0.),
        Value::Number(n) => n.as_f64(),
        other => {
            let s = js_string(other);
            if s.trim().is_empty() {
                Some(0.)
            } else {
                s.trim().parse().ok()
            }
        }
    }
}
fn custom_rows(raw: &Value, name: &str, columns: usize) -> Result<Vec<tables::Row>> {
    use anyhow::ensure;
    let inputs = raw["rows"]
        .as_array()
        .with_context(|| format!("Table \"{name}\" has no rows."))?;
    let mut rows = Vec::new();
    for (i, input) in inputs.iter().enumerate() {
        ensure!(
            input.is_object() || input.is_array(),
            "Table row {} is invalid.",
            i + 1
        );
        let label = label(&input["label"]).trim().to_owned();
        let (min, max) = tables::row_range(&label, true)
            .filter(|&(min, max)| {
                number(input.get("min")) == Some(min as f64)
                    && number(input.get("max")) == Some(max as f64)
            })
            .with_context(|| format!("Table \"{name}\" has an invalid range for \"{label}\"."))?;
        ensure!(
            input["cells"].is_array(),
            "Table \"{name}\" has invalid cells."
        );
        let mut cells = string_list(&input["cells"]);
        cells.resize(columns, String::new());
        let next_table_id = input["nextTableId"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        ensure!(
            next_table_id.as_deref().is_none_or(api::slug),
            "Table \"{name}\" has an invalid next table id."
        );
        rows.push(tables::Row {
            label,
            min,
            max,
            cells,
            next_table_id,
        });
    }
    for pair in rows.windows(2) {
        ensure!(
            pair[0].max < pair[1].min,
            "Table \"{name}\" has overlapping or unordered ranges at \"{}\".",
            pair[1].label
        );
    }
    Ok(rows)
}
pub(crate) fn custom_json(bytes: &[u8], name: &str, known: &HashSet<String>) -> Result<String> {
    use anyhow::ensure;
    static DIE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(r"^[0-9]*d(?:{})$", tables::sides_pattern())).unwrap()
    });
    let document: Value = serde_json::from_slice(bytes)?;
    ensure!(
        document["formatVersion"].as_f64() == Some(1.) && document["tables"].is_array(),
        "Invalid custom table JSON."
    );
    let mut ids = HashSet::new();
    let mut tables = Vec::new();
    for (i, raw) in document["tables"].as_array().unwrap().iter().enumerate() {
        ensure!(
            raw.is_object() || raw.is_array(),
            "Table {} is invalid.",
            i + 1
        );
        let absent = |v: &Value| v.is_null() || v == false || v == "" || v.as_f64() == Some(0.);
        ensure!(
            absent(&raw["classification"]) && absent(&raw["origin"]),
            "Custom tables cannot contain repository provenance."
        );
        let title = label(&raw["name"]);
        let name = title.trim().to_owned();
        let dice = label(&raw["dice"])
            .split_whitespace()
            .collect::<String>()
            .to_lowercase();
        let columns = string_list(&raw["columns"]);
        ensure!(
            !name.is_empty()
                && DIE.is_match(&dice)
                && !columns.is_empty()
                && columns.iter().all(|s| !s.trim().is_empty()),
            "Table {} has an invalid name, die, or columns.",
            i + 1
        );
        let id = label(&raw["id"]);
        let id = id.trim();
        let id = if id.is_empty() {
            unique(&name, &mut ids, "table")
        } else {
            ensure!(api::slug(id), "Table \"{name}\" has an invalid id.");
            ensure!(ids.insert(id.to_owned()), "Duplicate table id \"{id}\".");
            id.to_owned()
        };
        let mut tags = string_list(&raw["tags"]);
        let mut seen = HashSet::new();
        tags.retain(|s| seen.insert(s.clone()));
        for tag in &tags {
            ensure!(known.contains(tag), "Unknown table tag \"{tag}\".")
        }
        let rows = custom_rows(raw, &title, columns.len())?;
        tables.push(Table {
            id,
            category: if raw["category"].is_null() {
                name.clone()
            } else {
                js_string(&raw["category"])
            },
            name,
            dice,
            columns,
            tags,
            rows,
            section: label(&raw["section"]),
            classification: None,
            requires: None,
            source: None,
        });
    }
    let body = tables::serialize_set(&tables, Some(name));
    Ok([
        document["preamble"].as_str().unwrap_or_default(),
        &body,
        document["postamble"].as_str().unwrap_or_default(),
    ]
    .into_iter()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n")
        + "\n")
}
