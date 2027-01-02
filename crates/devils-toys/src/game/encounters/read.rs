//! Player visibility is applied before initiative ties and slots are
//! projected. A character or hireling is always read from its current sheet.
use super::*;
use devils_rules::{book, dcc, gear};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

pub(super) fn media(g: &Game, id: i64) -> Result<Option<Value>> {
    let Some(mut row) = api::rows(
        g.db,
        "SELECT id,room_id AS roomId,kind,filename,display_name AS displayName,stored_name,visible
            FROM media WHERE id=? AND room_id=?",
        [id, g.room()],
    )?
    .pop() else {
        return Ok(None);
    };
    api::booleans(&mut row, &["visible"]);
    row["url"] = json!(media::image_url(id, text(&row["stored_name"])));
    row.as_object_mut()
        .context("Missing media row")?
        .shift_remove("stored_name");
    Ok(Some(row))
}
pub(super) fn slots(db: &Connection, id: i64, actors: &[Value]) -> Result<Vec<Value>> {
    let included = actors
        .iter()
        .filter(|v| v["included"] == true)
        .filter_map(|v| v["id"].as_i64())
        .collect::<HashSet<_>>();
    let mut out: Vec<Value> = vec![];
    for mut row in api::rows(
        db,
        "SELECT s.rank,m.combatant_id AS combatantId,
        CASE WHEN u.slot_id IS NULL THEN s.used ELSE u.used END AS used,s.waited FROM initiative_slots s
        JOIN initiative_slot_members m ON m.slot_id=s.id
        LEFT JOIN initiative_member_uses u ON u.slot_id=s.id AND u.combatant_id=m.combatant_id
        JOIN encounter_combatants c ON c.id=m.combatant_id
        WHERE s.encounter_id=? AND c.included=1 ORDER BY s.rank,m.combatant_id",
        [id],
    )? {
        let actor = number(&row["combatantId"]);
        if !included.contains(&actor) {
            continue;
        }
        if let Some(prev) = out.last_mut().filter(|v| v["rank"] == row["rank"]) {
            prev["combatantIds"]
                .as_array_mut()
                .context("Missing slot members")?
                .push(json!(actor));
            prev["memberUses"][actor.to_string()] = row["used"].clone();
            if row["used"].is_null() { prev["used"] = Value::Null; }
        } else {
            row["memberUses"] = json!({(actor.to_string()):row["used"]});
            row["combatantIds"] = json!([actor]);
            api::booleans(&mut row, &["waited"]);
            out.push(row);
        }
    }
    Ok(out)
}
// Only the GM may see pending choices. Recheck roster membership even for a
// saved draft, since visitors can leave between drawing and keeping a card.
fn card_draft(db: &Connection, id: i64, actors: &[Value]) -> Result<Option<Value>> {
    let row = db
        .query_row(
            "SELECT draft_json FROM encounter_card_drafts WHERE encounter_id=?",
            [id],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    let Some(raw) = row else { return Ok(None) };
    let mut draft: Value = serde_json::from_str(&raw)?;
    let included = actors
        .iter()
        .filter(|v| v["included"] == true)
        .map(|v| number(&v["id"]))
        .collect::<HashSet<_>>();
    if let Some(groups) = draft.get_mut("groups").and_then(Value::as_array_mut) {
        groups.retain_mut(|entry| {
            let Some(ids) = entry.as_array_mut() else {
                return false;
            };
            ids.retain(|id| included.contains(&number(id)));
            ids.len() > 1
        });
    }
    let visible = |v: &Value| included.contains(&number(&v["combatantId"]));
    draft["picks"]
        .as_array_mut()
        .context("Missing draft picks")?
        .retain(visible);
    if !visible(&draft["offer"]) {
        draft
            .as_object_mut()
            .context("Missing draft")?
            .shift_remove("offer");
    }
    Ok(Some(draft))
}
fn tie_values(rules: &[Value], stats: &Value) -> Vec<i64> {
    static HIT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("(?i)^([0-9]+)(?:d[0-9]+.*)?$").unwrap());
    rules
        .iter()
        .map(|rule| {
            let Some(v) = list(&rule["fields"])
                .iter()
                .filter_map(|k| stats.get(text(k)))
                .find(|v| !v.is_null())
            else {
                return 0;
            };
            if rule["kind"] == "number" {
                return dcc::integer(v).unwrap_or(0);
            }
            let value = if v.is_string() {
                text(v).trim().to_owned()
            } else {
                v.to_string()
            };
            HIT.captures(&value)
                .and_then(|m| m[1].parse().ok())
                .unwrap_or(0)
        })
        .collect()
}
fn rank(rules: &[Value], actors: &mut [Value], ties: &[Vec<i64>]) {
    if rules.is_empty() {
        return;
    }
    let mut scores: HashMap<i64, Vec<usize>> = HashMap::new();
    for (i, v) in actors.iter().enumerate() {
        if v["included"] == true
            && let Some(n) = v["initiative"].as_i64()
        {
            scores.entry(n).or_default().push(i)
        }
    }
    for group in scores.values_mut().filter(|indices| indices.len() > 1) {
        group.sort_by(|a, b| ties[*b].cmp(&ties[*a]));
        for (rank, &index) in group.iter().enumerate() {
            actors[index]["dccTieRank"] = json!(rank)
        }
    }
}
fn common(row: &Value, gm: bool) -> Value {
    let mut out = api::select(
        row,
        &["id", "kind", "name", "side", "initiative", "included"],
    );
    out["actsFirstTurn"] = row["acts_first_turn"].clone();
    out["sortOrder"] = row["sort_order"].clone();
    out["zoneId"] = row["zone_id"].clone();
    out["mapPosition"] = if row["map_x"].is_null() || row["map_y"].is_null() {
        Value::Null
    } else {
        json!({"x":row["map_x"],"y":row["map_y"]})
    };
    if gm {
        out["conditions"] = row["conditions"].clone()
    }
    api::booleans(&mut out, &["included", "actsFirstTurn"]);
    out
}
fn traits(out: &mut Value, d: &Value, sheet: &Value, key: Option<&str>) {
    if let Some(key) = d["attributeDamage"]["criticalDamage"]["key"].as_str() {
        out["criticalDamage"] = json!(sheet[key] == true)
    }
    if let Some(v) = key
        .and_then(|k| sheet.get(k))
        .filter(|v| !v.is_null() && *v != "")
    {
        if v.is_number() {
            out["armor"] = v.clone()
        } else if let Some(n) = v.as_bool() {
            out["armor"] = json!(u8::from(n))
        } else if let Some(n) = devils_rules::warnings::number(v) {
            out["armor"] = json!(n)
        }
    }
}
fn payload(held: &Value, name: &str) -> Value {
    let mut weapon = api::select(held, &["damage", "traits", "range", "notes"]);
    weapon["name"] = json!(name);
    if list(&weapon["traits"]).is_empty()
        && let Some(m) = weapon.as_object_mut()
    {
        m.shift_remove("traits");
    }
    weapon
}
fn equipped(d: &Value, source: &Value, sheet: &Value, out: &mut Value) -> Result<()> {
    let key = ["armorCurrent", "armor"]
        .into_iter()
        .find(|k| gear::fields(source).any(|f| f["key"] == *k));
    traits(out, d, sheet, key);
    let slots = &source["lists"][0];
    if slots.is_object() {
        let held = gear::held(sheet, slots)?;
        for (from, to) in [("main", "weapon"), ("offhand", "offhand")] {
            if let Some(v) = held.get(from) {
                out[to] = payload(&v["held"], text(&v["name"]))
            }
        }
    }
    Ok(())
}

