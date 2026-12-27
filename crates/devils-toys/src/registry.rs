//! The installed registry is the intersection of database rows and validated
//! content. Detect same-second replacements, including a delete and reinstall
//! of the same version. No user-supplied text is loaded as executable code.
use crate::{
    api::{Request, select, strings},
    bridge,
    files::Paths,
};
use anyhow::{Context, Result, ensure};
use devils_rules::tables::{self, Table};
use regex::Regex;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, fs, path::PathBuf, sync::LazyLock, time::SystemTime};

#[derive(Default)]
pub struct Registry {
    pub previews: crate::theme::Cache,
    pub rolls: crate::game::PendingRolls,
    validators: std::cell::OnceCell<rquickjs::Context>,
    installed: Vec<System>,
    loaded: bool,
}
pub struct System {
    pub id: String,
    pub retired: bool,
    pub definition: std::sync::Arc<Value>,
    pub status: Value,
    pub tables: Vec<Table>,
    // The usage report in the original editor counts only the first book.
    pub first_count: usize,
    signature: String,
    files: Vec<(String, Stamp)>,
}
#[derive(PartialEq)]
struct Stamp {
    modified: SystemTime,
    size: u64,
    #[cfg(unix)]
    inode: u64,
}
fn stamp(paths: &Paths, name: &str) -> Result<(PathBuf, Stamp)> {
    let path = paths.data(name)?;
    let meta = path.metadata()?;
    ensure!(meta.is_file(), "Expected a regular file");
    Ok((
        path,
        Stamp {
            modified: meta.modified()?,
            size: meta.len(),
            #[cfg(unix)]
            inode: std::os::unix::fs::MetadataExt::ino(&meta),
        },
    ))
}
impl Registry {
    // Only after systems() refreshed the registry on this actor turn.
    pub fn registered(&self, id: &str) -> Result<&System> {
        self.installed
            .iter()
            .find(|s| s.id == id)
            .context("Missing registered system")
    }
    pub fn invalidate(&mut self, id: &str) {
        if let Some(existing) = self.installed.iter_mut().find(|row| row.id == id) {
            existing.signature.clear();
        }
    }
    // Lazily load the existing Zod definition validator and CSS compiler only
    // when content requires them. Reusing them preserves their cross-field checks.
    pub fn validate(&self, op: &str, value: &Value) -> Result<Value> {
        if self.validators.get().is_none() {
            let _ = self.validators.set(bridge::validators()?);
        }
        bridge::invoke(self.validators.get().context("No validator")?, op, value)
    }
    pub fn systems(&mut self, r: &Request<'_>) -> Result<&[System]> {
        // At startup both services load in id order. A running game appends
        // newly installed systems in insertion order. The editor discovers
        // each new batch in id order when the catalogue is opened.
        let mut stmt=r.db.prepare_cached(if self.loaded && r.config.mode==crate::config::Mode::Game{
           "SELECT id,retired,manifest_json,updated_at FROM systems WHERE origin='installed' ORDER BY rowid"
        }else{
           "SELECT id,retired,manifest_json,updated_at FROM systems WHERE origin='installed' ORDER BY id"
        })?;
        self.loaded = true;
        let mut live = HashSet::new();
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, bool>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?;
        for row in rows {
            let (id, retired, manifest, date) = row?;
            let sig = format!("{date}\0{manifest}");
            let slot = self.installed.iter().position(|v| v.id == id);
            if let Some(pos) = slot {
                let last = &mut self.installed[pos];
                if last.signature == sig
                    && last.files.iter().all(|(path, old)| {
                        stamp(&r.config.paths, path).is_ok_and(|(_, current)| current == *old)
                    })
                {
                    last.retired = retired;
                    live.insert(id);
                    continue;
                }
            }
            match self.load(&r.config.paths, &id, sig, retired) {
                Ok(system) => {
                    live.insert(id);
                    if let Some(pos) = slot {
                        self.installed[pos] = system;
                    } else {
                        self.installed.push(system);
                    }
                }
                Err(err) => r.config.log(
                    "error",
                    "Skipped a missing or invalid installed definition",
                    json!({"system":id,"error":err.to_string().lines().next()}),
                ),
            }
        }
        self.installed.retain(|s| live.contains(&s.id));
        Ok(&self.installed)
    }
    /// Validate the actual files inside the swap transaction. Keep the old
    /// registration live until commit, including on a late SQLite failure.
    pub(crate) fn staged(&mut self, r: &Request, id: &str) -> Result<System> {
        let signature = r.db.query_row(
            "SELECT updated_at,manifest_json FROM systems WHERE id=?",
            [id],
            |row| {
                Ok(format!(
                    "{}\0{}",
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?
                ))
            },
        )?;
        self.load(&r.config.paths, id, signature, false)
    }
    pub(crate) fn publish(&mut self, next: System) {
        if let Some(slot) = self.installed.iter_mut().find(|row| row.id == next.id) {
            *slot = next;
        } else {
            self.installed.push(next);
        }
    }
    fn load(
        &mut self,
        paths: &Paths,
        id: &str,
        signature: String,
        retired: bool,
    ) -> Result<System> {
        static ID: LazyLock<Regex> =
            LazyLock::new(|| Regex::new("^[a-z][a-z0-9-]{1,31}$").unwrap());
        ensure!(ID.is_match(id), "Invalid system id");
        let mut files = Vec::new();
        let mut read = |file: &str| -> Result<Vec<u8>> {
            let name = format!("systems/{id}/{file}");
            let (path, meta) = stamp(paths, &name)?;
            files.push((name, meta));
            Ok(fs::read(path)?)
        };
        let definition = self.validate(
            "checkDefinition",
            &serde_json::from_slice(&read("system.json")?)?,
        )?;
        ensure!(definition["id"] == id, "System id mismatch");
        let traits: Value = serde_json::from_slice(&read("traits.json")?)?;
        let status = system_status(&definition, &traits["traits"]);
        let mut tables = Vec::new();
        let mut first_count = 0;
        let mut seen = HashSet::new();
        let books = definition["sourceDocuments"]
            .as_array()
            .context("Missing sources")?;
        for (index, book) in books.iter().enumerate() {
            let Some(file) = book["tablesFile"].as_str() else {
                continue;
            };
            ensure!(!file.contains(['/', '\\']), "Invalid table filename");
            if !seen.insert(file) {
                continue;
            }
            let mut source = stored_tables(&read(&format!("tables/{file}"))?)?;
            if index == 0 {
                first_count = source.len();
            }
            let requires = books
                .iter()
                .filter(|b| b["tablesFile"] == file)
                .flat_map(|b| strings(&b["tablesRequires"]))
                .collect::<Vec<_>>();
            for table in &mut source {
                if !requires.is_empty() || table.requires.is_some() {
                    let all = table.requires.get_or_insert_default();
                    all.extend(requires.iter().cloned());
                    let mut used = HashSet::new();
                    all.retain(|s| used.insert(s.clone()));
                }
            }
            tables.extend(source);
        }
        ensure!(
            files
                .iter()
                .all(|(path, old)| stamp(paths, path).is_ok_and(|(_, current)| current == *old)),
            "System changed while reading"
        );
        Ok(System {
            id: id.into(),
            retired,
            definition: definition.into(),
            status,
            tables,
            first_count,
            files,
            signature,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    format_version: u8,
    set_name: String,
    tables: Vec<Table>,
}
pub fn stored_tables(bytes: &[u8]) -> Result<Vec<Table>> {
    static DIE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(
            r"(?i)^(?:[1-9][0-9]?)?d(?:{})$",
            tables::sides_pattern()
        ))
        .unwrap()
    });
    let doc: Document = serde_json::from_slice(bytes)?;
    ensure!(
        doc.format_version == 1,
        "Unsupported table format for {}",
        doc.set_name
    );
    for t in &doc.tables {
        ensure!(
            !t.id.is_empty()
                && !t.name.is_empty()
                && !t.columns.is_empty()
                && DIE.is_match(&t.dice),
            "Invalid table"
        );
        ensure!(
            matches!(t.classification.as_deref(), None | Some("player" | "gm")),
            "Invalid classification"
        );
        ensure!(
            t.requires.iter().flatten().all(|s| !s.is_empty()),
            "Invalid table requirement"
        );
        if let Some(h) = t.source.as_ref().and_then(|s| s.heading.as_ref()) {
            ensure!((1..=6).contains(&h.level), "Invalid heading level");
        }
        ensure!(
            t.rows
                .iter()
                .all(|r| r.max >= r.min && r.cells.len() == t.columns.len()),
            "Invalid row range or column count"
        );
    }
    Ok(doc.tables)
}
fn system_status(d: &Value, traits: &Value) -> Value {
    let mut item = select(
        d,
        &[
            "id",
            "name",
            "shortName",
            "glyph",
            "tagline",
            "defaultTheme",
            "rollRulesQuery",
            "dice",
        ],
    );
    item["groupPage"] = json!(!d["groupPage"].is_null() && d["groupPage"] != false);
    let a = &d["dccAdvancement"];
    if a.is_object() {
        item["advancement"] = json!(true);
        item["showAllDice"] = json!(
            a["play"]["showAllDice"]
                .as_bool()
                .unwrap_or(a["combat"].is_object())
        );
    }
    let c = &d["composition"];
    if let Some(bases) = c["bases"].as_array() {
        item["baseProfiles"] = json!(
            bases
                .iter()
                .map(|b| select(b, &["id", "label"]))
                .collect::<Vec<_>>()
        );
        if let Some(default) = c.get("defaultBase") {
            item["defaultBase"] = default.clone();
        }
    }
    item["optionalRules"] = d.get("optionalRules").cloned().unwrap_or(json!([]));
    if !traits.is_null() {
        item["traits"] = traits.clone();
    }
    item
}
