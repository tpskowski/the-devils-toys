use super::*;
use crate::registry::stored_tables;
use devils_contracts::{RollTableSet, RollTableSetOrigin, RollTableSummary};
use rusqlite::OptionalExtension;
use serde::Deserialize;

pub(super) struct Record {
    pub id: i64,
    pub name: String,
    pub tags: Vec<String>,
    pub markdown: String,
    pub updated: String,
}
fn record(row: &rusqlite::Row<'_>) -> rusqlite::Result<Record> {
    let tags: Value = serde_json::from_str(&row.get::<_, String>(3)?).unwrap_or_default();
    Ok(Record {
        id: row.get(0)?,
        name: row.get(1)?,
        markdown: row.get(2)?,
        tags: api::strings(&tags),
        updated: row.get(4)?,
    })
}
pub(super) fn custom(db: &Connection) -> Result<Vec<Record>> {
    let mut stmt = db.prepare_cached(
        "SELECT id,name,markdown,tags_json,updated_at FROM table_sets ORDER BY name",
    )?;
    Ok(stmt
        .query_map([], record)?
        .collect::<rusqlite::Result<_>>()?)
}
fn no_set() -> anyhow::Error {
    missing("Table set not found.")
}
pub(super) fn by_id(db: &Connection, id: &str) -> Result<Record> {
    db.query_row(
        "SELECT id,name,markdown,tags_json,updated_at FROM table_sets WHERE id=?",
        [id.trim().parse::<i64>().map_err(|_| no_set())?],
        record,
    )
    .optional()?
    .ok_or_else(no_set)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    format_version: u8,
    sets: Vec<Entry>,
}
#[derive(Deserialize)]
struct Entry {
    id: String,
    file: String,
    name: String,
}
// These bytes cannot change over the lifetime of an executable. Keep
// vocabulary validation request-local since the operator can rename tags.
struct RepositorySet {
    id: String,
    name: String,
    tables: Vec<Table>,
}
fn repository() -> Result<&'static [RepositorySet]> {
    static CONTENT: std::sync::LazyLock<Result<Vec<RepositorySet>>> =
        std::sync::LazyLock::new(|| {
            let registry: Repository = serde_json::from_slice(
                asset("raw/tables/repository-sets.json").context("Missing repository registry")?,
            )?;
            anyhow::ensure!(registry.format_version == 1, "Invalid repository registry");
            let mut ids = HashSet::new();
            registry
                .sets
                .into_iter()
                .map(|entry| {
                    let id = format!("repository:{}", entry.id);
                    anyhow::ensure!(
                        api::slug(&entry.id)
                            && ids.insert(entry.id)
                            && !entry.name.trim().is_empty()
                            && entry.file.strip_suffix(".json").is_some_and(api::slug),
                        "Invalid repository entry"
                    );
                    let tables = stored_tables(
                        asset(&format!("raw/tables/{}", entry.file))
                            .context("Missing repository tables")?,
                    )?;
                    Ok(RepositorySet {
                        id,
                        name: entry.name,
                        tables,
                    })
                })
                .collect()
        });
    CONTENT
        .as_deref()
        .map_err(|error| anyhow::anyhow!("{error}"))
}
pub(crate) struct Set<T = Table> {
    pub id: String,
    pub name: String,
    pub tags: Vec<String>,
    pub tables: Vec<T>,
    pub(super) custom: Option<Record>,
    pub usage_count: usize,
}
impl<T: Into<RollTableSummary>> Set<T> {
    fn into_summary(self, editor: bool) -> Result<RollTableSet> {
        let origin = self
            .id
            .split_once(':')
            .and_then(|(prefix, _)| RollTableSetOrigin::parse(prefix))
            .context("Unknown table origin")?;
        Ok(RollTableSet {
            id: self.id,
            name: self.name,
            origin,
            tables: self.tables.into_iter().map(Into::into).collect(),
            updated_at: self.custom.filter(|_| editor).map(|record| record.updated),
        })
    }
}
pub(super) fn table_tags<'a>(tables: &'a [Table]) -> impl Iterator<Item = &'a String> + 'a {
    tables.iter().flat_map(|t| t.tags.iter())
}
impl Editor<'_> {
    pub(super) fn set_from_record(&self, row: Record) -> Set {
        let tags = self.vocab.known(&row.tags);
        let mut tables = tables::parse(&row.markdown, &[]);
        for t in &mut tables {
            t.tags = self.vocab.known(tags.iter().chain(&t.tags));
        }
        Set {
            id: format!("custom:{}", row.id),
            name: row.name.clone(),
            tags,
            usage_count: tables.len(),
            tables,
            custom: Some(row),
        }
    }
    // The roller and editor have the same catalogue and filtering rules.
    // Project only what the caller needs while borrowing installed tables.
    fn installed<T>(
        &mut self,
        wanted: Option<&str>,
        usage: bool,
        mut project: impl FnMut(&Table, Vec<String>) -> T,
    ) -> Result<Vec<Set<T>>> {
        let select = |id: &str| wanted.is_none_or(|s| s == id);
        let mut sets = Vec::new();
        if wanted.is_none_or(|s| s.starts_with("system:")) {
            let restricted = self.player() && !usage;
            for system in self.registry.systems(self.r)? {
                let id = format!("system:{}", system.id);
                if !select(&id) {
                    continue;
                }
                let catalog = &system.definition["tableCatalog"];
                let tags = self.vocab.known(&api::strings(&catalog["tags"]));
                let tables = system
                    .tables
                    .iter()
                    .filter(|t| !restricted || t.classification.as_deref() == Some("player"))
                    .map(|t| project(t, self.vocab.known(tags.iter().chain(&t.tags))))
                    .collect::<Vec<_>>();
                if restricted && wanted.is_none() && tables.is_empty() {
                    continue;
                }
                sets.push(Set {
                    id,
                    name: catalog["label"]
                        .as_str()
                        .context("Missing catalog label")?
                        .to_owned(),
                    tags,
                    tables,
                    usage_count: system.first_count,
                    custom: None,
                });
            }
        }
        Ok(sets)
    }
    fn local_sets(&self, wanted: Option<&str>) -> Result<Vec<Set>> {
        let select = |id: &str| wanted.is_none_or(|s| s == id);
        let mut sets = Vec::new();
        if wanted.is_none_or(|s| s.starts_with("repository:")) {
            for entry in repository()? {
                if !select(&entry.id) {
                    continue;
                }
                let id = entry.id.clone();
                let mut tables = entry.tables.clone();
                for t in &mut tables {
                    anyhow::ensure!(
                        t.tags.iter().all(|s| self.vocab.has(s)),
                        "Unknown repository table tag"
                    );
                    t.tags = self.vocab.known(&t.tags);
                }
                let tags = self.vocab.known(table_tags(&tables));
                sets.push(Set {
                    id,
                    name: entry.name.clone(),
                    tags,
                    usage_count: tables.len(),
                    tables,
                    custom: None,
                });
            }
        }
        if let Some(id) = wanted {
            if let Some(num) = id.strip_prefix("custom:") {
                let record = by_id(self.r.db, num)?;
                if id == format!("custom:{}", record.id) {
                    sets.push(self.set_from_record(record));
                }
            }
        } else {
            sets.extend(
                custom(self.r.db)?
                    .into_iter()
                    .map(|row| self.set_from_record(row)),
            );
        }
        Ok(sets)
    }
    pub(super) fn tag_counts(
        &mut self,
    ) -> Result<std::collections::HashMap<String, devils_contracts::TableTagUsage>> {
        use devils_contracts::TableTagUsage;
        fn count<T>(
            counts: &mut std::collections::HashMap<String, TableTagUsage>,
            set: Set<T>,
            tags: impl Fn(T) -> Vec<String>,
        ) {
            for tag in set.tags {
                counts
                    .entry(tag)
                    .or_insert(TableTagUsage { sets: 0, tables: 0 })
                    .sets += 1;
            }
            for tag in set.tables.into_iter().take(set.usage_count).flat_map(tags) {
                counts
                    .entry(tag)
                    .or_insert(TableTagUsage { sets: 0, tables: 0 })
                    .tables += 1;
            }
        }
        let mut counts = std::collections::HashMap::new();
        for set in self.installed(None, true, |_, tags| tags)? {
            count(&mut counts, set, std::convert::identity);
        }
        for set in self.local_sets(None)? {
            count(&mut counts, set, |t| t.tags);
        }
        Ok(counts)
    }
    pub(super) fn sets(&mut self, wanted: Option<&str>, usage: bool) -> Result<Vec<Set>> {
        let mut sets = self.installed(wanted, usage, |t, tags| Table { tags, ..t.clone() })?;
        sets.extend(self.local_sets(wanted)?);
        Ok(sets)
    }
    pub(super) fn summaries(&mut self, editor: bool) -> Result<Vec<RollTableSet>> {
        let systems = self.installed(None, !editor, RollTableSummary::describe)?;
        systems
            .into_iter()
            .map(|s| s.into_summary(editor))
            .chain(
                self.local_sets(None)?
                    .into_iter()
                    .map(|s| s.into_summary(editor)),
            )
            .collect()
    }
    pub(super) fn find(&mut self) -> Result<Set> {
        let id = self.r.param("setId").to_owned();
        self.sets(Some(&id), false)?.pop().ok_or_else(no_set)
    }
    pub(super) fn list(&mut self) -> Result<Output> {
        #[derive(serde::Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Listings {
            sets: Vec<RollTableSet>,
            can_edit: bool,
            can_administer: bool,
        }
        Output::serialized(&Listings {
            sets: self.summaries(true)?,
            can_edit: !self.player(),
            can_administer: self.account.role == devils_contracts::AccountRole::Admin,
        })
    }
    pub(super) fn detail(&mut self) -> Result<Output> {
        let id = self.r.param("setId");
        let set = if id.starts_with("system:") || id.starts_with("repository:") {
            let found = self.find()?;
            json!({"id":found.id,"name":found.name,"tables":found.tables,"tags":found.tags,"updatedAt":null,"readOnly":true})
        } else {
            let row = by_id(self.r.db, id.strip_prefix("custom:").unwrap_or(id))?;
            json!({"id":row.id,"name":row.name,"markdown":row.markdown,"tables":tables::parse(&row.markdown,&[]),
                "tags":self.vocab.known(&row.tags),"updatedAt":row.updated,"readOnly":false})
        };
        Ok(Output::ok(json!({"set":set})))
    }
    pub(super) fn insert(&self, name: &str, markdown: &str, tags: &[String]) -> Result<i64> {
        self.r.db.execute(
            "INSERT INTO table_sets (name,markdown,tags_json,created_by) VALUES (?,?,?,?)",
            params![
                name,
                markdown,
                serde_json::to_string(tags)?,
                self.account.id
            ],
        )?;
        Ok(self.r.db.last_insert_rowid())
    }
    pub(super) fn save(&self) -> Result<Output> {
        self.edit()?;
        let invalid = || bad("Give the set a name, valid tags, and valid table data.");
        let body = self.r.body();
        let name = body["name"]
            .as_str()
            .map(str::trim)
            .filter(|s| (2..=80).contains(&s.encode_utf16().count()))
            .ok_or_else(invalid)?;
        let markdown = body["markdown"]
            .as_str()
            .filter(|s| s.encode_utf16().count() <= 500_000)
            .ok_or_else(invalid)?;
        let mut tags = Vec::new();
        if let Some(input) = body.get("tags") {
            let list = input
                .as_array()
                .filter(|l| l.len() <= 64)
                .ok_or_else(invalid)?;
            for tag in list {
                tags.push(tags::slug(tag).ok_or_else(invalid)?);
            }
        }
        let tables = tables::parse(markdown, &[]);
        if let Some(unknown) = tags
            .iter()
            .chain(table_tags(&tables))
            .find(|t| !self.vocab.has(t))
        {
            return Err(bad(format!(
                "This instance has no tag called \"{unknown}\"."
            )));
        }
        if let Some(problem) = tables::link_problems(&tables).first() {
            return Err(bad(problem));
        }
        let tags = self.vocab.known(&tags);
        if self.r.method() == "POST" {
            let id = self.insert(name, markdown, &tags)?;
            return Ok(Output::json(
                201,
                json!({"set":{"id":format!("custom:{id}"),"tags":tags,"tables":tables.len()}}),
            ));
        }
        let id = self
            .r
            .param("setId")
            .trim()
            .parse::<i64>()
            .map_err(|_| no_set())?;
        let changes=self.r.db.execute("UPDATE table_sets SET name=?,markdown=?,tags_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![name,markdown,serde_json::to_string(&tags)?,id])?;
        if changes == 0 {
            return Err(no_set());
        }
        Ok(Output::empty(204))
    }
    pub(super) fn duplicate(&mut self) -> Result<Output> {
        self.edit()?;
        let set = self.find()?;
        let (markdown, tags) = if let Some(record) = set.custom {
            (record.markdown, set.tags)
        } else {
            (
                tables::serialize_set(&set.tables, Some(&set.name)),
                self.vocab.known(table_tags(&set.tables)),
            )
        };
        let id = self.insert(&format!("{} copy", set.name), &markdown, &tags)?;
        Ok(Output::json(
            201,
            json!({"set":{"id":format!("custom:{id}")}}),
        ))
    }
    pub(super) fn delete(&self) -> Result<Output> {
        self.edit()?;
        let id = self
            .r
            .param("setId")
            .trim()
            .parse::<i64>()
            .map_err(|_| no_set())?;
        if self
            .r
            .db
            .execute("DELETE FROM table_sets WHERE id=?", [id])?
            == 0
        {
            return Err(no_set());
        }
        Ok(Output::empty(204))
    }
}
