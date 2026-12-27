//! Allocate all pages before rewriting links. A cycle of links is legal.
//! Folder ancestry, on the other hand, must always terminate.
use super::*;

fn source(page: &Value) -> String {
    digest(&[
        text(&page["markdown"]),
        text(&page["title"]),
        &n(&page["sortOrder"]).to_string(),
        if page["visible"] == true { "1" } else { "0" },
        text(&page["map"]),
    ])
}
fn parent(path: &str) -> &str {
    path.strip_prefix("wiki/")
        .unwrap_or(path)
        .rsplit_once('/')
        .map_or("", |(p, _)| p)
}
fn folders(g: &Game, c: &Campaign) -> Result<(HashMap<String, i64>, usize)> {
    let mut paths = c.folder_paths();
    let col = api::collator();
    paths.sort_by(|a, b| {
        a.matches('/')
            .count()
            .cmp(&b.matches('/').count())
            .then_with(|| col.compare(a, b))
    });
    let declared = c
        .folders
        .iter()
        .map(|v| (text(&v["path"]), n(&v["sortOrder"])))
        .collect::<HashMap<_, _>>();
    let mut ids = HashMap::new();
    let mut added = 0;
    for path in paths {
        let (parent, name) = path
            .rsplit_once('/')
            .map_or((None, path.as_str()), |(p, n)| (ids.get(p).copied(), n));
        let held=g.db.query_row("SELECT id,owner_account_id FROM wiki_folders WHERE room_id=? AND COALESCE(parent_id,0)=COALESCE(?,0) AND name=? COLLATE NOCASE",params![g.room(),parent,name],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,Option<i64>>(1)?))).optional()?;
        let id = if let Some((id, account)) = held {
            if account != Some(g.user.id) {
                return Err(bad(format!(
                    "The campaign's wiki folder \"{path}\" conflicts with a folder owned by another account."
                )));
            }
            id
        } else {
            g.db.execute("INSERT INTO wiki_folders(room_id,parent_id,name,sort_order,owner_account_id) VALUES(?,?,?,?,?)",params![g.room(),parent,name,declared.get(path.as_str()).copied().unwrap_or_default(),g.user.id])?;
            added += 1;
            g.db.last_insert_rowid()
        };
        ids.insert(path, id);
    }
    Ok((ids, added))
}
fn folder_path(g: &Game, mut id: i64) -> Result<String> {
    let mut chain = vec![];
    let mut seen = HashSet::new();
    while id != 0 {
        if !seen.insert(id) {
            return Err(bad("The wiki contains a folder cycle."));
        }
        let Some((name, parent)) =
            g.db.query_row(
                "SELECT name,parent_id FROM wiki_folders WHERE id=? AND room_id=?",
                [id, g.room()],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?)),
            )
            .optional()?
        else {
            return Ok(String::new());
        };
        chain.push(name);
        id = parent.unwrap_or_default()
    }
    chain.reverse();
    Ok(chain.join("/"))
}
fn state(g: &Game, id: i64) -> Result<Option<String>> {
    let Some(row)=api::rows(g.db,"SELECT title,markdown,folder_id,sort_order,visible,map_media_id FROM wiki_pages WHERE id=? AND room_id=?",[id,g.room()])?.pop()else{return Ok(None)};
    Ok(Some(digest(&[
        text(&row["title"]),
        text(&row["markdown"]),
        &folder_path(g, n(&row["folder_id"]))?,
        &row["sort_order"].to_string(),
        &row["visible"].to_string(),
        &row["map_media_id"]
            .as_i64()
            .map(|v| v.to_string())
            .unwrap_or_default(),
    ])))
}
fn new_slug(path: &str, title: &str, slugs: &mut HashSet<String>) -> String {
    let filename = path.rsplit('/').next().unwrap_or_default();
    let base = filename
        .rsplit_once('.')
        .map(|v| v.0)
        .filter(|v| !v.is_empty())
        .unwrap_or(title);
    let mut root = export::base(base, "page");
    root.truncate(70);
    let mut slug = root.clone();
    let mut i = 1;
    while !slugs.insert(slug.clone()) {
        i += 1;
        slug = format!("{root}-{i}")
    }
    slug
}
impl Writer {
    pub(super) fn wiki(&mut self, g: &Game, c: &Campaign) -> Result<usize> {
        if c.pages.is_empty() && c.folders.is_empty() {
            return Ok(0);
        }
        let (folders, added) = folders(g, c)?;
        let mut held = api::rows(
            g.db,
            "SELECT slug FROM wiki_pages WHERE room_id=?",
            [g.room()],
        )?
        .iter()
        .map(|r| text(&r["slug"]).to_owned())
        .collect::<HashSet<_>>();
        let mut ids = HashMap::new();
        let mut writable = Vec::new();
        let counts = &mut self.report.wiki;
        for page in &c.pages {
            let path = text(&page["path"]);
            let title = text(&page["title"]);
            let src = source(page);
            let verdict = self.ledger.verdict("wiki", path, &src, |id| state(g, id))?;
            let (id, slug) = if let Some(id) = verdict.id() {
                (
                    id,
                    g.db.query_row(
                        "SELECT slug FROM wiki_pages WHERE id=? AND room_id=?",
                        [id, g.room()],
                        |r| r.get::<_, String>(0),
                    )?,
                )
            } else {
                let slug = new_slug(path, title, &mut held);
                g.db.execute("INSERT INTO wiki_pages(room_id,folder_id,slug,title,markdown,visible,map_media_id,sort_order,owner_account_id) VALUES(?,?,?,?,'',?,?,?,?)",params![g.room(),folders.get(parent(path)),slug,title,page["visible"]==true,self.media.get(text(&page["map"])),n(&page["sortOrder"]),g.user.id])?;
                (g.db.last_insert_rowid(), slug)
            };
            ids.insert(path, (id, slug));
            match verdict {
                Verdict::Unchanged(_) => {
                    self.ledger.record(
                        "wiki",
                        path,
                        id,
                        &src,
                        &state(g, id)?.context("Missing Wiki page")?,
                    );
                    counts.unchanged += 1
                }
                Verdict::Edited(_) => {
                    self.ledger.keep("wiki", path);
                    counts.skipped += 1
                }
                _ => {
                    counts.write(matches!(verdict, Verdict::Updatable(_)));
                    writable.push((page, id, src))
                }
            }
        }
        for (page, id, src) in writable {
            let path = text(&page["path"]);
            let markdown = mentions::rewrite(g, text(&page["markdown"]), "path", |d| {
                let key = d.span.target.as_str();
                let kind = d.span.kind.as_str();
                let number = match kind {
                    "npc" => self.npcs.get(key),
                    "follower" => self.hirelings.get(key),
                    "asset" => self.media.get(key),
                    _ => None,
                };
                if let Some(target) = number {
                    return d.retarget("id", &target.to_string());
                }
                if kind == "page"
                    && let Some((_, slug)) = ids.get(key)
                {
                    return d.retarget("slug", slug);
                }
                if kind == "item"
                    && let Some(item) = self.items.get(key)
                {
                    return d.retarget("id", item);
                }
                self.report.skipped.push(format!(
                    "{path}: \"{key}\" could not be resolved, so its mention is plain text."
                ));
                Ok(d.span.label.clone())
            })?;
            let folder = parent(path);
            let map = self.media.get(text(&page["map"]));
            let title = text(&page["title"]);
            let visible = page["visible"] == true;
            let sort = n(&page["sortOrder"]);
            g.db.execute("UPDATE wiki_pages SET title=?,markdown=?,folder_id=?,visible=?,map_media_id=?,sort_order=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=?",params![title,markdown,folders.get(folder),visible,map,sort,id,g.room()])?;
            wiki::campaign_links(g, id, &markdown)?;
            self.ledger.record(
                "wiki",
                path,
                id,
                &src,
                &digest(&[
                    title,
                    &markdown,
                    folder,
                    &sort.to_string(),
                    if visible { "1" } else { "0" },
                    &map.map(i64::to_string).unwrap_or_default(),
                ]),
            );
        }
        Ok(added)
    }
}
