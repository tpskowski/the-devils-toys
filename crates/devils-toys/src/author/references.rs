//! Installation checks that depend on other parts of the same package.
//! No rule or book supplied by a system is executed.
mod creation;
mod fields;
use crate::registry::table_document;
use anyhow::{Result, ensure};
use devils_rules::{composition, tables::Table};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

type Modules<'a> = HashMap<&'a str, &'a Value>;
type Files = BTreeMap<String, String>;
type Books = BTreeMap<String, Vec<Table>>;

fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn strings(v: &Value) -> impl Iterator<Item = &str> {
    list(v).iter().filter_map(Value::as_str)
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn id(v: &Value) -> &str {
    text(&v["id"])
}
fn key(v: &Value) -> &str {
    text(&v["key"])
}
fn kind(v: &Value) -> &str {
    text(&v["kind"])
}
fn pairs(v: &Value) -> impl Iterator<Item = (&String, &Value)> {
    v.as_object().into_iter().flatten()
}
fn keys(v: &Value) -> impl Iterator<Item = &str> {
    pairs(v).map(|(k, _)| k.as_str())
}
fn fields(v: &Value) -> impl Iterator<Item = &Value> {
    list(&v["sections"]).iter().flat_map(|s| list(&s["fields"]))
}

fn groups(d: &Value, modules: &Modules) -> Result<()> {
    let c = &d["composition"];
    let pages = std::iter::once(&d["groupPage"])
        .chain(list(&c["bases"]).iter().map(|b| &b["groupPage"]))
        .chain(list(&c["modules"]).iter().map(|m| &m["groupPage"]))
        .chain(
            list(&c["mechanicVariants"])
                .iter()
                .flat_map(|v| [&v["groupPage"], &v["groupPageChanges"]]),
        );
    for page in pages.filter(|p| p.get("sections").is_some()) {
        composition::group::validate(page)?;
        for asset in list(&page["groupAssets"]) {
            for p in list(&asset["profiles"]) {
                for dependency in strings(&p["requires"]) {
                    ensure!(
                        modules.contains_key(dependency),
                        "Unknown asset profile dependency: {}/{dependency}.",
                        kind(asset)
                    );
                }
            }
        }
    }
    Ok(())
}
fn catalogues(d: &Value, modules: &Modules, fields: &fields::Fields) -> Result<()> {
    let mut seen = HashSet::new();
    let npc = list(&d["npcStatblock"]["fields"])
        .iter()
        .map(|f| (key(f), kind(f)))
        .collect::<HashMap<_, _>>();
    for entry in list(&d["npcCatalog"]["entries"]) {
        let name = id(entry);
        ensure!(seen.insert(name), "Duplicate NPC catalogue id: {name}.");
        for k in strings(&entry["requires"]) {
            ensure!(
                modules.contains_key(k),
                "Unknown NPC catalogue dependency: {k}."
            );
        }
        for (k, v) in pairs(&entry["statblock"]) {
            ensure!(
                npc.get(k.as_str()).is_some_and(|&ty| if ty == "number" {
                    v.is_number()
                } else {
                    v.is_string()
                }),
                "Invalid NPC catalogue statblock field: {name}/{k}."
            );
        }
    }
    let mut used_fields = HashSet::new();
    let mut ids = HashSet::new();
    for c in list(&d["entryCatalogues"]) {
        let k = text(&c["fieldKey"]);
        ensure!(
            used_fields.insert(k),
            "Duplicate entry catalogue field: {k}."
        );
        ensure!(
            fields.has(k, "entries"),
            "Entry catalogue needs an entries field: {k}."
        );
        for option in list(&c["options"]) {
            ensure!(
                ids.insert(id(option)),
                "Duplicate catalogue entry: {}.",
                id(option)
            );
            for module in strings(&option["requires"]).chain(strings(&option["providers"])) {
                ensure!(
                    modules.contains_key(module),
                    "Unknown entry catalogue dependency: {module}."
                );
            }
        }
    }
    Ok(())
}
fn advancement(a: &Value, fields: &fields::Fields, tables: &HashMap<&str, &Table>) -> Result<()> {
    for (_, skills) in pairs(&a["skills"]) {
        for k in keys(skills) {
            let reserved = k.starts_with("dcc")
                || matches!(
                    k,
                    "constructor"
                        | "__defineGetter__"
                        | "__defineSetter__"
                        | "hasOwnProperty"
                        | "__lookupGetter__"
                        | "__lookupSetter__"
                        | "isPrototypeOf"
                        | "propertyIsEnumerable"
                        | "toString"
                        | "valueOf"
                        | "__proto__"
                        | "toLocaleString"
                );
            ensure!(
                !reserved && (fields.has(k, "number") || fields.has(k, "text")),
                "Unknown or reserved advancement skill field: {k}"
            );
        }
    }
    let f = &a["creation"];
    let occupation = text(&f["occupationTable"]);
    for k in [
        occupation,
        text(&f["equipmentTable"]),
        text(&f["augurTable"]),
    ]
    .into_iter()
    .chain(pairs(&f["languageTables"]).map(|(_, v)| text(v)))
    {
        ensure!(
            tables.get(k).is_some_and(|t| {
                let die = t.dice.strip_prefix('1').unwrap_or(&t.dice);
                die.starts_with(['d', 'D'])
                    && !t.rows.is_empty()
                    && t.columns.len() >= if k == occupation { 3 } else { 1 }
            }),
            "Missing or incompatible character creation table: {k}"
        );
    }
    Ok(())
}

fn books(d: &Value, files: &Files, modules: &Modules, fields: &fields::Fields) -> Result<Books> {
    let sources = list(&d["sourceDocuments"]);
    for source in sources {
        let name = id(source);
        ensure!(
            list(&source["tablesRequires"]).is_empty() || !text(&source["tablesFile"]).is_empty(),
            "Source table dependencies need a tablesFile: {name}."
        );
        for k in strings(&source["tablesRequires"]) {
            ensure!(
                modules.contains_key(k),
                "Unknown source table dependency: {name}/{k}."
            );
        }
    }
    let mut sets = Books::new();
    for (file, raw) in files {
        let mut tables = table_document(raw.as_bytes(), Some(file))?;
        let requires = sources
            .iter()
            .filter(|s| s["tablesFile"] == *file)
            .flat_map(|s| strings(&s["tablesRequires"]))
            .collect::<Vec<_>>();
        if !requires.is_empty() {
            for t in &mut tables {
                t.requires
                    .get_or_insert_default()
                    .extend(requires.iter().map(|s| s.to_string()));
            }
        }
        sets.insert(file.clone(), tables);
    }
    let mut all = HashMap::new();
    for t in sets.values().flatten() {
        ensure!(
            all.insert(t.id.as_str(), t).is_none(),
            "System table ids must be unique across source documents."
        );
    }
    if let Some(a) = d.get("dccAdvancement") {
        advancement(a, fields, &all)?;
    }
    for table in sets.values().flatten() {
        let from = &table.id;
        let mut stack = table
            .requires
            .iter()
            .flatten()
            .map(String::as_str)
            .collect::<Vec<_>>();
        for k in &stack {
            ensure!(
                modules.contains_key(k),
                "Unknown system table dependency: {from}/{k}."
            );
        }
        // Follow transitive dependencies iteratively. Cycles and unknown
        // module edges have already been rejected by composition::validate.
        let mut closure = HashSet::new();
        while let Some(k) = stack.pop() {
            if closure.insert(k)
                && let Some(m) = modules.get(k)
            {
                stack.extend(strings(&m["requires"]));
            }
        }
        for row in &table.rows {
            let Some(k) = row.next_table_id.as_deref().filter(|s| !s.is_empty()) else {
                continue;
            };
            let target = all
                .get(k)
                .ok_or_else(|| anyhow::anyhow!("System table link not found: {k}."))?;
            ensure!(
                table.classification.as_deref() != Some("player")
                    || target.classification.as_deref() == Some("player"),
                "Player table links to a restricted table: {from}."
            );
            ensure!(
                target
                    .requires
                    .iter()
                    .flatten()
                    .all(|v| closure.contains(v.as_str())),
                "System table link needs additional modules: {from}/{k}."
            );
        }
    }
    Ok(sets)
}

fn bundle(d: &Value, tables: &Files, builtins: &[String]) -> Result<Books> {
    if let Some(c) = d.get("composition") {
        let content = list(&d["contentModules"])
            .iter()
            .map(|m| m["id"].clone())
            .collect();
        composition::validate(c, &Value::Array(content))?;
    }
    let modules = list(&d["composition"]["modules"])
        .iter()
        .map(|m| (id(m), m))
        .collect::<Modules>();
    groups(d, &modules)?;
    let catalog = fields::Fields::new(d);
    catalog.mechanics(d, &modules)?;
    let books = books(d, tables, &modules, &catalog)?;
    catalogues(d, &modules, &catalog)?;
    catalog.choices(d)?;
    ensure!(
        !builtins.iter().any(|k| k == id(d)),
        "\"{}\" is a system this application ships. Give the bundle another id.",
        id(d)
    );
    fields::base(d)?;
    Ok(books)
}

pub(crate) fn check(d: &Value, rules: &Files, tables: &Files) -> Result<()> {
    static BUILTINS: std::sync::LazyLock<Vec<String>> = std::sync::LazyLock::new(|| {
        serde_json::from_slice(include_bytes!(concat!(
            env!("OUT_DIR"),
            "/BUILTIN_SYSTEM_IDS"
        )))
        .expect("compiled built-in system ids")
    });
    let books = bundle(d, tables, &BUILTINS)?;
    creation::check(d, rules, &books)
}

/// The line-oriented differential runner never opens an installation.
pub(crate) fn probe(args: Value) -> Result<Value> {
    #[derive(serde::Deserialize)]
    struct Bundle {
        system: Value,
        #[serde(default)]
        rules: Files,
        #[serde(default)]
        tables: Files,
        #[serde(default)]
        builtins: Vec<String>,
        phase: Option<String>,
    }
    let [input]: [Bundle; 1] = serde_json::from_value(args)?;
    match input.phase.as_deref() {
        Some("bundle") => {
            bundle(&input.system, &input.tables, &input.builtins)?;
        }
        Some("creation") => {
            let books = input
                .tables
                .iter()
                .map(|(k, v)| Ok((k.clone(), table_document(v.as_bytes(), Some(k))?)))
                .collect::<Result<Books>>()?;
            creation::check(&input.system, &input.rules, &books)?;
        }
        _ => check(&input.system, &input.rules, &input.tables)?,
    }
    Ok(Value::Bool(true))
}
