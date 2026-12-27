use super::*;
fn matching(rows: &[Value], req: &Value) -> Option<Value> {
    let mut items = rows.iter().filter(|i| {
        i["kind"] == "weapon"
            && (!req["itemId"].is_string() || i["id"] == req["itemId"])
            && inventory::label(i) == req["weapon"]
    });
    let first = items.next()?;
    items.next().is_none().then(|| first.clone())
}
fn granted<'a>(
    rows: &[Value],
    sheet: &Value,
    combat: &'a Value,
    req: &Value,
) -> Option<(Value, &'a Value)> {
    let rule = combat["equipmentAttacks"].get(text(&sheet["class"]))?;
    let source = rows.iter().find(|i| {
        i["kind"] == "armor"
            && i["equipped"] == true
            && i["shield"] == (rule["requires"] == "shield")
    })?;
    let item = json!({"kind":"weapon","id":source["id"],"quantity":1,"name":rule["name"],"notes":"","damage":rule["damage"],"training":"trained","mode":"melee","twoHanded":false,"closeStrength":false,"backstab":"","attack":0,"extraDamage":0});
    (item["id"] == req["itemId"] && inventory::label(&item) == req["weapon"])
        .then_some((item, rule))
}
fn legacy_pair(lines: &[&str], first: &str, other: &str, combat: &Value) -> bool {
    static COUNT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)[×x]\s*([0-9]+)$").unwrap());
    static PREFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9]+\s+").unwrap());
    for line in [first, other] {
        let name = PREFIX
            .replace(line, "")
            .split([',', '(', '×'])
            .next()
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        if name.is_empty()
            || name == "—"
            || includes(&combat["ammunition"], &name)
            || includes(&combat["twoHandedWeapons"], &weapon_type(line))
        {
            return false;
        }
    }
    first != other
        || lines.iter().filter(|v| **v == first).count() > 1
        || COUNT
            .captures(first)
            .and_then(|c| c[1].parse::<u64>().ok())
            .is_some_and(|n| n >= 2)
}
pub(super) fn resolve<'a>(
    sheet: &Value,
    rules: &'a Value,
    stock: &Value,
    req: &Value,
    pair: Option<&Value>,
) -> Result<([Value; 2], Option<&'a Value>)> {
    let combat = &rules["combat"];
    let off = &req["offhand"];
    let typed = rules["inventory"].is_object();
    let structured = typed
        && (sheet.get("dccInventory").is_some()
            || req["itemId"].is_string()
            || off["itemId"].is_string());
    let gear = if typed {
        inventory::read(sheet, stock, rules)
    } else {
        Value::Null
    };
    let rows = list(&gear);
    let (first, other) = (text(&req["weapon"]), text(&off["weapon"]));
    let mut extra = None;
    let mut items = [Value::Null, Value::Null];
    let valid = if structured {
        items[0] = if let Some((item, rule)) = granted(rows, sheet, combat, req) {
            ensure!(
                req["backstab"] != true && req["mode"] == "melee" && !off.is_object(),
                "Choose a separate melee attack."
            );
            extra = Some(rule);
            item
        } else {
            matching(rows, req).context(MISSING_WEAPON)?
        };
        if off.is_object() {
            items[1] = matching(rows, off).context(MISSING_WEAPON)?
        }
        items[0]["twoHanded"] != true
            && items[1]["twoHanded"] != true
            && (items[0]["id"] != items[1]["id"] || number(&items[1]["quantity"]) > 1)
    } else {
        let lines = text(&sheet["weapons"])
            .split('\n')
            .map(str::trim)
            .collect::<Vec<_>>();
        ensure!(
            req["itemId"].is_null()
                && off["itemId"].is_null()
                && lines.contains(&first)
                && (!off.is_object() || lines.contains(&other)),
            "{MISSING_WEAPON}"
        );
        !off.is_object() || legacy_pair(&lines, first, other, combat)
    };
    if off.is_object() {
        ensure!(valid, "Choose two available one-handed weapons.");
        if pair.is_some_and(|p| p.get("critical").is_some()) {
            let light = items[1]["lightweight"].as_bool().unwrap_or_else(|| {
                includes(
                    &combat["twoWeaponFighting"]["lightweightWeapons"],
                    &weapon_type(items[1]["name"].as_str().unwrap_or(other)),
                )
            });
            ensure!(light, "Choose a lightweight off-hand weapon.");
        }
    }
    if typed
        && rows
            .iter()
            .any(|v| v["kind"] == "armor" && v["shield"] == true && v["equipped"] == true)
    {
        ensure!(
            !off.is_object(),
            "Unequip your shield before fighting with two weapons."
        );
        ensure!(
            !items[0]["twoHanded"]
                .as_bool()
                .unwrap_or_else(|| includes(&combat["twoHandedWeapons"], &weapon_type(first))),
            "Unequip your shield before attacking with a two-handed weapon."
        );
    }
    Ok((items, extra))
}