fn difficulty(v: &Value) -> Option<&'static str> {
    Some(
        match text(v)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
            .as_str()
        {
            "basic" => "basic",
            "2 basic" => "double-basic",
            "critical" => "critical",
            "2 critical" => "double-critical",
            "extreme" => "extreme",
            "2 extreme" => "double-extreme",
            "impossible" => "impossible",
            _ => return None,
        },
    )
}
pub(super) struct View<'a> {
    ctx: &'a ContextRoom,
    pub(super) stock: Value,
    heat: i64,
    reader: book::Reading,
}
impl<'a> View<'a> {
    pub(super) fn new(g: &Game, ctx: &'a ContextRoom) -> Result<Self> {
        let def = &ctx.world.def;
        let stock = items::overlay(g, def, &ctx.world.state)?;
        let heat = if ctx.gm() && ctx.core {
            let (state, _, _) = group::stored(g.db, g.room())?;
            number(&devils_rules::core::heat::status(&state, true)["featBonus"])
        } else {
            0
        };
        Ok(Self {
            ctx,
            stock,
            heat,
            reader: book::Reading::new(&def["npcStatblock"])?,
        })
    }
    fn weapon(&self, raw: &Value) -> Result<Option<Value>> {
        let attacks = if raw.is_null() {
            return Ok(None);
        } else if let Some(s) = raw.as_str() {
            s.trim().to_owned()
        } else {
            raw.to_string()
        };
        if attacks.is_empty() {
            return Ok(None);
        }
        for items in self.stock.as_object().into_iter().flat_map(|m| m.values()) {
            if let Some(item) = list(items)
                .iter()
                .find(|item| item["label"] == attacks)
                .filter(|v| v["weapon"] == true)
            {
                let mut payload = payload(item, &api::clip(text(&item["name"]), 60));
                payload
                    .as_object_mut()
                    .context("Missing weapon")?
                    .shift_remove("notes");
                return Ok(Some(payload));
            }
        }
        let (name, spec, trailing) = book::split_label(&attacks);
        let damage = book::damage(&attacks);
        let bare = damage.map(|d| attacks.replacen(d, "", 1));
        let bare = bare.as_deref().unwrap_or(&attacks).trim();
        let mut reading = if spec.is_empty() {
            json!({"range":self.reader.range(bare,&[])?})
        } else {
            self.reader.classify(name, "", spec, trailing)?
        };
        if spec.is_empty()
            && let Some(d) = damage
        {
            reading["damage"] = json!(d)
        }
        let label = if spec.is_empty() { bare } else { name };
        Ok(Some(payload(
            &reading,
            &api::clip(if label.is_empty() { &attacks } else { label }, 60),
        )))
    }
    fn npc(&self, row: &Value, out: &mut Value) -> Result<Value> {
        let def = &self.ctx.world.def;
        let rules = &def["npcStatblock"];
        let stats = npcs::fields(&row["statblock_json"]);
        out["sourceId"] = row["npc_id"].clone();
        out["imageUrl"] = json!(
            stats["portrait"]
                .as_str()
                .filter(|v| v.starts_with("data:image/jpeg;base64,"))
        );
        if self.ctx.gm() {
            out["npcId"] = row["npc_id"].clone();
            out["hpCurrent"] = row["hp_current"].clone();
            out["hpMax"] = row["hp_max"].clone();
            out["statblock"] = stats.clone();
            if row["side"] == "enemies" && self.heat > 0 {
                out["heatFeatBonus"] = json!(self.heat)
            }
        }
        if def["id"] == "outgunned" && (self.ctx.gm() || out["included"] == true) {
            if rules["hitPointsKey"] == "grit"
                && let (Some(current), Some(maximum)) =
                    (row["hp_current"].as_i64(), row["hp_max"].as_i64())
                && current >= 0
                && current <= maximum
                && maximum <= 9_007_199_254_740_991
            {
                out["npcGrit"] = json!({"current":current,"maximum":maximum})
            }
            for (key, label) in [
                ("attack", "npcAttackDifficulty"),
                ("defense", "npcDefenseDifficulty"),
            ] {
                if let Some(v) = difficulty(&stats[key]) {
                    out[label] = json!(v)
                }
            }
        }
        traits(out, def, &stats, rules["armorKey"].as_str());
        for (key, hand) in list(&rules["weaponKeys"]).iter().zip(["weapon", "offhand"]) {
            if let Some(weapon) = self.weapon(&stats[text(key)])? {
                out[hand] = weapon
            }
        }
        Ok(stats)
    }
    fn actors(&self, g: &Game, id: i64) -> Result<Vec<Value>> {
        let def = &self.ctx.world.def;
        let rules = list(&def["dccAdvancement"]["play"]["initiativeTies"]);
        let mut ties = vec![];
        let mut out = vec![];
        for row in api::rows(
            g.db,
            "SELECT * FROM encounter_combatants WHERE encounter_id=? ORDER BY sort_order,id",
            [id],
        )? {
            let mut v = common(&row, self.ctx.gm());
            let tie = match text(&row["kind"]) {
                "character" => {
                    let Some(cid) = row["character_id"].as_i64() else {
                        continue;
                    };
                    if !characters::visible(g, g.room(), cid, &self.ctx.role, false)? {
                        continue;
                    }
                    let character =
                        characters::public(g, &self.ctx.world, &characters::row(g, cid)?)?;
                    let sheet = &character["sheet"];
                    let effective = character
                        .get("sheetDefinition")
                        .filter(|v| !v.is_null())
                        .unwrap_or(&def["characterSheet"]);
                    v["sourceId"] = json!(cid);
                    v["name"] = character["name"].clone();
                    v["imageUrl"] = character["portraitUrl"].clone();
                    for k in ["hpCurrent", "hpMax"] {
                        if gear::fields(effective).any(|f| f["key"] == k) {
                            v[k] = sheet[k].clone()
                        }
                    }
                    v["resources"] = gear::resources(effective, sheet);
                    equipped(def, &def["characterSheet"], sheet, &mut v)?;
                    let values = tie_values(rules, sheet);
                    v["character"] = character;
                    values
                }
                "hireling" => {
                    let Some(hid) = row["hireling_id"].as_i64() else {
                        continue;
                    };
                    let Some(raw) = group::row(g, "group_hirelings", hid)? else {
                        continue;
                    };
                    let hireling = group::public("hirelings", &raw);
                    let sheet = &hireling["sheet"];
                    v["sourceId"] = json!(hid);
                    if hireling["name"] != "" {
                        v["name"] = hireling["name"].clone()
                    }
                    v["imageUrl"] = hireling["imageUrl"].clone();
                    for k in ["hpCurrent", "hpMax"] {
                        v[k] = sheet[k].clone()
                    }
                    if self.ctx.gm() {
                        let mut entry = api::select(&hireling, &["id", "name"]);
                        merge(&mut entry, sheet)?;
                        v["hireling"] = entry;
                    }
                    equipped(def, &def["groupPage"]["hirelings"]["sheet"], sheet, &mut v)?;
                    tie_values(rules, sheet)
                }
                _ => tie_values(rules, &self.npc(&row, &mut v)?),
            };
            out.push(v);
            ties.push(tie);
        }
        rank(rules, &mut out, &ties);
        Ok(out)
    }
    pub(super) fn project(&self, g: &Game, row: &Value) -> Result<Value> {
        let d = &self.ctx.world.def;
        let id = number(&row["id"]);
        let mut v = api::select(row, &["id", "name", "active"]);
        v["individualInitiative"] = row["individual_initiative"].clone();
        api::booleans(&mut v, &["active", "individualInitiative"]);
        v["media"] = match row["media_id"].as_i64() {
            Some(mid) => media(g, mid)?.unwrap_or_default(),
            None => Value::Null,
        };
        v["display"] = json!(if row["display"] == "zones" {
            "zones"
        } else {
            "map"
        });
        v["zones"] = json!(api::rows(
            g.db,
            "SELECT id,name,sort_order AS sortOrder FROM encounter_zones WHERE encounter_id=? ORDER BY sort_order,id",
            [id]
        )?);
        v["sides"] = json!(api::rows(
            g.db,
            "SELECT side,initiative FROM encounter_sides WHERE encounter_id=? ORDER BY rowid",
            [id]
        )?);
        if self.ctx.gm() {
            v["notes"] = row["notes"].clone();
            v["npcStatblock"] = d["npcStatblock"].clone();
            if self.ctx.core {
                v["coreAdrenaline"] = row["core_adrenaline"].clone();
                v["coreReactionRound"] = row["core_reaction_round"].clone()
            }
        }
        if self.ctx.rounds {
            v["dccRound"] = row["dcc_round"].clone()
        }
        for k in ["initiative", "attributeDamage", "rangedWeaponIcon"] {
            if let Some(val) = d.get(k) {
                v[k] = val.clone()
            }
        }
        let actors = self.actors(g, id)?;
        if d["initiative"]["model"] == "cards" {
            let state = api::rows(
                g.db,
                "SELECT round,revision FROM encounter_card_rounds WHERE encounter_id=?",
                [id],
            )?
            .pop()
            .unwrap_or_default();
            v["cardRound"] = json!({"round":number(&state["round"]),"revision":number(&state["revision"]),"slots":slots(g.db,id,&actors)?});
            if self.ctx.gm()
                && let Some(draft) = card_draft(g.db, id, &actors)?
            {
                v["cardRound"]["draft"] = draft;
            }
        }
        v["combatants"] = Value::Array(actors);
        v["system"] = d["id"].clone();
        v["role"] = json!(self.ctx.role);
        Ok(v)
    }
}
