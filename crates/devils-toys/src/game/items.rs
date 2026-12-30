//! System item lists with room-specific retirements and additions.
use super::*;
pub(super) fn overlay(g: &Game, d: &Value, state: &Value) -> Result<Value> {
    let mut lists = library::catalogue(g, d, "items.json")?["lists"].take();
    let enabled = api::strings(&state["moduleIds"]);
    let retired = api::rows(
        g.db,
        "SELECT item_id FROM room_retired_items WHERE room_id=?",
        [g.room()],
    )?
    .into_iter()
    .filter_map(|v| v["item_id"].as_str().map(String::from))
    .collect::<std::collections::HashSet<_>>();
    for row in api::rows(
        g.db,
        "SELECT list_key,item_json FROM room_items WHERE room_id=? ORDER BY list_key,id",
        [g.room()],
    )? {
        let Some(item) = row["item_json"]
            .as_str()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
            .filter(Value::is_object)
        else {
            continue;
        };
        let list = &mut lists[row["list_key"].as_str().context("Missing item list key")?];
        if list.is_null() {
            *list = json!([])
        }
        list.as_array_mut().context("Missing item list")?.push(item);
    }
    for items in lists
        .as_object_mut()
        .context("Missing item catalogue")?
        .values_mut()
    {
        items
            .as_array_mut()
            .context("Invalid item list")?
            .retain(|v| {
                !retired.contains(v["id"].as_str().unwrap_or_default())
                    && api::strings(&v["requires"])
                        .iter()
                        .all(|id| enabled.contains(id))
            });
    }
    Ok(lists)
}

// Legacy armor projection reads the installed catalogue before adding a
// room's retirements. Never turn a retired piece of gear into an empty slot.
pub(super) fn stock(g: &Request, d: &Value) -> Result<Value> {
    let mut stock = library::catalogue(g, d, "items.json")?["lists"]["equipment"].take();
    if d["composition"].is_object() {
        let state = devils_rules::composition::resolve(
            &d["composition"],
            &Value::Null,
            &Value::Null,
            false,
        )?;
        let enabled = api::strings(&state["moduleIds"]);
        if let Some(list) = stock.as_array_mut() {
            list.retain(|v| {
                api::strings(&v["requires"])
                    .iter()
                    .all(|key| enabled.contains(key))
            })
        }
    }
    Ok(stock)
}

