//! Table authoring vocabulary. The caller holds an immediate transaction for
//! every mutation, including both the reference rewrite and vocabulary update.
use super::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Tag {
    pub slug: String,
    pub label: String,
    #[serde(default)]
    pub builtin: bool,
    #[serde(default)]
    pub sort_order: i64,
}
pub(super) struct Vocabulary(pub Vec<Tag>);
impl Vocabulary {
    pub fn read(db: &Connection) -> Result<Self> {
        let mut stmt = db.prepare_cached(
            "SELECT slug,label,builtin,sort_order FROM table_tags ORDER BY sort_order,slug",
        )?;
        let items = stmt.query_map([], |row| {
            Ok(Tag {
                slug: row.get(0)?,
                label: row.get(1)?,
                builtin: row.get(2)?,
                sort_order: row.get(3)?,
            })
        })?;
        Ok(Self(items.collect::<rusqlite::Result<_>>()?))
    }
    pub fn has(&self, slug: &str) -> bool {
        self.0.iter().any(|tag| tag.slug == slug)
    }
    pub fn known<'a>(&self, input: impl IntoIterator<Item = &'a String>) -> Vec<String> {
        let wanted: HashSet<_> = input.into_iter().collect();
        self.0
            .iter()
            .filter(|item| wanted.contains(&item.slug))
            .map(|item| item.slug.clone())
            .collect()
    }
    pub fn next(&self) -> i64 {
        self.0.last().map_or(0, |t| t.sort_order + 1)
    }
    fn get(&self, slug: &str) -> Result<&Tag> {
        self.0
            .iter()
            .find(|t| t.slug == slug)
            .ok_or_else(|| missing("Tag not found."))
    }
}
pub(super) fn slug(value: &Value) -> Option<String> {
    let slug = value.as_str()?.trim().to_lowercase();
    (slug.len() <= 40 && api::slug(&slug)).then_some(slug)
}
fn label(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| (1..=60).contains(&s.encode_utf16().count()))
}
fn exists() -> anyhow::Error {
    reject(409, "That tag already exists.")
}
fn replace(tags: &[String], from: &str, into: Option<&str>) -> Vec<String> {
    let mut used = HashSet::new();
    tags.iter()
        .filter_map(|s| if s == from { into } else { Some(s.as_str()) })
        .filter(|s| used.insert(*s))
        .map(str::to_owned)
        .collect()
}
impl Editor<'_> {
    pub(super) fn usage(&mut self) -> Result<Output> {
        let sets = self.sets(None, true)?;
        let tags = self
            .vocab
            .0
            .iter()
            .map(|tag| {
                let mut item = json!(tag);
                let set_count = sets
                    .iter()
                    .filter(|set| set.tags.contains(&tag.slug))
                    .count();
                let table_count = sets
                    .iter()
                    .flat_map(|set| set.tables.iter().take(set.usage_count))
                    .filter(|t| t.tags.contains(&tag.slug))
                    .count();
                item["usage"] = json!({"sets":set_count,"tables":table_count});
                item
            })
            .collect::<Vec<_>>();
        Ok(Output::ok(json!({"tags":tags})))
    }
    pub(super) fn add_tag(&self) -> Result<Output> {
        self.edit()?;
        let invalid =
            || bad("A tag needs a name and a slug of lower-case words joined by hyphens.");
        let id = slug(&self.r.body()["slug"]).ok_or_else(invalid)?;
        let label = label(&self.r.body()["label"]).ok_or_else(invalid)?;
        if self.vocab.has(&id) {
            return Err(exists());
        }
        let next = self.vocab.next();
        self.r.db.execute(
            "INSERT INTO table_tags(slug,label,builtin,sort_order) VALUES(?,?,0,?)",
            params![id, label, next],
        )?;
        Ok(Output::json(
            201,
            json!({"tag":{"slug":id,"label":label,"builtin":false,"sortOrder":next}}),
        ))
    }
    fn rewrite(&self, from: &str, into: Option<&str>) -> Result<()> {
        let mut update = self
            .r
            .db
            .prepare_cached("UPDATE table_sets SET tags_json=?,markdown=? WHERE id=?")?;
        for record in sets::custom(self.r.db)? {
            let tags = replace(&record.tags, from, into);
            let mut markdown = record.markdown;
            let mut changed = tags != record.tags;
            for mut table in tables::parse(&markdown, &[]).into_iter().rev() {
                if table.tags.iter().any(|s| s == from) {
                    table.tags = replace(&table.tags, from, into);
                    markdown = table.splice(&markdown)?;
                    changed = true;
                }
            }
            if changed {
                update.execute(params![serde_json::to_string(&tags)?, markdown, record.id])?;
            }
        }
        Ok(())
    }
    pub(super) fn edit_tag(&self) -> Result<Output> {
        let from = self.r.param("slug");
        let invalid = || bad("Give the tag a name, a slug, or both.");
        let body = self.r.body().as_object().ok_or_else(invalid)?;
        let id = body
            .get("slug")
            .map(|v| slug(v).ok_or_else(invalid))
            .transpose()?;
        let to = id.as_deref().unwrap_or(from);
        let name = body
            .get("label")
            .map(|v| label(v).ok_or_else(invalid))
            .transpose()?;
        if from == to {
            self.edit()?
        } else {
            self.admin()?
        }
        let existing = self.vocab.get(from)?;
        if from != to {
            if existing.builtin {
                return Err(bad(
                    "A built-in tag keeps its slug; its name can still be changed.",
                ));
            }
            if self.vocab.has(to) {
                return Err(exists());
            }
            self.rewrite(from, Some(to))?;
        }
        if name.is_some() || from != to {
            self.r.db.execute(
                "UPDATE table_tags SET slug=?,label=? WHERE slug=?",
                params![to, name.unwrap_or(&existing.label), from],
            )?;
        }
        Ok(Output::empty(204))
    }
    pub(super) fn merge_tag(&self) -> Result<Output> {
        self.admin()?;
        let from = self.r.param("slug");
        let to = slug(&self.r.body()["into"]).ok_or_else(|| bad("Name the tag to merge into."))?;
        if from == to {
            return Err(bad("A tag cannot merge into itself."));
        }
        self.vocab.get(from)?;
        if !self.vocab.has(&to) {
            return Err(missing("The tag to merge into does not exist."));
        }
        self.rewrite(from, Some(&to))?;
        self.r
            .db
            .execute("DELETE FROM table_tags WHERE slug=? AND builtin=0", [from])?;
        Ok(Output::empty(204))
    }
    pub(super) fn delete_tag(&self) -> Result<Output> {
        self.admin()?;
        let from = self.r.param("slug");
        if self.vocab.get(from)?.builtin {
            return Err(bad("A built-in tag cannot be retired."));
        }
        self.rewrite(from, None)?;
        self.r
            .db
            .execute("DELETE FROM table_tags WHERE slug=?", [from])?;
        Ok(Output::empty(204))
    }
}
