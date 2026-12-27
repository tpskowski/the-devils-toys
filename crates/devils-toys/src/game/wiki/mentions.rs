//! Parse with the same remark plug-in as the browser, then resolve references
//! against the *current* viewer. The stored index is never an access grant.
use super::*;
use text::Span;

pub(super) enum Action<'a> {
    Read,
    Write {
        previous: Option<&'a str>,
        reference: bool,
    },
}
#[derive(Default, Clone)]
pub(super) struct Link {
    kind: String,
    pc: Option<i64>,
    npc: Option<i64>,
    follower: Option<i64>,
    asset: Option<i64>,
    item: Option<String>,
    local: Option<i64>,
    page: Option<i64>,
}
pub(super) fn replace(db: &Connection, id: i64, links: Vec<Link>) -> Result<()> {
    db.execute("DELETE FROM wiki_mentions WHERE page_id=?", [id])?;
    let mut stmt=db.prepare_cached("INSERT INTO wiki_mentions(page_id,kind,character_id,npc_id,hireling_id,media_id,item_id,room_item_id,target_page_id,sort_order)
       VALUES(?,?,?,?,?,?,?,?,?,?)")?;
    for (i, x) in links.into_iter().enumerate() {
        stmt.execute(params![
            id, x.kind, x.pc, x.npc, x.follower, x.asset, x.item, x.local, x.page, i as i64
        ])?;
    }
    Ok(())
}
pub(in crate::game) fn positive_number(target: &str) -> Option<i64> {
    let text = target.trim();
    let value = match text.as_bytes() {
        [b'0', radix @ (b'x' | b'X' | b'o' | b'O' | b'b' | b'B'), ..] => {
            let base = match radix {
                b'x' | b'X' => 16,
                b'b' | b'B' => 2,
                _ => 8,
            };
            i64::from_str_radix(&text[2..], base).ok()?
        }
        _ => {
            let n = text.parse::<f64>().ok()?;
            if n.fract() != 0. {
                return None;
            }
            n as i64
        }
    };
    (1..=9_007_199_254_740_991)
        .contains(&value)
        .then_some(value)
}
impl Wiki<'_, '_> {
    fn items(&self) -> Result<&serde_json::Map<String, Value>> {
        if let Some(items) = self.items.get() {
            return Ok(items);
        }
        let system =
            self.db
                .query_row("SELECT system FROM rooms WHERE id=?", [self.room], |r| {
                    r.get::<_, String>(0)
                })?;
        let labels = self
            .g
            .invoke("itemLabels", &json!({"system":system,"room":self.room}))?;
        let mut items = serde_json::Map::new();
        for pair in labels.as_array().context("Invalid item labels")? {
            items.insert(
                pair[0].as_str().context("Missing item ID")?.into(),
                pair[1].clone(),
            );
        }
        Ok(self.items.get_or_init(|| items))
    }
    fn link(&self, span: &Span) -> Result<Option<Link>> {
        let mut link = Link {
            kind: span.kind.clone(),
            ..Link::default()
        };
        let target = span.target.trim();
        if target.is_empty() {
            return Ok(None);
        }
        let Some(id) = positive_number(target)
            .or_else(|| matches!(span.kind.as_str(), "page" | "item").then_some(0))
        else {
            return Ok(None);
        };
        match span.kind.as_str(){
            "page" if target.encode_utf16().count()<=160=>{
                link.page=self.db.prepare_cached("SELECT id FROM wiki_pages WHERE room_id=? AND slug=? AND (? OR owner_account_id=? OR visible=1)")?
                    .query_row(params![self.room,target,self.gm,self.user],|r|r.get(0)).optional()?;
                if link.page.is_none(){return Ok(None)}
            }
            "item" if target.encode_utf16().count()<=300 && self.items()?.contains_key(target)=>{
                link.item=Some(target.to_string());
                link.local=self.db.prepare_cached("SELECT id FROM room_items WHERE room_id=? AND item_id=?")?.query_row(params![self.room,target],|r|r.get(0)).optional()?;
            }
            "pc" if self.character(id)? =>link.pc=Some(id),
            "npc" if self.db.prepare_cached("SELECT EXISTS(SELECT 1 FROM custom_npcs WHERE id=? AND room_id=? AND spawned=0 AND (? OR revealed=1))")?.query_row(params![id,self.room,self.gm],|r|r.get::<_,bool>(0))?=>link.npc=Some(id),
            "asset" if self.db.prepare_cached("SELECT EXISTS(SELECT 1 FROM media WHERE id=? AND room_id=? AND (? OR visible=1))")?.query_row(params![id,self.room,self.gm],|r|r.get::<_,bool>(0))?=>link.asset=Some(id),
            "follower" if self.db.prepare_cached("SELECT EXISTS(SELECT 1 FROM group_hirelings WHERE id=? AND room_id=?)")?.query_row([id,self.room],|r|r.get::<_,bool>(0))?=>link.follower=Some(id),
            _=>return Ok(None)
        }
        Ok(Some(link))
    }
    fn character(&self, id: i64) -> Result<bool> {
        characters::visible(
            self.g,
            self.room,
            id,
            if self.gm { "gm" } else { "player" },
            false,
        )
    }
    fn spans(&self, markdown: &str) -> Result<Vec<Span>> {
        if !markdown.contains(':') {
            return Ok(vec![]);
        }
        Ok(serde_json::from_value(
            self.g.invoke("wikiSpans", &json!(markdown))?,
        )?)
    }
    pub(super) fn resolve(&self, markdown: &str, action: Action) -> Result<(String, Vec<Link>)> {
        let spans = self.spans(markdown)?;
        let mut previous_keys = None;
        let mut edits = Vec::new();
        let mut links = Vec::new();
        let mut cache = std::collections::HashMap::new();
        for span in &spans {
            let key = (&span.kind, &span.target);
            let link = match cache.entry(key) {
                std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
                std::collections::hash_map::Entry::Vacant(e) => e.insert(self.link(span)?),
            };
            if let Some(link) = link {
                if matches!(action, Action::Write { .. }) {
                    links.push(link.clone())
                }
            } else {
                if let Action::Write {
                    previous,
                    reference,
                } = action
                {
                    if previous_keys.is_none() {
                        previous_keys = Some(
                            self.spans(previous.unwrap_or_default())?
                                .into_iter()
                                .map(|s| (s.kind, s.target, s.label))
                                .collect::<HashSet<_>>(),
                        );
                    }
                    if !previous_keys.as_ref().unwrap().contains(&(
                        span.kind.clone(),
                        span.target.clone(),
                        span.label.clone(),
                    )) {
                        return Err(bad(if reference {
                            "That reference mentions a target the room cannot resolve."
                        } else {
                            "A page cannot mention a target you cannot read."
                        }));
                    }
                }
                edits.push((span, span.label.as_str()));
            }
        }
        Ok((
            if edits.is_empty() {
                markdown.to_owned()
            } else {
                text::replace(markdown, edits)?
            },
            links,
        ))
    }
    pub(super) fn read(&self, mut page: Value) -> Result<Value> {
        let (visible, _) = self.resolve(
            page["markdown"].as_str().context("Missing Markdown")?,
            Action::Read,
        )?;
        page["markdown"] = Value::String(visible);
        Ok(page)
    }
    pub(super) fn suggestions(&self) -> Result<Output> {
        let query = self.g.data["query"]
            .get("q")
            .map(|v| api::bounded(v, 0, 120))
            .transpose()
            .map_err(|_| bad("Enter a valid mention search."))?
            .unwrap_or_default();
        let like = format!(
            "%{}%",
            query
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        let mut result = Vec::new();
        let mut q=self.db.prepare_cached("SELECT c.id,c.name FROM characters c JOIN rooms r ON r.id=? AND r.system=c.system WHERE c.name LIKE ? ESCAPE '\\' ORDER BY c.name COLLATE NOCASE,c.id")?;
        let mut rows = q.query(params![self.room, like])?;
        while let Some(r) = rows.next()? {
            let id = r.get::<_, i64>(0)?;
            if self.character(id)? {
                result.push(json!({"kind":"pc","id":id,"label":r.get::<_,String>(1)?}));
            }
            if result.len() == 80 {
                break;
            }
        }
        for (kind, table, name, scope) in [
            (
                "npc",
                "custom_npcs",
                "name",
                "spawned=0 AND (?3 OR revealed=1)",
            ),
            ("follower", "group_hirelings", "name", "1"),
            (
                "asset",
                "media",
                "COALESCE(NULLIF(display_name,''),filename)",
                "(?3 OR visible=1)",
            ),
            (
                "page",
                "wiki_pages",
                "title",
                "(?3 OR visible=1 OR owner_account_id=?4)",
            ),
        ] {
            let key = if kind == "page" { "slug" } else { "id" };
            let sql = format!(
                "SELECT {key},{name} AS label FROM {table} WHERE room_id=?1 AND {scope} AND {name} LIKE ?2 ESCAPE '\\' ORDER BY label COLLATE NOCASE,id LIMIT 80"
            );
            let mut entries = match kind {
                "follower" => api::rows(self.db, &sql, params![self.room, like])?,
                "page" => api::rows(self.db, &sql, params![self.room, like, self.gm, self.user])?,
                _ => api::rows(self.db, &sql, params![self.room, like, self.gm])?,
            };
            for entry in &mut entries {
                entry["kind"] = json!(kind)
            }
            result.append(&mut entries);
        }
        let query = query.to_lowercase();
        for (id, label) in self.items()? {
            if label
                .as_str()
                .is_some_and(|s| s.to_lowercase().contains(&query))
            {
                result.push(json!({"kind":"item","id":id,"label":label}));
            }
        }
        let cmp = api::collator();
        result.sort_by(|a, b| {
            let order = |key: &str| {
                cmp.compare(
                    a[key].as_str().unwrap_or_default(),
                    b[key].as_str().unwrap_or_default(),
                )
            };
            order("label").then_with(|| order("kind"))
        });
        result.truncate(80);
        Ok(Output::ok(json!({"mentionables":result})))
    }
}

/// Portable references have already been rewritten. PC references stay out
/// of the index, and a hand-edited numeric ID may only index this room.
pub(in crate::game) fn campaign_links(g: &Game, id: i64, markdown: &str) -> Result<()> {
    let mut links = Vec::new();
    if markdown.contains(':') {
        let spans: Vec<Span> = serde_json::from_value(g.invoke("wikiSpans", &json!(markdown))?)?;
        for span in spans {
            let mut link = Link {
                kind: span.kind.clone(),
                ..Default::default()
            };
            match span.kind.as_str() {
                "npc" | "follower" | "asset" => {
                    let Some(target) = positive_number(&span.target) else {
                        continue;
                    };
                    let (table, slot) = match span.kind.as_str() {
                        "npc" => ("custom_npcs", &mut link.npc),
                        "follower" => ("group_hirelings", &mut link.follower),
                        _ => ("media", &mut link.asset),
                    };
                    if !g.db.query_row(
                        &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id=? AND room_id=?)"),
                        [target, g.room()],
                        |r| r.get::<_, bool>(0),
                    )? {
                        continue;
                    }
                    *slot = Some(target)
                }
                "page" => {
                    link.page =
                        g.db.query_row(
                            "SELECT id FROM wiki_pages WHERE room_id=? AND slug=?",
                            params![g.room(), span.target],
                            |r| r.get(0),
                        )
                        .optional()?;
                    if link.page.is_none() {
                        continue;
                    }
                }
                "item" => {
                    link.local =
                        g.db.query_row(
                            "SELECT id FROM room_items WHERE room_id=? AND item_id=?",
                            params![g.room(), span.target],
                            |r| r.get(0),
                        )
                        .optional()?;
                    link.item = Some(span.target)
                }
                _ => continue,
            }
            links.push(link)
        }
    }
    replace(g.db, id, links)
}
