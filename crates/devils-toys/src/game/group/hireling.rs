//! A hireling uses the same creation tables as a player. It has no
//! inventory lookup or room write until the GM explicitly saves it.
use super::*;
use devils_rules::creation::{
    book::Book,
    ledger,
    run::{Draws, Source, Step},
};
fn roll(expr: &str) -> Result<Value> {
    devils_rules::dice::parse(expr)?.roll(|n| Ok(random::random(n as u64)? as i64))
}
pub(super) fn generate(system: &System, section: &Value) -> Result<Value> {
    let rule = &section["creationRoll"];
    let mut output = json!({});
    for score in list(&rule["abilities"])
        .iter()
        .chain([&rule["hitProtection"]])
    {
        let value = roll(text(&score["dice"]))?;
        for key in ["currentKey", "maximumKey"] {
            output[text(&score[key])] = value["total"].clone()
        }
    }
    if let Some(key) = section["sheet"]["lists"][0]["key"].as_str() {
        output[key] = json!([rule["weapon"]]);
    } else {
        output["weapon"] = rule["weapon"].clone()
    }
    let Some(f) = rule.get("finishingTouches") else {
        return Ok(output);
    };
    anyhow::ensure!(
        !list(&f["firstNames"]).is_empty(),
        "The {} source has no first-name tables configured.",
        text(&f["section"])
    );
    let book = Book::new(&system.tables[..system.first_count], String::new());
    let source = Source {
        book: &book,
        system: &system.definition,
        stock: &Value::Null,
        vices: &[],
    };
    let details = list(&f["details"])
        .iter()
        .map(|name| json!({"table":name}))
        .collect::<Vec<_>>();
    for (id, tables, join) in [
        (
            "name",
            json!([{"firstOf":f["firstNames"]},{"table":f["lastName"]}]),
            json!({"field":"name","separator":" "}),
        ),
        (
            "details",
            json!(details),
            json!({"field":"details","separator":"\n","prefixWith":"table"}),
        ),
    ] {
        let step = json!({"kind":"roll-table","id":id,"label":id,"section":f["section"],"tables":tables,"joinInto":join});
        let result = Step {
            source: &source,
            step: &step,
            records: &Value::Null,
            totals: &Value::Null,
            sheet: &Value::Null,
            input: &Value::Null,
        }
        .perform(&mut Draws {
            roll: &mut roll,
            choose: &mut |n| Ok(random::random(n as u64)? as usize),
        })?;
        ledger::apply(&mut output, &result["applied"], &Value::Null)?;
    }
    Ok(output)
}
