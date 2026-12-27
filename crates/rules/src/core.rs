//! Rules for systems that opt into the Core profile. The server holds
//! the write transaction while applying a decision to a roster.
use crate::composition::sheets::fields;
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};
pub mod advancement;
pub mod chase;
pub mod combat;
pub mod difficulty;
pub mod equipment;
pub mod heat;
pub mod hero;
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

pub fn conditions(def: &Value) -> impl Iterator<Item = &Value> {
    list(&def["sections"])
        .iter()
        .find(|s| s["id"] == "conditions")
        .into_iter()
        .flat_map(|s| list(&s["fields"]))
        .filter(|f| f["kind"] == "checkbox" && f["key"] != "left-for-dead")
}
pub fn count(def: &Value, sheet: &Value, key: &str, max: i64) -> Option<i64> {
    let f = fields(def).find(|f| f["key"] == key && f["meter"]["max"] == max)?;
    sheet
        .get(key)
        .filter(|v| !v.is_null())
        .unwrap_or(&f["defaultValue"])
        .as_i64()
        .filter(|v| (0..=max).contains(v))
}
pub fn party_member(rules: &Value, sheet: &Value) -> bool {
    if sheet["left-for-dead"] == true
        || !rules["context"].is_null()
            && (rules["context"]["profile"] != "core"
                || rules["mechanics"]["recovery-resource"] != "adrenaline"
                || rules["mechanics"]["end-of-hero"] != "death-roulette")
    {
        return false;
    }
    let def = &rules["sheetDefinition"];
    let Some(grit) = fields(def).find(|f| f["key"] == "gritLost" && f["meter"]["max"] == 12) else {
        return false;
    };
    let capacity = text(&grit["meter"]["capacityKey"]);
    capacity.is_empty()
        || !fields(def).any(|f| {
            f["key"] == capacity
                && f["kind"] == "number"
                && (sheet.get(capacity).is_some() || f.get("defaultValue").is_some())
        })
}
pub fn evaluate(op: &str, args: &Value) -> Result<Value> {
    ensure!(args.is_array(), "Expected arguments");
    Ok(match op {
        "core.options" => combat::options(&args[0], &args[1]),
        "core.pool" => combat::pool(
            &args[0],
            text(&args[1]),
            text(&args[2]),
            n(&args[3]),
            args[4] == true,
            n(&args[5]),
            (args[6] == true, args[7] == true),
        )
        .unwrap_or_default(),
        "core.statblock" => json!(combat::difficulty(&args[0])),
        "core.attack" => combat::attack(&args[0], &args[1], n(&args[2]), n(&args[3]), n(&args[4])),
        "core.range" => {
            let adjustment = equipment::adjustment(&args[0], &args[1], &args[2]);
            json!({"auto":equipment::full_auto(&args[0],&args[1],args[2].is_string()),"shot":adjustment.map(|(modifier,gamble)|json!({"modifier":modifier,"gamble":gamble})).unwrap_or(json!(false))})
        }
        "core.grit" => difficulty::grit(n(&args[0]), n(&args[1]), n(&args[2])),
        "core.difficulty" => {
            let kind = text(&args[1]);
            let assessment = difficulty::assess(&args[0], kind);
            let protected = difficulty::protect(&assessment, n(&args[2]));
            json!({"assessment":assessment,"counter":combat::counter(&protected),"protected":protected,"danger":difficulty::danger(&protected),"label":difficulty::label(kind),"cost":difficulty::cost(kind),"sets":difficulty::sets(kind),"requirement":difficulty::requirement(kind),"value":difficulty::value(&args[0]),"action":chase::action(&args[0])})
        }
        "core.speed" => chase::speed(n(&args[0]), n(&args[1]), n(&args[2]), args[3] == true),
        "core.special" => chase::special(text(&args[0])),
        "core.scores" => hero::scores(&args[0], &args[1]),
        "core.start" => hero::start(&args[0], &args[1], &args[2], &args[3])?,
        "core.feat" => json!(hero::has(&args[0], text(&args[1]))),
        "core.advance" => {
            advancement::change(&args[0], &args[1], text(&args[2]), &args[3], &args[4])?
        }
        "core.shooting" => equipment::shooting(text(&args[0]), &args[1], &args[2]),
        "core.weapons" => Value::Array(equipment::weapons(&args[0], &args[1], &args[2])?),
        "core.stow" => {
            let mut s = args[1].clone();
            equipment::stow(&args[0], &mut s, text(&args[2]), list(&args[3]))?;
            s
        }
        "core.heat" => heat::status(&args[0], args[1] != false),
        "core.resources" => {
            let mut out = json!({});
            for (k, max) in [("adrenaline", 6), ("spotlight", 3)] {
                if let Some(v) = count(&args[0], &args[1], k, max) {
                    out[k] = json!(v)
                }
            }
            out
        }
        "core.conditions" => json!(conditions(&args[0]).collect::<Vec<_>>()),
        _ => bail!("Unknown Core operation"),
    })
}
