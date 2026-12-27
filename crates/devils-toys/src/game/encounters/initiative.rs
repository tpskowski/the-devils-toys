//! Commit initiative only after all physical results are ready. A later
//! request cannot re-use dice for a changed roster, side, or modifier.
use super::*;
use devils_rules::dcc::{self, check};
use sha2::{Digest, Sha256};

fn individual(actor: &Value, roll: &Value, rules: &Value, stock: &Value) -> String {
    let pc = actor.get("character");
    let sheet = pc
        .map(|v| &v["sheet"])
        .or_else(|| actor.get("hireling"))
        .unwrap_or(&actor["statblock"]);
    if pc.is_some() && rules.is_object() {
        let options = json!({"key":"initiative","twoHanded":check::two_handed(sheet,rules,stock)});
        if let Some(prepared) = check::prepare(sheet, rules, &options) {
            return text(&prepared["formula"]).to_owned();
        }
    }
    let k = if roll["modifierFrom"].is_string() {
        "dexModifier"
    } else {
        "initiative"
    };
    check::formula(text(&roll["dice"]), dcc::integer(&sheet[k]).unwrap_or(0))
}
fn plan(g: &Game, ctx: &ContextRoom, id: i64) -> Result<(bool, Vec<Value>)> {
    let def = &ctx.world.def;
    let config = &def["initiative"];
    let roll = &config["roll"];
    let row = ctx.row(g, id)?;
    if config["sideOrder"] != "roll" || !roll.is_object() {
        return Err(bad("This system does not roll for initiative."));
    }
    let view = View::new(g, ctx)?;
    let roster = view.project(g, &row)?;
    let actors = list(&roster["combatants"])
        .iter()
        .filter(|v| v["included"] == true);
    if config["model"] == "individual" || row["individual_initiative"] == 1 {
        let stock = &view.stock["equipment"];
        let jobs=actors.map(|actor|{
            let expr=individual(actor,roll,&def["dccAdvancement"],stock);
            json!({"id":actor["id"],"label":actor["name"],"previous":actor["initiative"],"formula":expr})
        }).collect();
        Ok((true, jobs))
    } else {
        let best = if roll["modifierFrom"] == "best-dex" {
            actors
                .filter_map(|v| {
                    devils_rules::warnings::number(&v["character"]["sheet"]["dexModifier"])
                })
                .fold(0f64, f64::max)
        } else {
            0.
        };
        let jobs=list(&roster["sides"]).iter().filter(|s|ctx.sides().iter().any(|def|def["id"]==s["side"])).map(|side|{
            let mut expr=text(&roll["dice"]).to_string();
            if side["side"]=="party"&&best>0.{expr.push_str(&format!("+{best}"))}
            json!({"id":side["side"],"label":side["side"],"previous":side["initiative"],"formula":expr})
        }).collect();
        Ok((false, jobs))
    }
}
pub(super) fn roll(g: &mut Game, ctx: &ContextRoom, id: i64) -> Result<Output> {
    let (individual, jobs) = plan(g, ctx, id)?;
    let snapshot = Sha256::digest(serde_json::to_vec(&(id, individual, &jobs))?);
    let guard = json!(snapshot[..]);
    if let Some(previous) = g.data["prepared"].get(0)
        && previous["key"][0][5] != guard
    {
        return Err(reject(
            409,
            if individual {
                "Initiative changed while the dice were rolling. Roll again."
            } else {
                "Party initiative changed while the dice were rolling. Roll again."
            },
        ));
    }
    let mut roller = dice::Roller::new(g, &guard)?;
    let mut rolls = vec![];
    for job in &jobs {
        rolls.push(roller.standard(g, text(&job["formula"]))?)
    }
    roller.finish(g)?;
    let mut animations = vec![];
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    for (job, roll) in jobs.iter().zip(&rolls) {
        let total = number(&roll.value["total"]);
        if individual {
            g.db.execute("UPDATE encounter_combatants SET initiative=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND encounter_id=? AND included=1",
                [total,number(&job["id"]),id])?;
        } else {
            g.db.execute(
                "UPDATE encounter_sides SET initiative=? WHERE encounter_id=? AND side=?",
                params![total, id, text(&job["id"])],
            )?;
        }
        let label = format!("{} initiative", text(&job["label"]));
        if let Some(animation) = roller.animation(g, roll, Some(&label))? {
            animations.push(animation)
        }
    }
    let out = ctx.response(g, id, 200, json!({"diceAnimations":animations}))?;
    tx.commit()?;
    dice::animate(g, "roller-and-gms", &animations);
    changed(g);
    Ok(out)
}
