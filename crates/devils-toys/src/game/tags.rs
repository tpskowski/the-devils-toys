//! Room-specific free text tags. Filter *before* deriving a vocabulary.
use super::*;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::collections::HashSet;

fn subject_column(subject: &str) -> Result<&'static str> {
    match subject {
        "character" => Ok("character_id"),
        "npc" => Ok("npc_id"),
        "hireling" => Ok("hireling_id"),
        "scene" => Ok("media_id"),
        _ => Err(bad("That is not something a tag goes on.")),
    }
}
fn normalized<'a>(values: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut keys = HashSet::new();
    values
        .filter_map(|value| {
            let tag = api::clip(
                &value
                    .split(|c: char| c.is_whitespace() || c == '\u{feff}')
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" "),
                32,
            );
            let tag = tag.trim_end();
            (!tag.is_empty() && keys.insert(tag.to_lowercase())).then(|| tag.to_owned())
        })
        .collect()
}
fn read(g: &Game, role: &str, enabled: bool) -> Result<Output> {
    let mut response = json!({"enabled":enabled,"tags":{"character":{},"npc":{},"hireling":{},"scene":{}},"vocabulary":[]});
    if !enabled {
        return Ok(Output::ok(response));
    }
    let mut stmt=g.db.prepare_cached("SELECT subject, COALESCE(character_id,npc_id,hireling_id,media_id),tag
      FROM room_tags WHERE room_id=?1 AND (?2 OR CASE subject
      WHEN 'npc' THEN EXISTS(SELECT 1 FROM custom_npcs n WHERE n.id=npc_id AND n.room_id=?1 AND n.revealed=1)
      WHEN 'scene' THEN EXISTS(SELECT 1 FROM media m WHERE m.id=media_id AND m.room_id=?1 AND m.visible=1)
      WHEN 'hireling' THEN EXISTS(SELECT 1 FROM group_hirelings h WHERE h.id=hireling_id AND h.room_id=?1)
      ELSE subject='character' END) ORDER BY sort_order,id")?;
    let mut rows = stmt.query(params![g.room(), role == "gm"])?;
    let mut all = vec![];
    let mut visible = std::collections::HashMap::new();
    while let Some(row) = rows.next()? {
        let subject: String = row.get(0)?;
        let id: i64 = row.get(1)?;
        if role != "gm" && subject == "character" {
            if let std::collections::hash_map::Entry::Vacant(key) = visible.entry(id) {
                key.insert(characters::visible(g, g.room(), id, role, false)?);
            }
            if !visible[&id] {
                continue;
            }
        }
        let tag: String = row.get(2)?;
        let list = &mut response["tags"][&subject][id.to_string()];
        if list.is_null() {
            *list = json!([])
        }
        list.as_array_mut()
            .context("Missing subject")?
            .push(json!(tag));
        all.push(tag);
    }
    let mut vocab = normalized(all.iter().map(String::as_str));
    let cmp = api::collator();
    vocab.sort_by(|a, b| cmp.compare(&a.to_lowercase(), &b.to_lowercase()));
    response["vocabulary"] = json!(vocab);
    Ok(Output::ok(response))
}

pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let role = g.access_room()?;
    let room = g.room();
    let enabled = g.feature(room, devils_contracts::SystemRuleFeature::Tags)?;
    if g.method() == "GET" {
        return read(g, &role, enabled);
    }
    if !enabled {
        return Err(missing("This room does not use tags."));
    }
    let subject = g.param("subject");
    let column = subject_column(subject)?;
    let id = g
        .param("subjectId")
        .parse::<i64>()
        .map_err(|_| bad("That is not something a tag goes on."))?;
    let values = g.body()["tags"]
        .as_array()
        .filter(|a| {
            a.len() <= 80
                && a.iter()
                    .all(|v| v.as_str().is_some_and(|s| s.encode_utf16().count() <= 128))
        })
        .ok_or_else(|| bad("Send the tags this should carry."))?;
    let mut tags = normalized(values.iter().filter_map(Value::as_str));
    tags.truncate(20);
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let allowed = match subject {
        "character" => characters::visible(g, room, id, &role, true)?,
        _ if role == "gm" => {
            let table = match subject {
                "npc" => "custom_npcs",
                "scene" => "media",
                _ => "group_hirelings",
            };
            tx.query_row(
                &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id=? AND room_id=?)"),
                [id, room],
                |r| r.get(0),
            )?
        }
        _ => false,
    };
    if !allowed {
        return Err(reject(403, "That is not yours to tag."));
    }
    tx.execute(
        &format!("DELETE FROM room_tags WHERE room_id=? AND subject=? AND {column}=?"),
        params![room, subject, id],
    )?;
    {
        let mut add=tx.prepare_cached(&format!("INSERT INTO room_tags(room_id,subject,{column},tag,sort_order,created_by) VALUES(?,?,?,?,?,?)"))?;
        for (index, tag) in tags.iter().enumerate() {
            add.execute(params![room, subject, id, tag, index as i64, g.user.id])?;
        }
    }
    tx.commit()?;
    g.send("room", room, json!(ServerEvent::TagsUpdated));
    Ok(Output::ok(
        json!({"subject":subject,"subjectId":id,"tags":tags}),
    ))
}
