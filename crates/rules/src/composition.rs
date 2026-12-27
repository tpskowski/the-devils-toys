//! Resolve system books and character rules from declarative data. These
//! functions have no access to the database or the host scripting engine.
pub mod character;
pub mod concurrent;
pub mod group;
pub mod sheets;
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn pairs(v: &Value) -> impl Iterator<Item = (&String, &Value)> {
    v.as_object().into_iter().flatten()
}
fn strings(v: &Value) -> impl Iterator<Item = &str> {
    array(v).iter().filter_map(Value::as_str)
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn id(v: &Value) -> &str {
    text(&v["id"])
}
fn ordered<'a>(it: impl IntoIterator<Item = &'a str>) -> Vec<&'a str> {
    let mut out = it.into_iter().collect::<Vec<_>>();
    out.sort_unstable_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    out.dedup();
    out
}
fn compare(a: &str, b: &str) -> std::cmp::Ordering {
    icu_collator::Collator::try_new(Default::default(), Default::default())
        .expect("compiled collation")
        .compare(a, b)
}
fn overlay(base: &Value, extra: &Value) -> Value {
    let mut output = base.as_object().cloned().unwrap_or_default();
    output.extend(pairs(extra).map(|(k, v)| (k.clone(), v.clone())));
    Value::Object(output)
}
fn record(v: &Value) -> Value {
    Value::Object(v.as_object().cloned().unwrap_or_default())
}
fn items(v: &Value) -> Value {
    let mut list = pairs(v).collect::<Vec<_>>();
    list.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
    json!(list)
}
type Modules<'a> = HashMap<&'a str, &'a Value>;
fn index(d: &Value) -> Modules<'_> {
    array(&d["modules"]).iter().map(|m| (id(m), m)).collect()
}

/// Iterative graph walk. A long chain from an imported catalogue should
/// consume bounded heap space rather than the native or Wasm call stack.
fn visit<'a>(by_id: &Modules<'a>, root: &'a str, seen: &mut HashSet<&'a str>) -> Result<()> {
    let mut active = HashSet::new();
    let mut pending = vec![(root, false)];
    while let Some((key, done)) = pending.pop() {
        if done {
            active.remove(key);
            seen.insert(key);
            continue;
        }
        if seen.contains(key) {
            continue;
        }
        let m = by_id
            .get(key)
            .with_context(|| format!("Unknown required module: {key}."))?;
        ensure!(active.insert(key), "Cyclic module dependency: {key}.");
        pending.push((key, true));
        pending.extend(
            array(&m["requires"])
                .iter()
                .rev()
                .map(|dep| (text(dep), false)),
        );
    }
    Ok(())
}
pub fn validate(d: &Value, content: &Value) -> Result<()> {
    let by_id = index(d);
    ensure!(
        by_id.len() == array(&d["modules"]).len(),
        "Composition module ids must be unique."
    );
    let bases = array(&d["bases"]);
    let ids = bases.iter().map(id).collect::<HashSet<_>>();
    ensure!(ids.len() == bases.len(), "Base profile ids must be unique.");
    ensure!(
        ids.contains(text(&d["defaultBase"])),
        "The default base profile is not declared."
    );
    let mut seen = HashSet::new();
    let mut options = HashSet::new();
    for m in array(&d["modules"]) {
        visit(&by_id, id(m), &mut seen)?;
        let sheet = &m["characterSheet"];
        ensure!(
            text(&sheet["addToSheet"]).is_empty()
                || sheet["scope"] == "character" && m["kind"] == "mechanic",
            "Only character mechanics can offer optional sheet fields: {}.",
            id(m)
        );
        for other in strings(&m["conflictsWith"]) {
            ensure!(
                by_id.contains_key(other),
                "Unknown conflicting module: {other}."
            )
        }
        if content.is_array() {
            for k in array(&m["contentModules"]) {
                ensure!(
                    array(content).contains(k),
                    "Unknown content module: {}.",
                    text(k)
                )
            }
        }
        for o in array(&m["characterOptions"]) {
            ensure!(
                options.insert(id(o)),
                "Duplicate character option: {}.",
                id(o)
            );
            for k in strings(&o["requires"]) {
                ensure!(by_id.contains_key(k), "Unknown option dependency: {k}.")
            }
        }
    }
    for b in bases {
        ensure!(
            !array(&b["modules"]).is_empty(),
            "Base {} has no modules.",
            id(b)
        );
        for name in strings(&b["modules"]).chain(strings(&b["characterRequires"])) {
            visit(&by_id, name, &mut seen)?
        }
    }
    let mut variants = HashSet::new();
    for v in array(&d["mechanicVariants"]) {
        let pair = (text(&v["mechanic"]), text(&v["variant"]));
        ensure!(
            variants.insert(pair),
            "Duplicate mechanic variant: {}/{}.",
            pair.0,
            pair.1
        );
        for k in strings(&v["requires"]) {
            visit(&by_id, k, &mut seen)?
        }
    }
    let mut modes = HashSet::new();
    for mode in array(&d["modes"]) {
        let key = id(mode);
        ensure!(modes.insert(key), "Duplicate composition mode: {key}.");
        visit(&by_id, text(&mode["moduleId"]), &mut seen)?;
        let choices = array(&mode["choices"]);
        let ids = choices.iter().map(id).collect::<HashSet<_>>();
        ensure!(
            ids.len() == choices.len() && ids.contains(text(&mode["default"])),
            "Invalid choices for mode: {key}."
        );
        for c in choices {
            let values = overlay(
                &c["characterResolutions"],
                &c["characterLink"]["characterResolutions"],
            );
            for (mechanic, v) in pairs(&values) {
                ensure!(
                    variants.contains(&(mechanic.as_str(), text(v))),
                    "Unknown default character mechanic: {key}/{mechanic}/{}.",
                    text(v)
                )
            }
        }
        for c in choices.iter().filter(|c| c["characterLink"].is_object()) {
            let fields = &c["characterLink"]["sharedFields"];
            let n = array(fields).len();
            ensure!(
                n > 0 && n == strings(fields).collect::<HashSet<_>>().len(),
                "Linked characters need unique shared fields: {key}/{}.",
                id(c)
            );
        }
    }
    Ok(())
}