// Global edits target system repositories. Every write here affects one room.
use devils_rules::book::Reading;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::collections::{HashMap, HashSet};
pub(super) fn supports(path: &str) -> bool {
    path == "/api/rooms/:roomId/items" || path.starts_with("/api/rooms/:roomId/items/")
}
fn unknown() -> anyhow::Error {
    missing("Item not found.")
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
pub(super) fn catalog(lists: &Value) -> impl Iterator<Item = (&str, &Value)> {
    lists
        .as_object()
        .into_iter()
        .flatten()
        .flat_map(|(key, l)| list(l).iter().map(move |item| (key.as_str(), item)))
}
fn slug(s: &str) -> String {
    s.to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}
pub(super) fn room_item_id(room: i64, name: &str, spec: &str) -> String {
    let base = slug(name);
    let mut id = format!(
        "room:{room}:{}",
        if base.is_empty() { "item" } else { &base }
    );
    let suffix = slug(spec);
    if !suffix.is_empty() {
        id.push_str("--");
        id.push_str(&suffix)
    }
    id
}
fn load(db: &Connection, room: i64) -> Result<Vec<Value>> {
    api::rows(
        db,
        "SELECT item_id,list_key,item_json FROM room_items WHERE room_id=? ORDER BY list_key,id",
        [room],
    )
}
fn panel(g: &Game, def: &Value, state: &Value) -> Result<Value> {
    let added = load(g.db, g.room())?
        .into_iter()
        .map(|v| text(&v["item_id"]).to_string())
        .collect::<HashSet<_>>();
    let retired = api::rows(
        g.db,
        "SELECT item_id FROM room_retired_items WHERE room_id=?",
        [g.room()],
    )?
    .into_iter()
    .map(|v| text(&v["item_id"]).to_string())
    .collect::<HashSet<_>>();
    let mut resolved = overlay(g, def, state)?;
    let mut lists = vec![];
    for key in list(&def["characterSheet"]["lists"]) {
        let mut items = resolved[text(&key["key"])].take();
        if items.is_null() {
            items = json!([])
        }
        for v in items.as_array_mut().context("Expected an item list")? {
            v["source"] = json!(if added.contains(text(&v["id"])) {
                "room"
            } else {
                "system"
            })
        }
        lists.push(json!({"key":key["key"],"label":key["label"],"items":items}))
    }
    let mut old = vec![];
    if !retired.is_empty() {
        let base = library::catalogue(g, def, "items.json")?;
        let active = if def["composition"].is_object() {
            composition::modules(g.db, def, None)?
        } else {
            HashSet::new()
        };
        for (key, item) in catalog(&base["lists"]) {
            if retired.contains(text(&item["id"]))
                && api::strings(&item["requires"])
                    .iter()
                    .all(|id| active.contains(id))
            {
                old.push(json!({"listKey":key,"item":item}));
            }
        }
    }
    Ok(json!({"lists":lists,"retired":old,"counts":{"added":added.len(),"retired":retired.len()}}))
}
// Cache the per-list classification rules for bulk copies.
pub(super) struct Classifier<'a> {
    room: i64,
    def: &'a Value,
    sheet: Value,
    lists: HashMap<String, Reading>,
}
impl<'a> Classifier<'a> {
    pub(super) fn new(room: i64, def: &'a Value, state: &Value) -> Result<Self> {
        Ok(Self {
            room,
            def,
            sheet: composition::sheet(def, state)?,
            lists: HashMap::new(),
        })
    }
    pub(super) fn read(&mut self, key: &str, input: &Value, required: &Value) -> Result<Value> {
        let name = text(&input["name"]);
        let spec = text(&input["spec"]);
        let category = text(&input["category"]);
        let detail = text(&input["detail"]);
        let settings = || {
            let def = list(&self.sheet["lists"])
                .iter()
                .find(|v| v["key"] == key)
                .unwrap_or(&Value::Null);
            json!({"weaponCategories":def["weaponCategories"],"weaponRange":self.def["npcStatblock"]["weaponRange"]})
        };
        let reader = match self.lists.entry(key.to_owned()) {
            std::collections::hash_map::Entry::Vacant(entry) => {
                entry.insert(Reading::new(&settings())?)
            }
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
        };
        let reading = reader.classify(name, category, spec, detail)?;
        let mut item = json!({"id":room_item_id(self.room,name,spec)});
        if !list(required).is_empty() {
            item["requires"] = required.clone()
        }
        for k in ["category", "name", "spec", "detail", "cost"] {
            if let Some(v) = input.get(k) {
                item[k] = v.clone()
            }
        }
        item["bulky"] = json!(devils_rules::gear::bulky(spec));
        for k in ["weapon", "damage", "traits", "range"] {
            if let Some(v) = reading.get(k) {
                item[k] = v.clone()
            }
        }
        item["label"] = json!(if spec.is_empty() {
            name.to_owned()
        } else {
            format!("{name} ({spec})")
        });
        Ok(item)
    }
    pub(super) fn write(&self, g: &Game, key: &str, item: &Value) -> Result<()> {
        g.db.execute(
            "INSERT INTO room_items(room_id,item_id,list_key,item_json,created_by)
        VALUES(?,?,?,?,?) ON CONFLICT(room_id,item_id) DO UPDATE SET list_key=excluded.list_key,
        item_json=excluded.item_json,updated_at=CURRENT_TIMESTAMP",
            params![
                self.room,
                text(&item["id"]),
                key,
                item.to_string(),
                g.user.id
            ],
        )?;
        Ok(())
    }
}
fn copy(g: &mut Game, def: &Value) -> Result<(i64, Output)> {
    let invalid = || bad("Choose a room and what to copy into it.");
    let target = g.body()["roomId"]
        .as_i64()
        .filter(|id| *id > 0)
        .ok_or_else(invalid)?;
    let ids = api::strings(&g.body()["itemIds"]);
    if ids.len() != list(&g.body()["itemIds"]).len()
        || !(1..=500).contains(&ids.len())
        || ids.iter().any(|v| v.is_empty())
        || g.body().get("replace").is_some_and(|v| !v.is_boolean())
    {
        return Err(invalid());
    }
    if target == g.room() {
        return Err(bad("That is the room they are already in."));
    }
    if !g.can_configure(target)? {
        return Err(missing("Room not found."));
    }
    let system: String =
        g.db.query_row("SELECT system FROM rooms WHERE id=?", [target], |row| {
            row.get(0)
        })?;
    if def["id"] != system {
        return Err(reject(409, "Both rooms must run the same system."));
    }
    let mine = load(g.db, g.room())?;
    let chosen = ids
        .iter()
        .map(|id| {
            let v = mine
                .iter()
                .find(|v| v["item_id"] == *id)
                .ok_or_else(|| missing("One of those items is not this room's own."))?;
            Ok((
                text(&v["list_key"]),
                serde_json::from_str::<Value>(text(&v["item_json"]))?,
            ))
        })
        .collect::<Result<Vec<_>>>()?;
    let state = composition::current(g.db, def, target)?;
    let enabled = api::strings(&state["moduleIds"]);
    if chosen.iter().any(|(_, v)| {
        api::strings(&v["requires"])
            .iter()
            .any(|id| !enabled.contains(id))
    }) {
        return Err(reject(
            409,
            "Enable the item's required modules in the destination room first.",
        ));
    }
    let mut classifier = Classifier::new(target, def, &state)?;
    let mut taken = std::collections::HashSet::new();
    if g.body()["replace"] != true {
        for row in load(g.db, target)? {
            taken.insert(text(&row["item_id"]).to_owned());
        }
    }
    for (key, entry) in &chosen {
        let item = classifier.read(key, entry, &entry["requires"])?;
        let id = text(&item["id"]);
        if !taken.insert(id.to_owned()) {
            return Err(reject(409, format!("Duplicate destination item: {id}")));
        }
        classifier.write(g, key, &item)?;
    }
    Ok((target, Output::json(201, json!({"copied":chosen.len()}))))
}

