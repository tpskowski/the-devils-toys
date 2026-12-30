//! Validate references against the bundle itself, before it enters the registry.
use super::*;
use devils_rules::creation::{book::Book, ratings};
use regex::Regex;

pub(super) fn check(d: &Value, rules: &Files, books: &Books) -> Result<()> {
    let fields = fields(&d["characterSheet"])
        .map(|f| (key(f), f))
        .collect::<HashMap<_, _>>();
    for rule in list(&d["dice"]["results"])
        .iter()
        .chain(list(&d["dice"]["skillCheck"]["results"]))
    {
        if let Some(k) = rule["equalsField"].as_str() {
            ensure!(fields.contains_key(k), "Unknown dice result field: {k}");
        }
    }
    if let Some(rule) = d.get("classReservation") {
        let field = fields
            .get(text(&rule["field"]))
            .copied()
            .unwrap_or(&Value::Null);
        let options = list(&field["options"]);
        ensure!(
            kind(field) == "text"
                && (!options.is_empty() || !list(&rule["values"]).is_empty())
                && (options.is_empty()
                    || strings(&rule["values"])
                        .all(|name| options.iter().any(|o| o["value"] == name))),
            "Class reservations require a text field with public class options or declared values."
        );
    }
    if let Some(p) = d.get("portraits") {
        let mut seen = HashSet::new();
        ensure!(
            fields.contains_key(text(&p["field"]))
                && list(&p["profiles"])
                    .iter()
                    .all(|v| seen.insert(text(&v["name"]))
                        && (v["mirror"] == true) != v["portrait"].is_number()
                        && !list(&p["gallery"]).contains(&v["portrait"])),
            "Portrait profiles need a sheet field, unique names and either a default outside the gallery or mirroring."
        );
    }
    if let Some(generator) = d.get("nameGenerator") {
        let mut widths = HashMap::new();
        for pool in list(&generator["pools"]) {
            if let Some(k) = pool["when"]["field"].as_str() {
                ensure!(fields.contains_key(k), "Unknown name condition field: {k}");
            }
            let w = widths.entry(id(pool)).or_insert(0);
            for value in strings(&pool["values"]) {
                *w = (*w).max(value.encode_utf16().count())
            }
        }
        let token = Regex::new(r"\{([a-z][a-z0-9-]*)\}")?;
        for template in strings(&generator["templates"]) {
            let mut width = 0;
            for caps in token.captures_iter(template) {
                let key = &caps[1];
                width += widths
                    .get(key)
                    .ok_or_else(|| anyhow::anyhow!("Unknown name pool: {key}"))?;
            }
            let rest = token.replace_all(template, "");
            ensure!(
                width > 0
                    && !rest.contains(['{', '}'])
                    && width + rest.encode_utf16().count() <= 80,
                "A name template needs valid pool references and must fit in 80 characters."
            );
        }
    }
    let creation = &d["characterCreation"];
    let Some(guide) = creation.get("packetGuide") else {
        return Ok(());
    };
    let steps = list(&creation["steps"])
        .iter()
        .map(|s| (id(s), s))
        .collect::<HashMap<_, _>>();
    let packet = steps
        .get(text(&guide["packetStep"]))
        .copied()
        .unwrap_or(&Value::Null);
    let field = &packet["into"]["field"];
    ensure!(
        kind(packet) == "packet"
            && field.is_string()
            && packet.get("dice").is_none()
            && list(&packet["drawTables"]).is_empty(),
        "packetGuide requires a manual packet with a destination field."
    );
    for k in strings(&guide["resetSteps"]) {
        let step = steps.get(k).copied().unwrap_or(&Value::Null);
        ensure!(
            (kind(step) == "text"
                && step["field"] != *field
                && !text(&step["field"]).starts_with('$'))
                || (kind(step) == "grant"
                    && step["entryInto"].is_object()
                    && list(&step["reviewFrom"]) == [guide["packetStep"].clone()]),
            "Invalid dependent packet step: {k}"
        );
    }
    if let Some(view) = guide.get("presentation") {
        ensure!(
            d.get("portraits").is_none() || d["portraits"]["field"] == *field,
            "Guided portraits must use the packet field."
        );
        let tables = books
            .get(text(&d["sourceDocuments"][0]["tablesFile"]))
            .ok_or_else(|| anyhow::anyhow!("A packet guide requires a primary table set."))?;
        let headings = strings(&d["gmOnlyHeadings"])
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let md = list(&d["sourceDocuments"])
            .iter()
            .filter_map(|s| rules.get(text(&s["markdownFile"])))
            .map(|md| devils_rules::book::sections(md, &headings, false))
            .collect::<Vec<_>>()
            .join("\n\n");
        let definition = Book::new(tables, md).definition(creation);
        ensure!(
            valid_view(&definition, guide, view, &d["portraits"]),
            "Packet guide pages, profiles or entries do not match the declared creation steps and rules."
        );
    }
    Ok(())
}