fn required<'a>(
    by_id: &Modules<'a>,
    roots: impl IntoIterator<Item = &'a str>,
    label: &str,
) -> Result<HashSet<&'a str>> {
    let mut result = HashSet::new();
    let mut pending = roots.into_iter().collect::<Vec<_>>();
    pending.reverse();
    while let Some(key) = pending.pop() {
        if !result.insert(key) {
            continue;
        }
        let m = by_id
            .get(key)
            .with_context(|| format!("Unknown {label}: {key}."))?;
        pending.extend(array(&m["requires"]).iter().rev().map(text));
    }
    Ok(result)
}
fn base<'a>(d: &'a Value, config: &Value) -> Result<&'a Value> {
    let target = config.get("base").unwrap_or(&d["defaultBase"]);
    array(&d["bases"])
        .iter()
        .find(|b| b["id"] == *target)
        .with_context(|| format!("Unknown base profile: {}.", text(target)))
}
pub fn supplements<'a>(d: &'a Value, config: &Value) -> Result<Vec<&'a Value>> {
    let base = base(d, config)?;
    let by_id = index(d);
    let fixed = required(&by_id, strings(&base["modules"]), "module")?;
    let blocked = fixed
        .iter()
        .flat_map(|id| strings(&by_id[id]["conflictsWith"]))
        .collect::<HashSet<_>>();
    let mut enabled = vec![];
    for m in array(&d["modules"]) {
        if matches!(text(&m["kind"]), "base" | "mechanic") || fixed.contains(id(m)) {
            continue;
        }
        let needs = required(&by_id, [id(m)], "module")?;
        if !needs.iter().any(|key| {
            let child = by_id[key];
            blocked.contains(key)
                || child["kind"] == "base" && !array(&base["modules"]).contains(&child["id"])
                || strings(&child["conflictsWith"]).any(|c| fixed.contains(c) || needs.contains(c))
        }) {
            enabled.push(m)
        }
    }
    Ok(enabled)
}

