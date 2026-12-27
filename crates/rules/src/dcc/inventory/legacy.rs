use super::*;
static COUNT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r" × ([0-9]+)$").unwrap());
static NATURAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^([^•]+?)\s*•\s*deed die\s*([+-][0-9]+)\s*attack\s*•\s*([0-9]*d[0-9]+)\s*\+\s*deed die damage$").unwrap()
});
static DAMAGE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\(|\(as [^()]+,\s*)([0-9]*d[0-9]+(?:[+-][0-9]+)?|[0-9]+)(?:/([0-9]*d[0-9]+(?:[+-][0-9]+)?))?\)$").unwrap()
});
pub fn occupation_label(name: &str, table: &Value) -> String {
    static ALIAS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^.+ \(as ([^()]+)\)$").unwrap());
    let base = training(name);
    let alias = ALIAS
        .captures(&base)
        .and_then(|c| c.get(1))
        .map(|v| v.as_str());
    let damage = text(&table[alias.unwrap_or(&base).to_lowercase()]);
    if damage.is_empty()
        || base != name
            && !name.ends_with(&format!(
                "{})",
                damage.split('/').next().unwrap_or_default()
            ))
    {
        return name.to_owned();
    }
    if alias.is_some() {
        format!("{}, {damage})", &base[..base.len() - 1])
    } else {
        format!("{base} ({damage})")
    }
}
fn migrate_weapon(sheet: &mut Value, rules: &Value) {
    let Some(value) = sheet["trainedWeapon"].as_str() else {
        return;
    };
    let damage = &rules["play"]["occupationDamage"];
    let name = training(value);
    let label = occupation_label(&name, damage);
    sheet["trainedWeapon"] = json!(name);
    if name == label {
        return;
    }
    if let Some(lines) = sheet["weapons"].as_str() {
        let normalized = label.to_lowercase();
        sheet["weapons"] = json!(
            lines
                .split('\n')
                .map(|s| {
                    let line = s.trim_end_matches('\r');
                    let original = COUNT.replace(line, "");
                    if occupation_label(&original, damage).to_lowercase() == normalized {
                        format!("{}{}", label, &s[original.len()..])
                    } else {
                        s.to_owned()
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        )
    }
}
fn base(kind: &str, id: &str, name: &str, qty: i64) -> Value {
    let mut row = json!({"id":id,"name":name,"quantity":qty,"notes":"","kind":kind});
    if kind == "weapon" {
        row["damage"] = json!("1d6");
        row["attack"] = json!(0);
        row["extraDamage"] = json!(0);
        row["training"] = json!("auto");
        row["mode"] = json!("melee");
        row["twoHanded"] = json!(false);
        row["backstab"] = json!("");
        row["closeStrength"] = json!(false);
    }
    row
}
pub fn catalog(item: &Value, rules: &Value, id: &str, qty: i64) -> Value {
    let name = text(&item["name"]);
    let key = text(&item["id"]);
    let mut row =
        json!({"id":id,"source":key,"name":name,"quantity":qty,"notes":text(&item["detail"])});
    let armor = &rules["inventory"]["armor"][key];
    if let Some(fields) = armor.as_object() {
        for (k, v) in fields {
            row[k] = v.clone()
        }
        row["kind"] = json!("armor");
        row["equipped"] = json!(false);
    } else {
        let mut split = text(&item["damage"]).split('/');
        let damage = split.next().unwrap_or_default();
        if item["weapon"] == true && valid_damage(damage) {
            let name = name.to_lowercase();
            let combat = &rules["combat"];
            let includes = |key: &str| list(&combat[key]).iter().any(|s| s == &name);
            row["kind"] = json!("weapon");
            row["damage"] = json!(damage);
            row["attack"] = json!(0);
            row["extraDamage"] = json!(0);
            row["training"] = json!("auto");
            row["mode"] = json!(if includes("missileWeapons") {
                "missile"
            } else {
                "melee"
            });
            row["twoHanded"] = json!(includes("twoHandedWeapons"));
            row["closeStrength"] = json!(includes("closeStrengthWeapons"));
            row["backstab"] = json!(
                split
                    .next()
                    .filter(|p| !p.is_empty())
                    .unwrap_or_else(|| text(&combat["backstabWeapons"][&name]))
            );
        } else {
            row["kind"] = json!("item");
            if truthy(&item["label"]) {
                row["name"] = item["label"].clone()
            }
        }
    }
    row
}
fn weapon(
    sheet: &Value,
    stock: &Value,
    rules: &Value,
    part: &str,
    id: &str,
    qty: i64,
) -> Option<Value> {
    let natural = NATURAL.captures(part);
    let damage = DAMAGE.captures(part);
    if natural.is_none() && damage.is_none() {
        return None;
    }
    let name = natural
        .as_ref()
        .map(|m| m[1].trim().to_owned())
        .unwrap_or_else(|| training(part));
    let kind = weapon_type(&name);
    let alias = list(stock).iter().find(|v| {
        natural.is_none() && v["weapon"] == true && text(&v["name"]).to_lowercase() == kind
    });
    let mut row = alias.map_or_else(
        || base("weapon", id, &name, qty),
        |v| catalog(v, rules, id, qty),
    );
    if row["kind"] != "weapon" {
        return None;
    }
    row["name"] = json!(name.trim());
    row["notes"] = json!("");
    row["twoHanded"] = json!(
        row["twoHanded"] == true
            || list(&rules["combat"]["twoHandedWeapons"])
                .iter()
                .any(|s| s == &kind)
    );
    if let Some(m) = natural {
        row["attack"] = json!(
            m[2].parse::<i64>()
                .ok()?
                .checked_sub(integer(&sheet["meleeAttack"]).unwrap_or(0))?
        );
        row["damage"] = json!(&m[3]);
        row["training"] = json!("trained");
    } else if let Some(m) = damage {
        row["damage"] = json!(&m[1]);
        if let Some(v) = m.get(2) {
            row["backstab"] = json!(v.as_str())
        }
    }
    Some(row)
}
pub fn read(sheet: &Value, stock: &Value, rules: &Value) -> Value {
    if valid(&sheet["dccInventory"]) {
        return sheet["dccInventory"].clone();
    }
    let mut rows = Vec::<Value>::new();
    let mut labels = std::collections::HashMap::new();
    for item in list(stock) {
        let name = text(&item["name"]).to_lowercase();
        labels.entry(name.clone()).or_insert(item);
        if let Some(label) = item["label"].as_str() {
            labels.entry(label.to_lowercase()).or_insert(item);
        }
        if item["category"] == "Armor" {
            let ac = &rules["inventory"]["armor"][text(&item["id"])]["ac"];
            labels.entry(format!("{name} armor")).or_insert(item);
            labels.entry(format!("{name} (+{ac} ac)")).or_insert(item);
        }
    }
    let find = |s: &str| labels.get(&s.to_lowercase()).copied();
    for field in ["weapons", "armor", "equipment"] {
        let raw = &sheet[field];
        if raw.is_null() {
            continue;
        }
        let rendered;
        let value = if let Some(s) = raw.as_str() {
            s
        } else {
            rendered = raw.to_string();
            &rendered
        };
        for original in value
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "—")
        {
            let quantity = COUNT
                .captures(original)
                .map_or(1, |m| m[1].parse::<i64>().unwrap_or(-1));
            let entry = COUNT.replace(original, "");
            let mut parts = entry.split(',').map(str::trim_start).collect::<Vec<_>>();
            if quantity != 1 || find(&entry).is_some() || !parts.iter().all(|s| find(s).is_some()) {
                parts = vec![&entry];
            }
            for part in parts {
                let id = format!("legacy-{}", rows.len());
                let note = || {
                    let mut row = base("legacy", &id, field, 1);
                    row["notes"] = json!(original);
                    row
                };
                let mut row = if let Some(item) = find(part) {
                    catalog(item, rules, &id, quantity)
                } else if field == "weapons" {
                    weapon(sheet, stock, rules, part, &id, quantity).unwrap_or_else(note)
                } else if field == "equipment" && !part.contains(',') {
                    base("item", &id, part, quantity)
                } else {
                    note()
                };
                if row["kind"] == "armor" && field == "armor" {
                    row["equipped"] = json!(!rows.iter().any(|old| old["kind"] == "armor"
                        && old["shield"] == row["shield"]
                        && old["equipped"] == true));
                }
                if !valid(&json!([row])) {
                    row = note()
                }
                rows.push(row);
            }
        }
    }
    Value::Array(rows)
}
pub fn upgrade(sheet: &mut Value, rules: &Value, stock: &Value) -> Result<()> {
    static COINS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^[0-9]+\s*(?:cp|sp|ep|gp|pp)(?:\s*[+,]\s*[0-9]+\s*(?:cp|sp|ep|gp|pp))*$")
            .unwrap()
    });
    if let Some(good) = sheet["tradeGood"].as_str()
        && !truthy(&sheet["dccTradeGoodIssued"])
    {
        let good = good.trim();
        let present = ["equipment", "armor", "weapons"]
            .into_iter()
            .flat_map(|k| text(&sheet[k]).lines())
            .any(|s| COUNT.replace(s.trim(), "").to_lowercase() == good.to_lowercase());
        if !good.is_empty() && !COINS.is_match(good) && !present {
            sheet["equipment"] = json!(
                [text(&sheet["equipment"]), good]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n")
            );
        }
        sheet["dccTradeGoodIssued"] = json!(true);
    }
    migrate_weapon(sheet, rules);
    if !rules["inventory"].is_object() {
        return Ok(());
    }
    if let Some(items) = sheet.get("dccInventory") {
        let invalid = !valid(items);
        if invalid {
            let raw = items.to_string();
            let mut rows = read(sheet, stock, rules);
            rows.as_array_mut().context("Invalid inventory")?.push(json!({"kind":"legacy","name":"equipment","notes":raw,"id":"imported-inventory","quantity":1}));
            sheet["dccInventory"] = rows;
        } else {
            sheet["dccInventory"] = normalize(items)
        }
        if invalid || sheet.get("dccArmorPenalty").is_none() {
            initialize(sheet, rules)?
        }
    } else if truthy(&sheet["armor"]) {
        let rows = read(&json!({"armor":sheet["armor"]}), stock, rules);
        if list(&rows)
            .iter()
            .any(|v| v["kind"] == "armor" && v["equipped"] == true)
        {
            overlay(sheet, armor_patch(sheet, &rows, &rows, rules)?)?;
        }
    }
    Ok(())
}
