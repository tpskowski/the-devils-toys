//! Character builders can only refer to the fields, lists and books that
//! will exist at runtime. Keep conditional save branches in declaration order.
mod capabilities;
mod packets;
mod step;
use super::*;
use devils_rules::{creation::ledger, dice};
use step::Step;
const NAME: &str = "$name";

fn choices(s: &Value, earlier: &[Step]) -> Result<()> {
    let name = id(s);
    if let Some(rule) = s.get("entryChoices") {
        let rating = earlier.iter().find(|v| v.name == rule["ratingStep"]);
        ensure!(
            s.get("entryInto").is_some()
                && ["loadouts", "items", "roll", "reviewFrom"]
                    .iter()
                    .all(|&k| s.get(k).is_none())
                && rating.is_some_and(|v| kind(v.raw) == "derive"
                    && v.raw.get("selection").is_some()
                    && keys(&rule["byRating"])
                        .all(|k| list(&v.raw["derive"]).iter().any(|entry| key(entry) == k))),
            "Entry choices in \"{name}\" need an entries field and ratings selectable in an earlier step."
        );
    }
    if let Some(loadouts) = s.get("loadouts") {
        let dice = text(&loadouts["dice"]);
        let sides = dice
            .strip_prefix('1')
            .unwrap_or(dice)
            .strip_prefix(['d', 'D'])
            .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or_default();
        let fits = |n: usize| n > 0 && sides > 0 && sides.is_multiple_of(n);
        for (_, group) in pairs(&loadouts["groups"]) {
            let sets = list(&group["sets"]);
            let mut names = HashSet::new();
            ensure!(
                fits(sets.len())
                    && sets.iter().all(|set| names.insert(text(&set["name"]))
                        && pairs(&set["lists"])
                            .flat_map(|(_, v)| list(v))
                            .all(|item| item.is_string() || fits(list(item).len()))),
                "Equipment sets in \"{name}\" need distinct names and equal die ranges."
            );
        }
    }
    Ok(())
}
fn check_keys(
    step: &Step,
    earlier: &[Step],
    fields: &HashMap<&str, &str>,
    lists: &HashSet<&str>,
) -> Result<()> {
    let name = step.name;
    let s = step.raw;
    match kind(s) {
        "grant" => choices(s, earlier)?,
        "derive" => {
            let outputs = list(&s["derive"]).iter().map(key).collect::<HashSet<_>>();
            for (_, g) in pairs(&s["selection"]["groups"]) {
                let extras = &g["specialties"];
                ensure!(
                    strings(&g["fields"])
                        .chain(keys(extras))
                        .chain(pairs(extras).flat_map(|(_, v)| strings(v)))
                        .all(|k| outputs.contains(k)),
                    "Selection in \"{name}\" names a rating the step does not calculate."
                );
            }
        }
        "roll-scores" if s["sequential"] == true => {
            let mut seen = HashSet::new();
            ensure!(
                step.writes.iter().all(|(k, _)| seen.insert(k)) && s.get("array").is_none(),
                "Sequential creation step \"{name}\" requires distinct score fields and rolled inputs."
            );
        }
        "roll-table" if s.get("editable").is_some() => ensure!(
            s.get("joinInto").is_some(),
            "Creation step \"{name}\" is editable but has no joined field for the custom value."
        ),
        _ => {}
    }
    for &(k, _) in &step.writes {
        ensure!(
            k == NAME || fields.contains_key(k),
            "Creation step \"{name}\" writes \"{k}\", which is not a field the sheet declares."
        );
    }
    for &k in &step.reads {
        ensure!(
            fields.contains_key(k),
            "Creation step \"{name}\" reads \"{k}\", which is not a field the sheet declares."
        );
    }
    for &k in &step.lists {
        let action = if kind(s) == "derive" {
            "reads armor from"
        } else {
            "stows into"
        };
        ensure!(
            lists.contains(k),
            "Creation step \"{name}\" {action} \"{k}\", which is not a list the sheet declares."
        );
    }
    Ok(())
}
fn dice_and_reviews(d: &Value, steps: &[Step]) -> Result<()> {
    for step in steps {
        if kind(step.raw) == "save" {
            let save = text(&step.raw["type"]);
            ensure!(
                list(&d["dice"]["save"]["types"])
                    .iter()
                    .any(|s| id(s) == save),
                "Creation step \"{}\" makes a \"{save}\" save, which is not one of the save types the system declares.",
                step.name
            );
        }
    }
    for step in steps {
        for expr in &step.dice {
            if let Err(e) = dice::parse(expr).and_then(|v| v.roll(|_| Ok(1))) {
                anyhow::bail!(
                    "Creation step \"{}\" rolls \"{expr}\", which this build cannot roll: {e}",
                    step.name
                );
            }
        }
    }
    for (i, step) in steps.iter().enumerate() {
        let name = step.name;
        for &source in &step.sources {
            let earlier=steps[..i].iter().find(|v|v.name==source).ok_or_else(||
                anyhow::anyhow!("Creation step \"{name}\" takes its total from \"{source}\", which is not a step before it."))?;
            ensure!(
                earlier.rolls,
                "Creation step \"{name}\" takes its total from \"{source}\", which rolls no die of its own."
            );
        }
    }
    for (i, step) in steps.iter().enumerate() {
        let s = step.raw;
        if kind(s) != "grant" {
            continue;
        }
        let name = step.name;
        let reviews = &s["reviewFrom"];
        let entries = s.get("entryInto").is_some();
        if let Some(required) = s.get("requiredEntriesFrom") {
            ensure!(
                entries && keys(required).all(|k| strings(reviews).any(|id| id == k)),
                "Required entries in \"{name}\" must come from its reviewed steps and have an entries destination."
            );
        }
        ensure!(
            s.get("describeInto").is_none() || !list(reviews).is_empty(),
            "Creation step \"{name}\" describes reviewed gear but reviews no earlier step."
        );
        ensure!(
            !entries || s.get("entryChoices").is_some() || !list(reviews).is_empty(),
            "Creation step \"{name}\" files reviewed gear as entries but reviews no earlier step."
        );
        for source in strings(reviews) {
            ensure!(
                steps[..i].iter().any(|v| v.name == source),
                "Creation step \"{name}\" reviews gear from \"{source}\", which is not a step before it."
            );
        }
    }
    for s in list(&d["characterCreation"]["steps"]) {
        ensure!(
            kind(s) != "save" || list(&s["then"]).iter().all(|v| v["automatic"] != true),
            "Creation step \"{}\" has an automatic step inside its conditional branch.",
            id(s)
        );
    }
    Ok(())
}

