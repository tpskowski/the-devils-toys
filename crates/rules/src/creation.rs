//! Guided creation, shared between the authorities and the local editor.
//! The API accepts only declared step IDs. Each step owns its contribution,
//! including the ordered copies of repeated equipment and joined text.
pub mod book;
pub mod change;
pub mod crew;
pub mod grants;
pub mod ledger;
pub mod ratings;
pub mod run;
pub mod scores;
pub mod supplements;
fn header(s: &str) -> &str {
    s.split_once('\n')
        .map(|(head, _)| head.strip_suffix('\r').unwrap_or(head))
        .unwrap_or(s)
}
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::collections::HashSet;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn render(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.to_owned(),
        Value::Object(_) => "[object Object]".to_owned(),
        Value::Array(a) => a.iter().map(render).collect::<Vec<_>>().join(","),
        _ => v.to_string(),
    }
}
fn strings(v: &Value) -> impl Iterator<Item = &str> {
    list(v).iter().filter_map(Value::as_str)
}
fn keys(v: &Value) -> impl Iterator<Item = &str> {
    v.as_object()
        .into_iter()
        .flat_map(|o| o.keys().map(String::as_str))
}
fn nonempty(v: &Value) -> bool {
    v.as_object().is_some_and(|o| !o.is_empty())
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn number(v: &Value) -> Option<f64> {
    match v {
        Value::Bool(x) => Some(u8::from(*x) as f64),
        Value::Number(n) => n.as_f64(),
        Value::String(s) if s.trim().is_empty() => Some(0.),
        Value::String(s) => s.trim().parse::<f64>().ok().filter(|n| n.is_finite()),
        _ => None,
    }
}
fn numeric(n: f64) -> Value {
    if n.fract() == 0. && n.abs() <= 9_007_199_254_740_991. {
        json!(n as i64)
    } else {
        json!(n)
    }
}
pub fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let (a, b, c, d) = (&args[0], &args[1], &args[2], &args[3]);
    Ok(match op {
        "creation.supplement" => supplements::resolve(a, b, c)?.into_owned(),
        "creation.crewKit" => {
            let slots = d
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .context("Missing kit capacity")?;
            crew::place(a, b, c, slots)
                .map(|(sheet, slots)| json!({"sheet":sheet,"slots":slots}))
                .unwrap_or_default()
        }
        "creation.perform" => {
            let tables: Vec<crate::tables::Table> = serde_json::from_value(c["tables"].clone())?;
            let book = book::Book::new(&tables, text(&c["markdown"]).to_owned());
            let unit = d
                .as_f64()
                .filter(|v| (0.0..1.).contains(v))
                .context("Invalid creation draw.")?;
            let source = run::Source {
                book: &book,
                system: &c["system"],
                stock: &c["stock"],
                vices: list(&c["vices"]),
            };
            let step = run::Step {
                source: &source,
                step: a,
                records: &b["records"],
                totals: &b["totals"],
                sheet: &b["sheet"],
                input: b,
            };
            step.perform(&mut run::Draws {
                roll: &mut |expr| {
                    crate::dice::parse(expr)?.roll(|n| Ok((unit * n as f64).floor() as i64))
                },
                choose: &mut |n| Ok((unit * n as f64).floor() as usize),
            })?
        }
        "creation.options" => {
            let tables: Vec<crate::tables::Table> = serde_json::from_value(b.clone())?;
            Value::Array(book::options(
                text(a),
                &tables.iter().collect::<Vec<_>>(),
                c,
            ))
        }
        "creation.replace" => {
            let mut sheet = a.clone();
            let mut next = d.clone();
            grants::replace(
                &mut sheet,
                b,
                c,
                &mut next,
                args[4].as_u64().map(|v| v as usize),
            )?;
            json!({"sheet":sheet,"next":next})
        }
        "creation.apply" => {
            let mut v = a.clone();
            ledger::apply(&mut v, b, c)?;
            v
        }
        "creation.revert" => {
            let mut v = a.clone();
            ledger::revert(&mut v, b)?;
            v
        }
        "creation.read" => ledger::read(a, text(b), c).unwrap_or_default(),
        "creation.available" => json!(ledger::available(a, b)),
        "creation.scores" => scores::assignment(a, b),
        "creation.refuse" => json!(
            scores::validate(a, text(b), c, d)
                .err()
                .map(|e| e.to_string())
        ),
        "creation.entry" => ratings::entry(text(a)),
        "creation.derive" => ratings::derive(a, b).unwrap_or_default(),
        "creation.selection" => json!(ratings::selection(a, b, c).err().map(|e| e.to_string())),
        "creation.review" => ratings::review(a, b, c),
        "creation.issues" => ratings::issues(a, b, c),
        _ => bail!("Unknown creation operation."),
    })
}
