//! An effect belongs to a particular spell, character, session and source
//! message. Persist the change and its chat record in the same transaction.
use super::*;
use regex::Regex;
use rules::spells;
use std::sync::LazyLock;
mod cast;
mod effect;
fn title(v: &Value) -> &str {
    v.as_str().unwrap_or_else(|| text(&v["title"]))
}
struct Spell<'a> {
    pc: &'a Pc,
    b: &'a Value,
    magic: &'a Value,
    stats: Value,
    known: &'a Value,
    index: usize,
    md: String,
    arcane: bool,
}
impl Spell<'_> {
    fn name(&self) -> &str {
        text(&self.b["spell"])
    }
    fn entry(&self) -> Value {
        spells::rules(
            self.pc.rules(),
            &level::LEGACY,
            &self.md,
            self.name(),
            text(&self.known["text"]),
            self.arcane,
        )
    }
    fn draft(&self) -> Option<String> {
        self.b["draftId"]
            .as_str()
            .map(|id| json!([self.pc.id, self.name(), id]).to_string())
    }
    fn roller(&self, g: &mut Game, effect: bool) -> Result<Roller> {
        let guard = json!([
            self.pc.guard()?,
            self.pc.row["owner_account_id"],
            Sha256::digest(self.md.as_bytes())[..]
        ]);
        if let Some(p) = g.data["prepared"].get(0)
            && p["key"][0][5] != guard
        {
            return Err(reject(
                409,
                if effect {
                    "The caster changed during the roll. Reopen the spell."
                } else {
                    "The caster changed during the roll. Review the sheet and roll again."
                },
            ));
        }
        Roller::new(g, &guard)
    }
    fn set_spells(&self, patch: &mut Value) -> Result<()> {
        if !patch["spells"].is_array() {
            patch["spells"] = self.pc.sheet["spells"].clone()
        }
        let slot = &mut patch["spells"][self.index];
        if slot.is_string() {
            *slot = json!({"title":slot,"text":""})
        }
        anyhow::ensure!(slot.is_object(), "Invalid spell.");
        Ok(())
    }
    fn save(&self, db: &Connection, patch: &Value) -> Result<bool> {
        let Some(fields) = patch.as_object().filter(|v| !v.is_empty()) else {
            return Ok(false);
        };
        let mut sheet = group::sheet(&self.pc.row);
        sheet
            .as_object_mut()
            .context("Invalid caster sheet.")?
            .extend(fields.clone());
        let changes=db.execute("UPDATE characters SET sheet_json=?,updated_at=strftime('%Y-%m-%d %H:%M:%f','now') WHERE id=? AND sheet_json=?",params![sheet.to_string(),self.pc.id,self.pc.row["sheet_json"].as_str()])?;
        if changes != 1 {
            return Err(reject(
                409,
                "The caster changed during the roll. Review the sheet and roll again.",
            ));
        }
        Ok(true)
    }
    fn publish(&self, g: &Game, id: i64, changed: bool, events: &[Value]) -> Result<Value> {
        let message = chat::by_id(g, id)?;
        g.send(
            "room",
            g.room(),
            json!({"type":"message","message":message}),
        );
        if changed {
            characters::changed(g, &self.pc.row)?
        }
        dice::animate(g, "room", events);
        Ok(message)
    }
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let effect = g.resource().ends_with("/mercurial-effect");
    let pc = Pc::load(g, g.id("characterId"), false, "Caster unavailable.")?;
    if !pc.row["owner_account_id"].is_null() && pc.row["owner_account_id"] != g.user.id {
        return Err(missing("Caster unavailable."));
    }
    let parsed = g.invoke("magicInput", &json!({"effect":effect,"body":g.body()}))?;
    if let Some(msg) = parsed["error"].as_str() {
        return Err(bad(msg));
    }
    let b = &parsed["data"];
    let r = pc.rules();
    let class = &r["classes"][text(&pc.sheet["class"])];
    let arcane = rules::level::arcane(class);
    let name = text(&b["spell"]);
    let (index, known) = spells::known(&pc.sheet, name)
        .filter(|(_, known)| {
            !title(known).is_empty()
                && (arcane
                    || !effect
                        && list(&class["rows"])
                            .iter()
                            .any(|v| v["divineSpells"].is_array()))
        })
        .ok_or_else(|| {
            bad(if effect {
                "Choose a known arcane spell."
            } else {
                "Choose a known spell on a caster’s sheet."
            })
        })?;
    let stats = spells::stats(&pc.sheet, r, name, text(&known["text"]), &level::LEGACY);
    let magic = spells::settings(r, &level::LEGACY);
    if !arcane && !(1..=magic["criticalFace"].as_i64().unwrap_or(20)).contains(&n(&stats["range"]))
    {
        return Err(reject(
            409,
            "Correct the sheet’s disapproval range before casting.",
        ));
    }
    let md = library::markdown(
        g,
        &pc.world.def,
        &pc.world.state["contentModuleIds"],
        false,
        true,
    )?;
    let spell = Spell {
        pc: &pc,
        b,
        magic,
        stats,
        known,
        index,
        md,
        arcane,
    };
    if effect {
        effect::apply(g, &spell)
    } else {
        cast::apply(g, &spell)
    }
}