pub(super) fn check(d: &Value, rules: &Files, books: &Books) -> Result<()> {
    capabilities::check(d, rules, books)?;
    let sheet = &d["characterSheet"];
    let fields = fields(sheet)
        .map(|f| (key(f), kind(f)))
        .collect::<HashMap<_, _>>();
    ensure!(
        !fields.contains_key(NAME),
        "The sheet declares a field called \"{NAME}\", which is how a creation step names the character's own name."
    );
    let Some(creation) = d.get("characterCreation") else {
        return Ok(());
    };
    let mut catalogues = serde_json::json!({});
    for catalogue in list(&d["entryCatalogues"]) {
        catalogues[text(&catalogue["fieldKey"])] = catalogue["options"].clone();
    }
    devils_rules::creation::supplements::resolve(
        creation,
        &d["composition"]["modules"],
        &catalogues,
    )?;
    let steps = ledger::declared(creation)
        .map(Step::new)
        .collect::<Result<Vec<_>>>()?;
    let lists = list(&sheet["lists"])
        .iter()
        .map(key)
        .collect::<HashSet<_>>();
    let mut seen = HashSet::new();
    for step in &steps {
        ensure!(
            seen.insert(step.name),
            "Two creation steps share the id \"{}\"; a half-built character records what it has done against those ids.",
            step.name
        );
    }
    for (i, step) in steps.iter().enumerate() {
        check_keys(step, &steps[..i], &fields, &lists)?;
    }
    for entries in [false, true] {
        for step in &steps {
            step.destinations(&fields, entries)?;
        }
    }
    for step in &steps {
        if kind(step.raw) == "roll-table" {
            ensure!(
                list(&step.raw["tables"])
                    .iter()
                    .filter(|entry| entry["choose"] == true)
                    .count()
                    <= 1,
                "Creation step \"{}\" lets the player choose the table for more than one of its rolls, and one roll carries one choice.",
                step.name
            );
        }
    }
    for step in &steps {
        if kind(step.raw) == "roll-scores"
            && let Some(array) = step.raw.get("array")
        {
            let offered = list(&array["values"]).len();
            let count = list(&step.raw["scores"]).len();
            ensure!(
                offered == count,
                "Creation step \"{}\" offers {offered} numbers to assign across {count} scores.",
                step.name
            );
        }
    }
    packets::check(&steps, &d["sourceDocuments"], rules, books)?;
    dice_and_reviews(d, &steps)
}