fn write(g: &mut Game, def: &Value, state: &Value, id: &str) -> Result<Output> {
    let edit = g.method() == "PATCH";
    let rows = load(g.db, g.room())?;
    let owned = |id: &str| rows.iter().find(|v| v["item_id"] == id);
    let old = if edit {
        if !id.starts_with(&format!("room:{}:", g.room())) {
            return Err(unknown());
        }
        let row = owned(id).ok_or_else(unknown)?;
        serde_json::from_str::<Value>(text(&row["item_json"]))?
    } else {
        Value::Null
    };
    let input = &input::parse("item", g.body())?;
    let key = text(&input["listKey"]);
    if !list(&def["characterSheet"]["lists"])
        .iter()
        .any(|v| v["key"] == key)
    {
        return Err(bad("That is not a list this system's sheet has."));
    }
    let mut classifier = Classifier::new(g.room(), def, state)?;
    let item = classifier.read(key, input, &old["requires"])?;
    let next = text(&item["id"]);
    if (!edit || next != id) && owned(next).is_some() {
        return Err(reject(409, "This room already has an item by that name."));
    }
    let rename = edit && next != id;
    if rename {
        delete(g, id)?
    }
    classifier.write(g, key, &item)?;
    Ok(if edit {
        Output::ok(json!({"item":item,"renamedFrom":rename.then_some(id)}))
    } else {
        Output::json(201, json!({"item":item}))
    })
}
fn delete(g: &Game, id: &str) -> Result<()> {
    if !id.starts_with(&format!("room:{}:", g.room()))
        || g.db.execute(
            "DELETE FROM room_items WHERE room_id=? AND item_id=?",
            params![g.room(), id],
        )? == 0
    {
        return Err(unknown());
    }
    Ok(())
}
fn change(g: &mut Game, def: &Value, state: &Value) -> Result<Output> {
    let item_id = g.r.param("itemId").to_owned();
    let id = item_id.as_str();
    let room = g.room();
    match g.resource().rsplit('/').next().unwrap_or_default() {
        "restore" => {
            if g.db.execute(
                "DELETE FROM room_retired_items WHERE room_id=? AND item_id=?",
                params![room, id],
            )? == 0
            {
                return Err(missing("That item is not retired here."));
            }
        }
        kind @ ("customise" | "retire") => {
            let customise = kind == "customise";
            if customise && id.starts_with("room:") {
                return Err(bad("That item is already this room's own."));
            }
            let lists = overlay(g, def, state)?;
            let (key, entry) = catalog(&lists)
                .find(|(_, item)| item["id"] == id)
                .ok_or_else(unknown)?;
            g.db.execute(
                "INSERT OR IGNORE INTO room_retired_items(room_id,item_id) VALUES(?,?)",
                params![room, id],
            )?;
            if customise {
                let mut classifier = Classifier::new(room, def, state)?;
                let item = classifier.read(key, entry, &entry["requires"])?;
                if load(g.db, room)?.iter().any(|r| r["item_id"] == item["id"]) {
                    return Err(reject(409, "This room already has an item by that name."));
                }
                classifier.write(g, key, &item)?;
                return Ok(Output::json(201, json!({"item":item,"retired":id})));
            }
        }
        _ if g.method() == "DELETE" => delete(g, id)?,
        _ => return write(g, def, state, id),
    }
    Ok(Output::empty(204))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    rooms::may_configure(g)?;
    let room = g.room();
    if !g.can_configure(room)? {
        return Err(missing("Room not found."));
    }
    let def = g.room_definition()?;
    let state = composition::current(g.db, &def, room)?;
    if g.method() == "GET" {
        return Ok(Output::ok(panel(g, &def, &state)?));
    }
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let (target, out) = if g.resource().ends_with("/copy-to") {
        copy(g, &def)?
    } else {
        (room, change(g, &def, &state)?)
    };
    tx.commit()?;
    g.send("room", target, json!(ServerEvent::ItemsUpdated));
    Ok(out)
}