/// Resolve a previously validated system. New declarations go through
/// validate before installation. A null input selects the published default.
fn offered(modules: &[&Value]) -> (Map<String, Value>, Map<String, Value>) {
    let mut variants = Map::new();
    let mut personal = Map::new();
    for m in modules {
        for entry in array(&m["mechanics"]) {
            let target = if entry["scope"] == "room" {
                &mut variants
            } else {
                &mut personal
            };
            let choices = target
                .entry(id(entry))
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .unwrap();
            if !choices.contains(&entry["variant"]) {
                choices.push(entry["variant"].clone())
            }
        }
    }
    (variants, personal)
}

/// Resolve an existing world on a replacement release. Only a previously used
/// rule (or the declared base default) can break a newly introduced tie.
pub fn upgrade(old: &Value, incoming: &Value) -> Result<Value> {
    let mut config = old["configuration"].clone();
    let base = base(incoming, &config)?;
    let by_id = index(incoming);
    let selected = required(
        &by_id,
        strings(&base["modules"]).chain(strings(&config["modules"])),
        "module",
    )?;
    let modules = ordered(selected)
        .into_iter()
        .map(|key| by_id[key])
        .collect::<Vec<_>>();
    for (key, choices) in offered(&modules).0 {
        if array(&choices).len() < 2 || config["resolutions"].get(&key).is_some() {
            continue;
        }
        if let Some(used) = old["mechanics"]
            .get(&key)
            .or_else(|| old["base"]["mechanics"].get(&key))
            .or_else(|| base["mechanics"].get(&key))
            .filter(|v| array(&choices).contains(v))
        {
            config["resolutions"][key] = used.clone();
        }
    }
    let result = resolve(incoming, &config, &Value::Null, false)?;
    for (key, variant) in pairs(&old["mechanics"]) {
        ensure!(
            result["mechanics"][key] == *variant,
            "System update would change the existing {key} rule from {}. Retain that variant for existing rooms.",
            text(variant)
        );
    }
    Ok(result)
}

