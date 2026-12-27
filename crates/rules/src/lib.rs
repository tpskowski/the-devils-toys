//! Deterministic rules used on the server, command line and in browser builds.
//! No SQLite handles, credentials, I/O or random draws live here.
pub mod book;
pub mod calendar;
pub mod composition;
pub mod core;
pub mod creation;
pub mod dcc;
pub mod dice;
pub mod gear;
pub mod npcs;
pub use devils_tables as tables;
pub mod warnings;
pub mod wiki;

use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

pub fn section_slug(name: &str) -> String {
    let lowered = name
        .nfkd()
        .filter(|ch| !('\u{300}'..='\u{36f}').contains(ch))
        .collect::<String>()
        .to_lowercase();
    let slug = lowered
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() {
        "section".into()
    } else {
        slug
    }
}

pub fn room_slug(name: &str) -> String {
    static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{M}+").unwrap());
    static WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]+").unwrap());
    let text = name.nfkd().collect::<String>().to_lowercase();
    let unmarked = MARKS.replace_all(&text, "");
    let slug = WORDS
        .find_iter(&unmarked)
        .map(|m| m.as_str())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() { "room".into() } else { slug }
}
// Narrow, data-only boundary shared by the native compatibility adapter,
// differential tests and the optional browser module.
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
pub fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let string = |i: usize| args[i].as_str().context("Expected text");
    let table =
        |i: usize| -> Result<tables::Table> { Ok(serde_json::from_value(args[i].clone())?) };
    let level = |i: usize| -> Result<usize> {
        let n = args[i].as_u64().unwrap_or(3);
        ensure!(n <= 6, "Invalid heading level");
        Ok(n as usize)
    };
    let tables = || -> Result<Vec<tables::Table>> { Ok(serde_json::from_value(args[0].clone())?) };
    Ok(match op {
        op if op.starts_with("core.") => core::evaluate(op, args)?,
        op if op.starts_with("creation.") => creation::evaluate(op, args)?,
        op if op.starts_with("dcc.") => dcc::evaluate(op, args)?,
        "sheet.concurrent" => json!(composition::concurrent::concurrent(
            &args[0],
            args[1] == true
        )),
        op if op.starts_with("dice.") => dice::evaluate(op, args)?,
        op if op.starts_with("books.") => composition::evaluate(op, args)?,
        op if op.starts_with("calendar.") => calendar::evaluate(op, args)?,
        "gear.held" => gear::held(&args[0], &args[1])?,
        "gear.resources" => gear::resources(&args[0], &args[1]),
        "gear.detail" => gear::detail(&args[0]),
        "npc.parse" => npcs::parse(&args[0], string(1)?),
        "npc.issues" => npcs::issues(&args[0], &args[1]),
        "sheet.warnings" => json!(warnings::for_system(
            &args[0],
            &args[1],
            args.get(2).and_then(Value::as_str)
        )),
        "tables.parse" => {
            let exclude: Vec<String> = if args[1].is_null() {
                Vec::new()
            } else {
                serde_json::from_value(args[1].clone())?
            };
            json!(tables::parse(string(0)?, &exclude))
        }
        "tables.sides" => json!(tables::SIDES),
        "tables.cells" => json!(tables::cells(string(0)?)),
        "tables.range" => json!(
            tables::row_range(string(0)?, true).map(|(min, max)| json!({"min":min,"max":max}))
        ),
        "tables.min" => json!(tables::dice_min(string(0)?)),
        "tables.max" => json!(tables::dice_max(string(0)?)),
        "tables.links" => json!(tables::link_problems(&tables()?)),
        "tables.rows" => json!(table(0)?.lines()),
        "tables.serialize" => json!(table(0)?.serialize(level(1)?)),
        "tables.set" => json!(tables::serialize_set(&tables()?, args[1].as_str())),
        "tables.splice" => json!(table(1)?.splice(string(0)?)?),
        "tables.edit" => json!(tables::edit(string(0)?, string(1)?, &table(2)?)?),
        "tables.append" => json!(table(1)?.append(string(0)?, level(2)?)),
        "tables.retarget" => json!(tables::retarget(string(0)?, string(1)?, string(2)?)),
        "tables.parseCsv" => json!(tables::csv::records(string(0)?)),
        "tables.fromCsv" => json!(tables::csv::from_csv(string(0)?)),
        "tables.toCsv" => json!(tables::csv::to_csv(&table(0)?)),
        _ => bail!("Unknown rule"),
    })
}
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn rule(operation: &str, arguments: &str) -> std::result::Result<String, String> {
    let args: Value = serde_json::from_str(arguments).map_err(|e| e.to_string())?;
    evaluate(operation, &args)
        .map(|v| v.to_string())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn unicode_slugs() {
        assert_eq!(super::room_slug("  L'Île – 天空 ①!"), "l-ile-天空-1");
        assert_eq!(super::room_slug("🗡️"), "room");
    }
}
