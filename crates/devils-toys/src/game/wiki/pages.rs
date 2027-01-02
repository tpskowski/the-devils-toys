use super::*;
use crate::uploads;
use std::io::Read;

impl Wiki<'_, '_> {
    fn unique_slug(&self, title: &str) -> Result<String> {
        let root = text::slug(title);
        let mut slug = root.clone();
        let mut q = self
            .db
            .prepare_cached("SELECT EXISTS(SELECT 1 FROM wiki_pages WHERE room_id=? AND slug=?)")?;
        let mut n = 2;
        while q.query_row(params![self.room, slug], |r| r.get::<_, bool>(0))? {
            let suffix = format!("-{n}");
            slug = format!("{}{suffix}", &root[..root.len().min(80 - suffix.len())]);
            n += 1;
        }
        Ok(slug)
    }
    pub(super) fn reference(&self) -> Result<Output> {
        self.require_gm()?;
        let missing_ref = || missing("Markdown reference not found.");
        let (name, stored) = self
            .db
            .query_row(
                "SELECT filename,stored_name FROM media WHERE room_id=? AND id=? AND
               COALESCE(category,kind)='reference' AND mime_type='text/markdown' AND size<=?",
                params![self.room, self.g.id("mediaId"), LIMIT as i64],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?
            .ok_or_else(missing_ref)?;
        let path = uploads::path(&self.g.config.paths, &stored).map_err(|_| missing_ref())?;
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .map_err(|_| missing_ref())?
            .take((LIMIT + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| missing_ref())?;
        let markdown = String::from_utf8_lossy(&bytes);
        if markdown.len() > LIMIT {
            return Err(reject(413, "Reference is too large for a wiki page."));
        }
        let name = std::path::Path::new(&name)
            .file_stem()
            .and_then(|v| v.to_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Reference");
        self.save(
            &json!({"title":api::clip(name,160),"markdown":markdown}),
            None,
            true,
        )
    }
    pub(super) fn write(&self, edit: bool) -> Result<Output> {
        let body = self.g.body();
        let invalid = || {
            bad(if edit {
                "Provide a revision and at least one valid page change."
            } else {
                "Give the page a title and valid content."
            })
        };
        if (!edit || body.get("title").is_some()) && api::bounded(&body["title"], 1, 160).is_err()
            || !valid_order(body)
            || !optional_id(body, "folderId")
            || !optional_id(body, "mapMediaId")
            || body.get("markdown").is_some_and(|v| {
                !v.as_str()
                    .is_some_and(|s| s.encode_utf16().count() <= LIMIT)
            })
            || edit
                && (body["revision"].as_u64().is_none()
                    || !["title", "markdown", "folderId", "sortOrder", "mapMediaId"]
                        .iter()
                        .any(|&key| body.get(key).is_some()))
        {
            return Err(invalid());
        }
        let page = edit
            .then(|| self.page(self.g.param("slug"), true))
            .transpose()?;
        if !self.writable(body["folderId"].as_i64())? {
            return Err(missing("Folder not found."));
        }
        if body.get("mapMediaId").is_some() && !self.gm {
            return Err(reject(403, "Only the room GM can bind a map legend."));
        }
        if let Some(media) = body["mapMediaId"].as_i64() {
            self.map(media)?;
            let except = page.as_ref().and_then(|p| p["id"].as_i64());
            if self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM wiki_pages WHERE map_media_id=? AND id IS NOT ?)",
                params![media, except],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(reject(409, "That map already has a legend page."));
            }
        }
        if let Some(old) = page.as_ref()
            && old["revision"] != body["revision"]
        {
            return Ok(Output::json(
                409,
                json!({"error":"This page changed while you were editing. Review the latest page and try again.",
                "page":self.read(old.clone())?}),
            ));
        }
        self.save(body, page, false)
    }
    fn save(&self, body: &Value, old: Option<Value>, reference: bool) -> Result<Output> {
        let create = old.is_none();
        let old = old.unwrap_or(Value::Null);
        let field = |name: &str| body.get(name).unwrap_or(&old[name]);
        let title = field("title").as_str().context("Missing title")?.trim();
        let folder = field("folderId").as_i64();
        let media = field("mapMediaId").as_i64();
        let order = field("sortOrder").as_i64().unwrap_or(0);
        let source = field("markdown").as_str().unwrap_or_default();
        let (markdown, links) = self.resolve(
            source,
            mentions::Action::Write {
                previous: old["markdown"].as_str(),
                reference,
            },
        )?;
        let (id, slug) = if create {
            let slug = self.unique_slug(title)?;
            self.db.execute("INSERT INTO wiki_pages(room_id,folder_id,slug,title,markdown,map_media_id,sort_order,owner_account_id) VALUES(?,?,?,?,?,?,?,?)",
                params![self.room,folder,slug,title,markdown,media,order,self.user])?;
            (self.db.last_insert_rowid(), slug)
        } else {
            let id = old["id"].as_i64().context("Missing page ID")?;
            if self.db.execute("UPDATE wiki_pages SET title=?,markdown=?,folder_id=?,sort_order=?,map_media_id=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?",
              params![title,markdown,folder,order,media,id,old["revision"].as_i64()])?==0{return Err(reject(409,"This page changed while you were editing."))}
            (id, old["slug"].as_str().context("Missing slug")?.to_owned())
        };
        mentions::replace(self.db, id, links)?;
        Ok(Output::json(
            if create { 201 } else { 200 },
            json!({"page":self.read(self.page(&slug,false)?)?}),
        ))
    }
}