pub fn resolve(d: &Value, config: &Value, previous: &Value, allow_removal: bool) -> Result<Value> {
    if d.is_null() {
        return Ok(Value::Null);
    }
    let base = base(d, config)?;
    let by_id = index(d);
    let fixed = required(&by_id, strings(&base["modules"]), "module")?;
    let selected = required(
        &by_id,
        strings(&base["modules"]).chain(strings(&config["modules"])),
        "module",
    )?;
    let ids = ordered(selected.iter().copied());
    let modules = ids.iter().map(|key| by_id[key]).collect::<Vec<_>>();
    let cross = modules.iter().filter(|m| m["kind"] == "crossover").count();
    ensure!(
        cross <= 1,
        "Choose exactly one crossover mode; an existing mode cannot be replaced."
    );
    ensure!(
        cross != 0 || modules.iter().filter(|m| m["kind"] == "flick").count() <= 1,
        "Enable a crossover mode before selecting more than one Flick."
    );
    for m in &modules {
        let label = text(&m["label"]);
        ensure!(
            !(m["kind"] == "mechanic"
                && m["characterSheet"]["protect"] == true
                && array(&config["modules"]).contains(&m["id"])),
            "Select the supplement that provides {label}."
        );
        ensure!(
            m["crossoverOnly"] != true || cross > 0 || fixed.contains(id(m)),
            "{label} requires a crossover mode."
        );
        ensure!(
            m["kind"] != "base" || array(&base["modules"]).contains(&m["id"]),
            "{label} is another base; add its supplemental module instead."
        );
        for c in strings(&m["conflictsWith"]) {
            if selected.contains(c) {
                bail!("{label} conflicts with {}.", text(&by_id[c]["label"]))
            }
        }
    }
    let (variants, mut personal) = offered(&modules);
    let resolutions = &config["resolutions"];
    let mut mechanics = json!({});
    for (key, list) in &variants {
        let chosen = resolutions.get(key);
        if let Some(v) = chosen {
            ensure!(
                array(list).contains(v),
                "Invalid resolution for {key}: {}.",
                text(v)
            )
        }
        ensure!(
            array(list).len() <= 1 || chosen.is_some(),
            "Resolve {key} explicitly: {}.",
            ordered(strings(list)).join(", ")
        );
        mechanics[key] = chosen.unwrap_or(&list[0]).clone();
    }
    for (key, _) in pairs(resolutions) {
        ensure!(
            variants.contains_key(key),
            "Resolution names an unavailable mechanic: {key}."
        );
    }
    for labels in personal.values_mut() {
        *labels = json!(ordered(strings(labels)))
    }
    let mut modes = json!({});
    let mut picks = vec![];
    for mode in array(&d["modes"])
        .iter()
        .filter(|m| selected.contains(text(&m["moduleId"])))
    {
        let key = id(mode);
        let choice = config["modes"].get(key).unwrap_or(&mode["default"]);
        let c = array(&mode["choices"])
            .iter()
            .find(|v| v["id"] == *choice)
            .with_context(|| format!("Unknown choice for {}.", text(&mode["label"])))?;
        modes[key] = choice.clone();
        picks.push((mode, c));
    }
    for (key, _) in pairs(&config["modes"]) {
        ensure!(modes.get(key).is_some(), "Mode is not enabled: {key}.");
    }
    let mut defaults = json!({});
    let mut links = vec![];
    for (mode, choice) in picks {
        for (key, v) in pairs(&choice["characterResolutions"]) {
            ensure!(
                defaults.get(key).is_none_or(|old| old == v),
                "Conflicting default character rules: {key}."
            );
            defaults[key] = v.clone();
        }
        if let Some(link) = choice.get("characterLink") {
            links.push(overlay(
                &json!({"modeId":mode["id"],"modeValue":choice["id"],"moduleId":mode["moduleId"]}),
                link,
            ));
        }
    }
    if !previous.is_null() {
        ensure!(
            previous["base"] == base["id"],
            "The room's base profile is locked."
        );
        let old = resolve(d, previous, &Value::Null, false)?;
        for k in strings(&old["moduleIds"]) {
            ensure!(
                allow_removal || selected.contains(k),
                "Configuration is addition-only; cannot remove {k}."
            )
        }
        for (k, v) in pairs(&previous["resolutions"]) {
            let available = variants.get(k).is_some_and(|l| array(l).contains(v));
            ensure!(
                allow_removal && !available || resolutions[k] == *v,
                "The existing resolution for {k} is locked."
            );
        }
        for (k, v) in pairs(&old["configuration"]["modes"]) {
            ensure!(
                allow_removal && modes.get(k).is_none() || modes[k] == *v,
                "The existing mode for {k} is locked."
            );
        }
    }
    let mut configuration = json!({"base":base["id"],"modules":ordered(strings(&config["modules"])),"resolutions":record(resolutions)});
    if modes.as_object().is_some_and(|m| !m.is_empty()) {
        configuration["modes"] = modes.clone()
    }
    let mut options = modules
        .iter()
        .flat_map(|m| array(&m["characterOptions"]))
        .filter(|o| strings(&o["requires"]).all(|r| selected.contains(r)))
        .collect::<Vec<_>>();
    options.sort_by(|a, b| compare(id(a), id(b)));
    let cache = json!([base["id"], ids, items(resolutions), items(&modes)]).to_string();
    Ok(
        json!({"configuration":configuration,"base":base,"moduleIds":ids,"contentModuleIds":ordered(modules.iter().flat_map(|m|strings(&m["contentModules"]))),
       "mechanics":mechanics,"characterResolutions":defaults,"characterMechanics":personal,"characterOptions":options,
       "modules":modules,"characterLinks":links,"cacheKey":cache}),
    )
}
pub fn merge(d: &Value, current: &Value, incoming: &Value) -> Result<Value> {
    let a = resolve(d, current, &Value::Null, false)?;
    let b = resolve(d, incoming, &Value::Null, false)?;
    let (old, new) = (&a["configuration"], &b["configuration"]);
    let next = json!({"base":new["base"],"modules":ordered(strings(&old["modules"]).chain(strings(&new["modules"]))),
        "resolutions":overlay(&old["resolutions"],&new["resolutions"]),"modes":overlay(&old["modes"],&new["modes"])});
    let merged = resolve(d, &next, old, false)?;
    for (key, v) in pairs(&b["mechanics"]) {
        ensure!(
            merged["mechanics"][key] == *v,
            "The campaign requires {key}: {}; the room uses {}.",
            text(v),
            merged["mechanics"][key].as_str().unwrap_or("undefined")
        )
    }
    Ok(merged)
}
pub fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let (a, b, c, d) = (&args[0], &args[1], &args[2], &args[3]);
    match op {
        "books.recovery" => Ok(sheets::recovery_option(a, b, c).unwrap_or_default()),
        "books.fullRecovery" => Ok(sheets::full_recovery(a, b).unwrap_or_default()),
        "books.validate" => {
            validate(a, b)?;
            Ok(Value::Null)
        }
        "books.resolve" => {
            validate(a, &Value::Null)?;
            resolve(a, b, c, d == true)
        }
        "books.supplements" => {
            validate(a, &Value::Null)?;
            Ok(json!(supplements(a, &json!({"base":b}))?))
        }
        "books.merge" => merge(a, b, c),
        "books.group" | "books.context" | "books.new" | "books.inferred" | "books.entries" => {
            let world = resolve(&a["composition"], b, &Value::Null, false)?;
            match op {
                "books.group" => group::page(a, &world),
                "books.context" => character::resolve_sheet(a, &world, c, d),
                "books.new" => character::new_context(a, &world, c.as_str()),
                "books.inferred" => Ok(character::inferred(a, c)),
                _ => Ok(character::entries(a, &world)),
            }
        }
        _ => bail!("Unknown composition operation."),
    }
}