fn valid_view(def: &Value, guide: &Value, view: &Value, portraits: &Value) -> bool {
    let steps = list(&def["steps"])
        .iter()
        .map(|s| (id(&s["step"]), s))
        .collect::<HashMap<_, _>>();
    let pages = list(&view["pages"]);
    let page = |name: &str| pages.iter().position(|p| kind(p) == name);
    let count = |name: &str| pages.iter().filter(|p| kind(p) == name).count();
    if ["choice", "identity", "entries", "review"]
        .iter()
        .any(|k| count(k) != 1)
        || count("portrait") > 1
        || page("choice") != Some(0)
        || pages[0]["step"] != guide["packetStep"]
        || page("review") != Some(pages.len() - 1)
        || page("identity") > page("entries")
    {
        return false;
    }
    let pronoun = text(&view["pronounStep"]);
    let is_text = |name: &str| steps.get(name).is_some_and(|s| kind(&s["step"]) == "text");
    if !is_text(pronoun) {
        return false;
    }
    let mut covered = HashSet::from([pronoun]);
    for p in pages {
        let k = text(&p["step"]);
        let Some(entry) = steps.get(k) else {
            return false;
        };
        let step = &entry["step"];
        if kind(p) == "fields" {
            if !list(&p["inputs"]).iter().any(|i| i["step"] == k) {
                return false;
            }
            for input in list(&p["inputs"]) {
                let name = text(&input["step"]);
                if !is_text(name) || !covered.insert(name) {
                    return false;
                }
            }
        } else if p.get("inputs").is_some() || !covered.insert(k) {
            return false;
        }
        match kind(p) {
            "identity" if !is_text(k) || step["field"] != "$name" => return false,
            "portrait" | "review" if kind(step) != "rules" => return false,
            "entries"
                if kind(step) != "grant"
                    || !step["entryInto"].is_object()
                    || list(&step["reviewFrom"]) != [guide["packetStep"].clone()]
                    || !list(&guide["resetSteps"]).contains(&p["step"])
                    || !list(&step["items"]).is_empty()
                    || !list(&step["roll"]).is_empty() =>
            {
                return false;
            }
            _ => {}
        }
    }
    if steps
        .iter()
        .any(|(k, s)| s["step"]["optional"] != true && !covered.contains(k))
    {
        return false;
    }
    let packet = steps[text(&guide["packetStep"])];
    let profiles = list(&view["profiles"]);
    let options = list(&packet["options"]);
    if packet["step"].get("dice").is_some()
        || profiles.len() != options.len()
        || strings(&view["lineup"]).any(|name| !profiles.iter().any(|p| p["name"] == name))
    {
        return false;
    }
    options.iter().all(|option| {
        let Some(profile) = profiles.iter().find(|p| p["name"] == option["name"]) else {
            return false;
        };
        let mapping = list(&portraits["profiles"])
            .iter()
            .find(|p| p["name"] == option["name"]);
        let attr = |k: &str| mapping.and_then(|p| p.get(k)).unwrap_or(&profile[k]);
        let fixed = list(&profile["fixed"]);
        let count = profile["count"].as_u64().unwrap_or_default() as usize;
        let mut names = HashSet::new();
        list(&option["tables"]).is_empty()
            && !(attr("mirror") == true && attr("portrait").is_number())
            && text(&option["name"]).encode_utf16().count() <= 200
            && fixed.len() + count <= 50
            && strings(&option["gear"]).all(|raw| {
                raw.encode_utf16().count() <= 400
                    && names.insert(text(&ratings::entry(raw)["title"]).to_owned())
            })
            && names.len() >= fixed.len() + count
            && names
                .iter()
                .filter(|name| fixed.iter().any(|v| v == *name))
                .count()
                == fixed.len()
            && ["noteCard", "summary"]
                .iter()
                .all(|k| profile.get(*k).is_none_or(|v| fixed.contains(v)))
    })
}
