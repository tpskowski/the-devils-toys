//! Cross-field constraints shared by the catalog reader and live registry.
use super::mesh;
use devils_contracts::schema::Constraint;
use devils_rules::{creation::ledger, tables::SIDES};
use serde_json::Value;
use std::collections::HashSet;
pub(super) struct Issue {
    pub key: String,
    pub reason: String,
}
fn invalid(key: impl Into<String>, reason: impl Into<String>) -> Issue {
    Issue {
        key: key.into(),
        reason: reason.into(),
    }
}
type Result = std::result::Result<(), Issue>;
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn fields(v: &Value) -> impl Iterator<Item = (&String, &Value)> {
    v.as_object().into_iter().flatten()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn ascending(values: &[Value]) -> bool {
    values.windows(2).all(|pair| n(&pair[0]) < n(&pair[1]))
}
pub(super) fn check(rule: &Constraint, v: &mut Value) -> Result {
    use Constraint::*;
    let has = |key: &str| v.get(key).is_some();
    let items = list(v);
    let message = match rule {
        StoredRows
            if list(&v["rows"]).iter().any(|row| {
                n(&row["max"]) < n(&row["min"])
                    || list(&row["cells"]).len() != list(&v["columns"]).len()
            }) =>
        {
            "Invalid row range or column count."
        }
        RetiredTheme => {
            if let Some(next) = retired().get(text(v)) {
                *v = next.clone()
            }
            return Ok(());
        }
        UniqueIds
            if items
                .iter()
                .map(|x| text(&x["id"]))
                .collect::<HashSet<_>>()
                .len()
                != items.len() =>
        {
            "Ids must be unique."
        }
        RequiredRule if v["required"] == true && v["default"] != true => {
            "A required rule is always on, so its default cannot be false."
        }
        CustomDie => return mesh::check(v).map_err(|e| invalid("", e.to_string())),
        Unique
            if items
                .iter()
                .enumerate()
                .any(|(i, x)| items[..i].contains(x)) =>
        {
            "Values must be unique."
        }
        Creation => {
            let mut ids = HashSet::new();
            if ledger::declared(v).all(|step| ids.insert(text(&step["id"]))) {
                return Ok(());
            }
            "Two creation steps share an id."
        }
        Column if has("column") && has("columnFirstOf") => {
            "A table roll names either one column or a columnFirstOf to choose between, and not both."
        }
        Position if has("fromPacket") != has("position") => {
            "A table roll resolving an earlier packet names both fromPacket and position."
        }
        Table
            if ["table", "firstOf", "fromPacket"]
                .into_iter()
                .filter(|key| has(key))
                .count()
                != 1 =>
        {
            "A table roll names one table, a firstOf choice, or an earlier packet, and only one."
        }
        Choose if v["choose"] == true && !has("firstOf") => {
            "A table roll only lets the player choose where it offers a firstOf to choose between."
        }
        Advancement => return advancement(v),
        DieSides if !SIDES.contains(&n(v)) => "Use a supported die.",
        Borrowed
            if items.len() != 2
                && (!SIDES.contains(&(items.len() as i64)) || matches!(items.len(), 44 | 66)) =>
        {
            "Unsupported fumble table length."
        }
        Bounds if v["when"][1] == "between" && v["when"].get(3).is_none() => {
            "A range needs two bounds."
        }
        Roll if matches!(text(&v["op"]), "roll" | "save") && !has("sides") => {
            "A roll requires a supported die."
        }
        Combat
            if !list(&v["dice"]).contains(&v["baseDie"])
                || v["tables"].get(text(&v["fumbleTable"])).is_none() =>
        {
            "Declare a base die and fumble table available in combat."
        }
        Dialog
            if {
                let mut seen = HashSet::new();
                let choices = list(&v["choices"]);
                !choices
                    .iter()
                    .any(|c| c["value"] == "" && c.get("input").is_none())
                    || !choices.iter().all(|c| seen.insert(text(&c["value"])))
            } =>
        {
            "Choose unique values and include a blank option without input."
        }
        ManeuverTable if !valid_dialog_table(v) => {
            "Dialog choices and preview tiers must match the maneuver table."
        }
        ModifierLimits if n(&v["min"]) > n(&v["max"]) => {
            "The minimum modifier cannot exceed the maximum."
        }
        ResultBounds
            if v["min"]
                .as_i64()
                .zip(v["max"].as_i64())
                .is_some_and(|(a, b)| a > b)
                || v["equals"].as_i64().is_some_and(|x| {
                    has("equalsField")
                        || v["min"].as_i64().is_some_and(|a| a > x)
                        || v["max"].as_i64().is_some_and(|b| b < x)
                }) =>
        {
            "Invalid dice result bounds."
        }
        ResultCoverage
            if (has("tiers") && has("results"))
                || (has("modifierLimits") && !has("results"))
                || (has("results") && !covers(list(&v["results"]))) =>
        {
            "Use one outcome format and cover every integer total for configurable presets."
        }
        TierThreshold
            if has("tiers")
                && !(1..n(&v["tiers"]["strongHitAt"])).contains(&n(&v["defaultDifficulty"])) =>
        {
            return Err(invalid(
                "defaultDifficulty",
                "The first hit threshold must be positive and lower than the strong hit threshold.",
            ));
        }
        Ascending if !ascending(items) => "Values must be in ascending order.",
        Agility
            if items.first().is_some_and(|x| x["minAgility"] != 0)
                || items
                    .windows(2)
                    .any(|p| n(&p[0]["minAgility"]) >= n(&p[1]["minAgility"])) =>
        {
            "Start at zero and increase Agility thresholds."
        }
        Context
            if has("contextStart")
                && (list(&v["contextStart"]).len() != list(&v["effects"]).len()
                    || list(&v["contextStart"])
                        .iter()
                        .enumerate()
                        .any(|(i, x)| n(x) > i as i64)) =>
        {
            "Each effect must reference itself or an earlier tier."
        }
        Language if fields(v).map(|(_, x)| n(x)).sum::<i64>() != 100 => {
            "Language weights must total 100."
        }
        _ => return Ok(()),
    };
    Err(invalid("", message))
}
fn valid_dialog_table(combat: &Value) -> bool {
    let Some(choices) = combat["maneuver"]["dialog"]["choices"].as_array() else {
        return true;
    };
    let Some(deeds) = combat["mightyDeeds"].as_array() else {
        return false;
    };
    let standard = choices
        .iter()
        .filter(|c| !matches!(text(&c["value"]), "" | "Custom"))
        .count();
    standard == deeds.len()
        && choices.iter().all(|c| {
            let previews = c.get("previews");
            match text(&c["value"]) {
                "" | "Custom" => previews.is_none(),
                name => deeds.iter().find(|d| d["name"] == name).is_some_and(|d| {
                    previews.is_none_or(|p| list(p).len() == list(&d["effects"]).len())
                }),
            }
        })
}

fn advancement(d: &Value) -> Result {
    let create = &d["creation"];
    let classes = &d["classes"];
    for class in list(&d["play"]["checks"]["skillClasses"]) {
        if classes.get(text(class)).is_none() {
            return Err(invalid(
                "play.checks.skillClasses",
                format!("Unknown skill class: {}", text(class)),
            ));
        }
    }
    if let Some(combat) = d.get("combat") {
        let tables = &combat["tables"];
        let referenced = std::iter::once(&create["baseCombat"])
            .chain(fields(classes).flat_map(|(_, class)| list(&class["rows"])));
        for row in referenced {
            let key = text(&row["criticalTable"]);
            if tables.get(key).is_none() {
                return Err(invalid(
                    format!("combat.tables.{key}"),
                    "Missing referenced critical table.",
                ));
            }
        }
        for (key, table) in fields(tables) {
            let rows = list(table);
            for (i, row) in rows.iter().enumerate() {
                let low = row["min"].as_i64();
                let high = row["max"].as_i64();
                let previous = i.checked_sub(1).map(|j| n(&rows[j]["max"]) + 1);
                if previous != low
                    || high.is_none() != (i + 1 == rows.len())
                    || low.zip(high).is_some_and(|(a, b)| a > b)
                {
                    return Err(invalid(
                        format!("combat.tables.{key}"),
                        "Rows must cover every integer exactly once in ascending order, with open outer bounds.",
                    ));
                }
            }
        }
    }
    let alignments = &create["alignmentDescriptions"];
    if fields(alignments).next().is_none()
        || fields(alignments).any(|(k, _)| {
            [&create["tongues"], &d["deities"], &d["skills"]]
                .iter()
                .any(|dict| dict.get(k).is_none())
        })
    {
        return Err(invalid(
            "creation.alignmentDescriptions",
            "Each alignment needs a tongue, faith and skills.",
        ));
    }
    let ancestries = &create["ancestries"];
    if fields(ancestries)
        .filter(|(_, a)| list(&a["prefixes"]).is_empty())
        .count()
        != 1
        || fields(ancestries).any(|(k, _)| create["languageTables"].get(k).is_none())
    {
        return Err(invalid(
            "creation.ancestries",
            "Declare one default ancestry and a language table for each ancestry.",
        ));
    }
    let values = &create["coinValues"];
    let change = list(&create["changeCoins"]);
    if values
        .get(text(&create["levelOneStart"]["goldUnit"]))
        .is_none()
        || change.iter().any(|u| values.get(text(u)).is_none())
        || change.last().is_none_or(|u| values[text(u)] != 1)
    {
        return Err(invalid(
            "creation.changeCoins",
            "Change must use declared denominations ending with the base coin.",
        ));
    }
    if std::iter::once(0)
        .chain(fields(&create["armor"]).map(|(_, v)| n(v)))
        .any(|value| create["fumbleDice"].get(value.to_string()).is_none())
    {
        return Err(invalid(
            "creation.fumbleDice",
            "Each starting armor bonus needs a fumble die.",
        ));
    }
    let levels = list(&d["xp"]).len();
    for (name, class) in fields(classes) {
        let path = format!("classes.{name}");
        let promotion = &class["promotion"];
        if ancestries.get(text(&promotion["ancestry"])).is_none()
            || fields(alignments).any(|(k, _)| class["titles"].get(k).is_none())
        {
            return Err(invalid(
                path,
                "A class needs a declared ancestry and titles for each alignment.",
            ));
        }
        let rows = list(&class["rows"]);
        if rows.len() != levels {
            return Err(invalid(
                format!("{path}.rows"),
                "Each XP threshold requires one class row.",
            ));
        }
        let first = &class["rows"][0];
        let spells = first.get("divineSpells").is_some() || first.get("spellCapacity").is_some();
        if spells != promotion.get("castingAbility").is_some() {
            return Err(invalid(
                format!("{path}.promotion"),
                "Class spell progression needs a casting ability.",
            ));
        }
        let count = fields(first).count();
        for (i, row) in rows.iter().enumerate() {
            if fields(row).count() != count
                || fields(row).any(|(k, _)| first.get(k).is_none())
                || row.get("spellCapacity").is_some() != row.get("maxSpellLevel").is_some()
                || text(&row["attack"]).contains('d') != text(&first["attack"]).contains('d')
            {
                return Err(invalid(
                    format!("{path}.rows.{i}"),
                    "Inconsistent class progression.",
                ));
            }
        }
        if promotion["languageRolls"].is_string() && d["languages"].get(name).is_none() {
            return Err(invalid(
                format!("{path}.promotion"),
                "Missing language table.",
            ));
        }
    }
    for (alignment, skills) in fields(&d["skills"]) {
        for (name, values) in fields(skills) {
            let seq = list(values);
            if seq.len() != levels || seq.windows(2).any(|p| p[0].is_string() != p[1].is_string()) {
                return Err(invalid(
                    format!("skills.{alignment}.{name}"),
                    "Each level needs a skill value, consistently dice or numeric bonuses.",
                ));
            }
        }
    }
    Ok(())
}

// Use the same retirement map as database migration.
fn retired() -> &'static serde_json::Value {
    static THEMES: std::sync::LazyLock<Value> = std::sync::LazyLock::new(|| {
        serde_json::from_slice(include_bytes!(concat!(env!("OUT_DIR"), "/RETIRED_THEMES"))).unwrap()
    });
    &THEMES
}

fn covers(rules: &[Value]) -> bool {
    let mut ranges = rules
        .iter()
        .filter(|r| r["source"] == "total" && r.get("equalsField").is_none())
        .map(|r| {
            let value = r["equals"].as_i64();
            (
                value.or(r["min"].as_i64()).unwrap_or(i64::MIN),
                value.or(r["max"].as_i64()).unwrap_or(i64::MAX),
            )
        })
        .collect::<Vec<_>>();
    ranges.sort_unstable();
    let mut next = i64::MIN;
    for (start, end) in ranges {
        if start > next {
            return false;
        }
        if end == i64::MAX {
            return true;
        }
        next = next.max(end + 1);
    }
    false
}
