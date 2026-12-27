//! One view builder for every encounter response, including scoped previews.
//! Room membership is checked separately from configuration access.
use super::*;
use characters::World;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
mod cards;
mod initiative;
mod read;
mod roster;
mod settings;
use read::View;

pub(super) fn supports(path: &str) -> bool {
    path.starts_with("/api/rooms/:roomId/encounters") && !path.ends_with("/attack-table")
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn number(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn merge(v: &mut Value, more: &Value) -> Result<()> {
    if let Some(map) = more.as_object() {
        v.as_object_mut()
            .context("Expected object")?
            .extend(map.clone())
    }
    Ok(())
}
fn missing_encounter() -> anyhow::Error {
    missing("Encounter not found.")
}
fn parse(g: &Game, kind: &str, size: Option<u64>, message: &str) -> Result<Value> {
    let v = g.invoke(
        "encounterInput",
        &json!({"kind":kind,"size":size,"body":g.body()}),
    )?;
    if v.is_null() {
        return Err(bad(message));
    }
    Ok(v)
}
struct ContextRoom {
    world: World,
    role: String,
    core: bool,
    rounds: bool,
}
impl ContextRoom {
    fn gm(&self) -> bool {
        self.role == "gm"
    }
    fn new(g: &mut Game, role: String) -> Result<Self> {
        let world = World::new(g)?;
        let core = group::core(&world.def, &world.state);
        let combat = &world.def["dccAdvancement"]["combat"];
        let rounds = !list(&combat["reuseDeedClasses"]).is_empty()
            || combat["equipmentAttacks"]
                .as_object()
                .into_iter()
                .flat_map(|o| o.values())
                .any(|v| v["oncePerRound"] == true);
        Ok(Self {
            world,
            role,
            core,
            rounds,
        })
    }
    fn sides(&self) -> &[Value] {
        list(&self.world.def["initiative"]["sides"])
    }
    fn valid(&self, side: &str) -> Result<()> {
        if self.sides().iter().any(|v| v["id"] == side) {
            Ok(())
        } else {
            Err(bad("Unknown encounter side."))
        }
    }
    fn row(&self, g: &Game, id: i64) -> Result<Value> {
        let row = api::rows(
            g.db,
            "SELECT * FROM encounters WHERE id=? AND room_id=?",
            [id, g.room()],
        )?
        .pop()
        .filter(|v| self.gm() || v["active"] == 1);
        if row.is_none() && g.resource().ends_with("/core-reaction-turn") {
            return Err(missing(
                "Core Reaction Turns are unavailable in this encounter.",
            ));
        }
        if row.is_none() && g.resource().ends_with("/dcc-next-round") {
            return Err(missing("Round tracking is unavailable for this encounter."));
        }
        row.ok_or_else(missing_encounter)
    }
    fn response(&self, g: &Game, id: i64, status: u16, mut data: Value) -> Result<Output> {
        if status == 204 {
            return Ok(Output::empty(status));
        }
        let row = self.row(g, id)?;
        data["encounter"] = View::new(g, self)?.project(g, &row)?;
        Ok(Output::json(status, data))
    }
    fn fetch(&self, g: &Game) -> Result<Output> {
        if !g.resource().ends_with("/encounters") {
            return self.response(g, g.id("encounterId"), 200, json!({}));
        }
        let rows = api::rows(
            g.db,
            "SELECT * FROM encounters WHERE room_id=? AND (? OR active=1) ORDER BY active DESC,updated_at DESC,id DESC",
            params![g.room(), self.gm()],
        )?;
        let mut out = vec![];
        if !rows.is_empty() {
            let view = View::new(g, self)?;
            for row in rows {
                out.push(view.project(g, &row)?)
            }
        }
        Ok(Output::ok(json!({"encounters":out})))
    }
}
fn changed(g: &Game) {
    g.send("room", g.room(), json!({"type":"encounters-updated"}))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let read = g.method() == "GET";
    let role = if read && g.resource().ends_with("/:encounterId") {
        g.role(g.room())?.ok_or_else(missing_encounter)?
    } else if read || (g.method() == "PATCH" && g.resource().ends_with("/:combatantId")) {
        g.member()?
    } else {
        g.role(g.room())?
            .filter(|s| s == "gm")
            .ok_or_else(|| reject(403, "Only the room GM can manage encounters."))?
    };
    let ctx = ContextRoom::new(g, role)?;
    if read {
        return ctx.fetch(g);
    }
    let id = g.id("encounterId");
    if g.resource().ends_with("/roll-initiative") {
        return initiative::roll(g, &ctx, id);
    }
    if g.method() == "PATCH" && g.resource().ends_with("/:combatantId") {
        return roster::patch(g, &ctx, id);
    }
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let (out, notify_npcs) = if g.resource().ends_with("/:combatantId") {
        (roster::delete(g, id)?, false)
    } else {
        if !g.resource().ends_with("/encounters") {
            ctx.row(g, id)?;
        }
        if g.resource().ends_with("/cards") {
            (cards::write(g, &ctx, id)?, false)
        } else if g.resource().ends_with("/combatants") {
            roster::add(g, &ctx, id)?
        } else {
            (settings::write(g, &ctx, id)?, false)
        }
    };
    if out.status >= 400 {
        return Ok(out);
    }
    tx.commit()?;
    if notify_npcs {
        g.send("room", g.room(), json!({"type":"npcs-updated"}))
    }
    changed(g);
    Ok(out)
}