#[cfg(test)]
mod upgrade_tests {
    use super::*;

    #[test]
    fn existing_rooms_keep_their_rules() {
        let mut first = json!({
            "defaultBase":"core",
            "bases":[{"id":"core","modules":["home"],"mechanics":{"rest":"standard"}}],
            "modules":[
                {"id":"home","kind":"base","mechanics":[{"id":"rest","variant":"standard","scope":"room"}]},
                {"id":"add","kind":"book"}
            ]
        });
        let mut next = first.clone();
        next["modules"][1]["mechanics"] = json!([{"id":"rest","variant":"short","scope":"room"}]);
        let expanded = json!({"base":"core","modules":["add"],"resolutions":{}});
        let old = resolve(&first, &expanded, &Value::Null, false).unwrap();
        let plain = resolve(&first, &Value::Null, &Value::Null, false).unwrap();
        assert_eq!(
            upgrade(&plain, &next).unwrap()["configuration"],
            plain["configuration"]
        );
        let updated = upgrade(&old, &next).unwrap();
        assert_eq!(
            updated["configuration"]["resolutions"],
            json!({"rest":"standard"})
        );
        assert_eq!(upgrade(&updated, &next).unwrap(), updated);

        first["modules"][0]["mechanics"] = json!([]);
        let unlabelled = resolve(&first, &expanded, &Value::Null, false).unwrap();
        assert_eq!(upgrade(&unlabelled, &next).unwrap(), updated);
        first["bases"][0]["mechanics"] = json!({});
        let unlabelled = resolve(&first, &expanded, &Value::Null, false).unwrap();
        assert_eq!(upgrade(&unlabelled, &next).unwrap(), updated);
        next["bases"][0]["mechanics"] = json!({});
        assert!(
            upgrade(&unlabelled, &next)
                .unwrap_err()
                .to_string()
                .starts_with("Resolve rest")
        );
        next["modules"][0]["mechanics"] = json!([]);
        assert!(
            upgrade(&old, &next)
                .unwrap_err()
                .to_string()
                .contains("would change")
        );
        assert!(
            upgrade(&updated, &next)
                .unwrap_err()
                .to_string()
                .contains("Invalid resolution")
        );
        next["modules"][1]["mechanics"] = json!([]);
        assert!(
            upgrade(&old, &next)
                .unwrap_err()
                .to_string()
                .contains("would change")
        );
    }
}
