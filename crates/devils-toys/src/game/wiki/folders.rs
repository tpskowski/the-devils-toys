use super::*;
fn duplicate(e: rusqlite::Error) -> anyhow::Error {
    match &e {
        rusqlite::Error::SqliteFailure(code, _)
            if code.extended_code.get() == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE =>
        {
            reject(409, "A folder with that name already exists here.")
        }
        _ => e.into(),
    }
}

impl Wiki<'_, '_> {
    fn folder(&self, id: i64) -> Result<Option<Value>> {
        Ok(api::rows(
            self.db,
            &format!("SELECT {FOLDER} FROM wiki_folders WHERE room_id=? AND id=?"),
            [self.room, id],
        )?
        .pop())
    }
    pub(super) fn writable(&self, id: Option<i64>) -> Result<bool> {
        let Some(id) = id else { return Ok(true) };
        Ok(self
            .folder(id)?
            .is_some_and(|v| self.gm || v["ownerAccountId"] == self.user))
    }
    pub(super) fn folder_change(&self) -> Result<Output> {
        let b = self.g.body();
        let mut id = self.g.id("folderId");
        let create = self.g.method() == "POST";
        let mut old = Value::Null;
        if !create {
            old = self
                .folder(id)?
                .filter(|v| self.gm || v["ownerAccountId"] == self.user)
                .ok_or_else(|| missing("Folder not found."))?;
            if self.g.method() == "DELETE" {
                if self.db.query_row("SELECT EXISTS(SELECT 1 FROM wiki_folders WHERE parent_id=?1 UNION ALL SELECT 1 FROM wiki_pages WHERE folder_id=?1)",[id],|r|r.get::<_,bool>(0))?{
                    return Err(reject(409,"Empty this folder before deleting it."))
                }
                self.db
                    .execute("DELETE FROM wiki_folders WHERE id=?", [id])?;
                return Ok(Output::empty(204));
            }
        }
        let invalid = || {
            bad(if create {
                "Give the folder a valid name."
            } else {
                "Provide a valid folder change."
            })
        };
        if !optional_id(b, "parentId")
            || !valid_order(b)
            || !["name", "parentId", "sortOrder"]
                .iter()
                .any(|&key| b.get(key).is_some())
        {
            return Err(invalid());
        }
        let name = if create || b.get("name").is_some() {
            let name = api::bounded(&b["name"], 1, 120).map_err(|_| invalid())?;
            if !text::safe_name(name) {
                return Err(invalid());
            }
            name
        } else {
            old["name"].as_str().context("Missing folder name")?
        };
        let parent = b.get("parentId").unwrap_or(&old["parentId"]).as_i64();
        let order = b
            .get("sortOrder")
            .unwrap_or(&old["sortOrder"])
            .as_i64()
            .unwrap_or(0);
        if b.get("parentId").is_some() {
            if !self.writable(parent)? {
                return Err(missing("Parent folder not found."));
            }
            if !create {
                let mut current = parent;
                let cycle = || bad("A folder cannot contain itself.");
                let mut seen = HashSet::from([id]);
                while let Some(key) = current {
                    if !seen.insert(key) {
                        return Err(cycle());
                    }
                    current = self.folder(key)?.ok_or_else(cycle)?["parentId"].as_i64();
                }
            }
        }
        if create {
            self.db.execute("INSERT INTO wiki_folders(room_id,parent_id,name,sort_order,owner_account_id) VALUES(?,?,?,?,?)",
               params![self.room,parent,name,order,self.user]).map_err(duplicate)?;
            id = self.db.last_insert_rowid();
        } else {
            self.db.execute("UPDATE wiki_folders SET name=?,parent_id=?,sort_order=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![name,parent,order,id]).map_err(duplicate)?;
        }
        Ok(Output::json(
            if create { 201 } else { 200 },
            json!({"folder":self.folder(id)?.context("Missing folder")?}),
        ))
    }
}
