//! Room Wiki. Enforce reader scope before reading contents or resolving
//! links. Handle page edits, mention rows and optimistic revisions together.
mod folders;
mod mentions;
pub(super) use mentions::{campaign_links, positive_number};
mod pages;

use super::*;
use devils_rules::wiki as text;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::cell::OnceCell;
use std::collections::HashSet;

const PAGE:&str="id,room_id AS roomId,folder_id AS folderId,slug,title,visible,map_media_id AS mapMediaId,
 sort_order AS sortOrder,revision,owner_account_id AS ownerAccountId,created_at AS createdAt,updated_at AS updatedAt";
const FOLDER: &str = "id,room_id AS roomId,parent_id AS parentId,name,sort_order AS sortOrder,
 owner_account_id AS ownerAccountId,created_at AS createdAt,updated_at AS updatedAt";
const LIMIT: usize = 256 * 1024;

pub(super) fn supports(path: &str) -> bool {
    path == "/api/rooms/:roomId/wiki"
        || path.starts_with("/api/rooms/:roomId/wiki/")
        || path == "/api/rooms/:roomId/maps/:mediaId/legend"
}
struct Wiki<'a, 'g> {
    g: &'a Game<'g>,
    db: &'a Connection,
    room: i64,
    user: i64,
    gm: bool,
    items: OnceCell<serde_json::Map<String, Value>>,
}
pub(super) fn handle(g: &Game) -> Result<Output> {
    let room = g.room();
    let denied = || missing("Wiki not found.");
    let role = g.access(room)?.ok_or_else(denied)?;
    if !g
        .db
        .query_row("SELECT wiki_enabled FROM rooms WHERE id=?", [room], |r| {
            r.get::<_, bool>(0)
        })?
    {
        return Err(denied());
    }
    let wiki = Wiki {
        g,
        db: g.db,
        room,
        user: g.user.id,
        gm: role == "gm",
        items: OnceCell::new(),
    };
    let path = g.resource();
    if g.method() == "GET" {
        return match path {
            "/api/rooms/:roomId/wiki" => wiki.list(),
            "/api/rooms/:roomId/wiki/search" => wiki.search(),
            "/api/rooms/:roomId/wiki/mentionables" => wiki.suggestions(),
            _ => Ok(Output::ok(
                json!({"page":wiki.read(wiki.page(g.param("slug"),false)?)?}),
            )),
        };
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let legend = path.ends_with("/legend");
    let out = if legend {
        wiki.legend()?
    } else if path.ends_with("/reveal") {
        wiki.reveal()?
    } else if path.contains("/folders") {
        wiki.folder_change()?
    } else if path.contains("/from-reference/") {
        wiki.reference()?
    } else if g.method() == "DELETE" {
        wiki.delete()?
    } else {
        wiki.write(g.method() == "PUT")?
    };
    if out.status < 400 {
        tx.commit()?;
        g.send("room", room, json!({"type":"wiki-updated"}));
        if legend {
            g.send("room", room, json!({"type":"media-updated"}));
        }
    }
    Ok(out)
}
impl Wiki<'_, '_> {
    fn require_gm(&self) -> Result<()> {
        if !self.gm {
            return Err(reject(403, "Only the room GM can manage wiki sharing."));
        }
        Ok(())
    }
    fn page(&self, slug: &str, write: bool) -> Result<Value> {
        let sql = format!(
            "SELECT {PAGE},markdown FROM wiki_pages WHERE room_id=? AND slug=? AND (? OR owner_account_id=? OR (visible=1 AND ?))"
        );
        let mut row = api::rows(
            self.db,
            &sql,
            params![self.room, slug, self.gm, self.user, !write],
        )?
        .pop()
        .ok_or_else(|| missing("Wiki page not found."))?;
        api::booleans(&mut row, &["visible"]);
        Ok(row)
    }
    fn list(&self) -> Result<Output> {
        let sql = format!(
            "SELECT {PAGE} FROM wiki_pages WHERE room_id=? AND (? OR owner_account_id=? OR visible=1) ORDER BY sort_order,title COLLATE NOCASE,id"
        );
        let mut pages = api::rows(self.db, &sql, params![self.room, self.gm, self.user])?;
        for page in &mut pages {
            api::booleans(page, &["visible"]);
        }
        let folders=api::rows(self.db,&format!("WITH RECURSIVE ancestors(id) AS (
          SELECT folder_id FROM wiki_pages WHERE room_id=?1 AND folder_id IS NOT NULL AND (owner_account_id=?2 OR visible=1)
          UNION SELECT f.parent_id FROM wiki_folders f JOIN ancestors a ON f.id=a.id WHERE f.room_id=?1 AND f.parent_id IS NOT NULL)
          SELECT {FOLDER} FROM wiki_folders WHERE room_id=?1 AND (?3 OR owner_account_id=?2 OR id IN ancestors)
          ORDER BY sort_order,name COLLATE NOCASE,id"),params![self.room,self.user,self.gm])?;
        Ok(Output::ok(json!({"folders":folders,"pages":pages})))
    }
    fn search(&self) -> Result<Output> {
        let query = api::bounded(&self.g.data["query"]["q"], 1, 120)
            .map_err(|_| bad("Enter a search query."))?
            .to_lowercase();
        let mut stmt=self.db.prepare_cached("SELECT slug,title,markdown FROM wiki_pages WHERE room_id=? AND (? OR owner_account_id=? OR visible=1) ORDER BY updated_at DESC,id DESC")?;
        let mut rows = stmt.query(params![self.room, self.gm, self.user])?;
        let mut pages = vec![];
        while let Some(row) = rows.next()? {
            let title: String = row.get(1)?;
            if !title.to_lowercase().contains(&query) {
                let text: String = row.get(2)?;
                let plain = if text.contains(':') {
                    self.g.invoke("wikiSearchText", &Value::String(text))?
                } else {
                    Value::String(text)
                };
                if !plain
                    .as_str()
                    .context("Expected searchable text")?
                    .to_lowercase()
                    .contains(&query)
                {
                    continue;
                }
            }
            let mut page = self.page(&row.get::<_, String>(0)?, false)?;
            page.as_object_mut().unwrap().remove("markdown");
            pages.push(page);
            if pages.len() == 50 {
                break;
            }
        }
        Ok(Output::ok(json!({"pages":pages})))
    }
    fn delete(&self) -> Result<Output> {
        let page = self.page(self.g.param("slug"), true)?;
        self.db
            .execute("DELETE FROM wiki_pages WHERE id=?", [page["id"].as_i64()])?;
        Ok(Output::empty(204))
    }
    fn reveal(&self) -> Result<Output> {
        self.require_gm()?;
        let visible = self.g.body()["visible"]
            .as_bool()
            .ok_or_else(|| bad("Choose whether the page is shared."))?;
        let slug = self.g.param("slug");
        if self.db.execute("UPDATE wiki_pages SET visible=?,updated_at=CURRENT_TIMESTAMP WHERE room_id=? AND slug=?",params![visible,self.room,slug])?==0{return Err(missing("Wiki page not found."))}
        Ok(Output::ok(json!({"page":self.page(slug,false)?})))
    }
    fn map(&self, id: i64) -> Result<()> {
        if !self.db.query_row("SELECT EXISTS(SELECT 1 FROM media WHERE room_id=? AND id=? AND COALESCE(category,kind)='map')",[self.room,id],|r|r.get::<_,bool>(0))?{return Err(missing("Map not found."))}
        Ok(())
    }
    fn legend(&self) -> Result<Output> {
        self.require_gm()?;
        let media = self.g.id("mediaId");
        self.map(media)?;
        let invalid = || bad("Choose a wiki page or no legend.");
        let value = self.g.body().get("slug").ok_or_else(invalid)?;
        self.db.execute("UPDATE wiki_pages SET map_media_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE room_id=? AND map_media_id=?",[self.room,media])?;
        if value.is_null() {
            return Ok(Output::empty(204));
        }
        let slug = api::bounded(value, 1, 160).map_err(|_| invalid())?;
        if self.db.execute("UPDATE wiki_pages SET map_media_id=?,updated_at=CURRENT_TIMESTAMP WHERE room_id=? AND slug=?",params![media,self.room,slug])?==0{return Err(missing("Wiki page not found."))}
        Ok(Output::ok(
            json!({"page":self.read(self.page(slug,false)?)?}),
        ))
    }
}
fn optional_id(body: &Value, key: &str) -> bool {
    body[key].is_null() || body[key].as_i64().is_some_and(|id| id > 0)
}
fn valid_order(body: &Value) -> bool {
    body.get("sortOrder")
        .is_none_or(|v| api::integer(v, -1_000_000, 1_000_000).is_ok())
}
