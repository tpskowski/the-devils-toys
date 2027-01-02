//! Submitted choices contain names and expected state. Prices, available
//! bonuses, costs and limits come exclusively from the resolved definition.
use super::*;
use devils_rules::{
    composition::{concurrent, sheets},
    dcc::{inventory, treasure},
    dice as dice_rules,
};
use std::collections::HashSet;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn render(v: &Value) -> String {
    if let Some(s) = v.as_str() {
        s.to_owned()
    } else if v.is_null() {
        String::new()
    } else {
        v.to_string()
    }
}
fn numeric(v: &Value) -> Option<i64> {
    let n = v.as_f64().or_else(|| v.as_str()?.trim().parse().ok())?;
    (n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.).then_some(n as i64)
}
fn roll(count: usize, sides: &Value) -> Result<Value> {
    dice_rules::parse(&format!("{count}d{sides}"))?.roll(|n| Ok(random::random(n as u64)? as i64))
}
fn label(def: &Value, key: &str) -> String {
    sheets::fields(def)
        .find(|v| v["key"] == key)
        .and_then(|v| v["label"].as_str())
        .unwrap_or(key)
        .to_owned()
}
fn input(g: &Game, action: &str, error: &str) -> Result<Value> {
    input::parse(&format!("sheet.{action}"), g.body()).map_err(|_| bad(error))
}
pub(super) fn handle(g: &mut Game, world: &World, role: &str, action: &str) -> Result<Output> {
    let id = g.id("characterId");
    let purchase = matches!(action, "shop" | "finish-build" | "possessions");
    if !visible(g, g.room(), id, role, true)? {
        return Err(missing(if purchase {
            "Character builder unavailable."
        } else {
            "Character not found."
        }));
    }
    let row = row(g, id)?;
    let link = links::read(g.db, id)?.unwrap_or_default();
    let sheet = world.sheet(g, &row, &link)?;
    let mut changes = json!({"expectedSheetJson":row["sheet_json"]});
    let patch = if purchase {
        buy(g, world, action, &sheet, &mut changes)?
    } else {
        let error = match action {
            "spend" => "Choose a resource cost on the sheet.",
            "recovery" => "Choose a recovery option.",
            "entry-marks" => "Choose entries from this sheet.",
            _ => "Choose the marked skills to advance.",
        };
        let v = input(g, action, error)?;
        if let Some(key) = v.get("requestId") {
            let payload = if action == "spend" {
                json!([g.room(), g.user.id, v["field"], v["option"], v["expected"]])
            } else {
                json!([
                    "recovery",
                    g.room(),
                    g.user.id,
                    v["section"],
                    v["option"],
                    v["condition"],
                    v["bonuses"],
                    v["lastReport"]
                ])
            }
            .to_string();
            let prior=g.db.query_row("SELECT request_json FROM character_resource_spends WHERE character_id=? AND request_id=?",params![id,key.as_str()],|r|r.get::<_,String>(0)).optional()?;
            if let Some(previous) = prior {
                if previous != payload {
                    return Err(reject(
                        409,
                        if action == "spend" {
                            "This request was used for a different expenditure."
                        } else {
                            "The request was already used."
                        },
                    ));
                }
                return Ok(Output::ok(
                    json!({"character":read::describe(g,world,&row)?}),
                ));
            }
            changes["spendReceipt"] = json!({"requestId":key,"requestJson":payload})
        }
        let resolved = world.rules(&row, &sheet, &link, None)?;
        let def = &resolved["sheetDefinition"];
        let section = list(&def["sections"])
            .iter()
            .find(|s| s["id"] == v["section"])
            .unwrap_or(&Value::Null);
        let key = text(&v["field"]);
        let field = sheets::fields(def)
            .find(|f| f["key"] == key)
            .unwrap_or(&Value::Null);
        match action {
            "spend" => {
                let choice = list(&field["spendOptions"])
                    .iter()
                    .find(|c| c["label"] == v["option"])
                    .ok_or_else(|| bad("Choose a listed cost."))?;
                let balance = v["expected"].as_i64().context("Invalid balance")?;
                let current = sheet.get(key).and_then(|n| {
                    if n.is_null() || n == "" || n == false {
                        Some(0)
                    } else {
                        numeric(n)
                    }
                });
                if current != Some(balance) {
                    return Err(reject(409, "Resource balance changed. Reopen the sheet."));
                }
                let cost = choice["cost"].as_i64().context("Invalid cost")?;
                if cost > balance {
                    return Err(bad("Insufficient points for this cost."));
                }
                json!({(key):balance-cost})
            }
            "recovery" => recover(&v, def, &sheet, &section["recovery"])?,
            "entry-marks" => mark(&v, &sheet, key, &field["entryMarking"])?,
            _ => advance(&v, def, &sheet, &section["advancement"])?,
        }
    };
    changes["sheetPatch"] = patch;
    Ok(Output::ok(save::update(
        g,
        world,
        role,
        id,
        changes,
        |_| Ok(()),
    )?))
}
fn buy(g: &Game, world: &World, action: &str, sheet: &Value, changes: &mut Value) -> Result<Value> {
    let d = &world.def["dccAdvancement"];
    let c = &d["creation"];
    if c.is_null() {
        return Err(missing("Character builder unavailable."));
    }
    let adding = action == "possessions";
    let shopping = action != "finish-build";
    let building = sheet["dccBuildLevel"].as_u64().is_some_and(|v| v <= 2);
    if sheet["dccPendingAlignment"].is_object()
        || if shopping {
            building
        } else {
            !building || sheet["dccBuildLevel"] != sheet["level"]
        }
    {
        return Err(reject(
            409,
            "Complete the alignment and class steps before outfitting this character.",
        ));
    }
    let message = "Invalid character name or purchase quantities.";
    let v = input(g, "shop", message)?;
    if !shopping {
        if !v["name"].is_string() {
            return Err(bad(message));
        }
        changes["name"] = v["name"].clone();
        changes["finishBuild"] = json!(true);
    }
    let purchases = v["purchases"].as_object().context("Missing purchases")?;
    if shopping && purchases.is_empty() {
        return Err(bad("Select at least one item."));
    }
    let (mut copper, other) = treasure::wallet(&render(&sheet["treasure"]), c);
    let stock = items::overlay(g, &world.def, &world.state)?;
    let items = &stock["equipment"];
    let mut patch = json!({});
    let mut inventory = d["inventory"]
        .is_object()
        .then(|| inventory::read(sheet, items, d));
    for (id, count) in purchases {
        let qty = count.as_i64().context("Invalid quantity")?;
        let (item, price) = list(items)
            .iter()
            .filter(|item| item["id"] == *id)
            .filter(|item| {
                if let Some(ids) = c["startingPurchaseIds"].as_array() {
                    ids.contains(&item["id"])
                } else {
                    matches!(
                        text(&item["category"]),
                        "Weapons"
                            | "Ammunition"
                            | "Armor"
                            | "Equipment"
                            | "Mounts and related gear"
                    )
                }
            })
            .find_map(|i| {
                treasure::copper(text(&i["cost"]), c)
                    .filter(|n| *n > 0)
                    .map(|price| (i, price))
            })
            .ok_or_else(|| bad("That item is unavailable."))?;
        if !adding {
            copper = copper
                .and_then(|n| n.checked_sub(price.checked_mul(qty)?))
                .filter(|n| *n >= 0);
            if copper.is_none() {
                return Err(bad(
                    "A purchase is unavailable or exceeds the character’s purse.",
                ));
            }
        }
        if let Some(rows) = &mut inventory {
            rows.as_array_mut()
                .context("Invalid inventory")?
                .push(inventory::catalog(
                    item,
                    d,
                    &uuid::Uuid::new_v4().to_string(),
                    qty,
                ));
        } else {
            let key = if item["weapon"] == true {
                "weapons"
            } else {
                "equipment"
            };
            let mut entry = text(&item["label"]).to_owned();
            if qty > 1 {
                entry.push_str(&format!(" × {qty}"))
            }
            let old = patch.get(key).unwrap_or(&sheet[key]);
            patch[key] = json!(
                [text(old), &entry]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n")
            );
        }
    }
    if let Some(rows) = inventory {
        patch["dccInventory"] = rows
    }
    if !adding
        && !purchases.is_empty()
        && let Some(total) = copper
    {
        patch["treasure"] = json!(
            [treasure::purse(total, c)?, other]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" + ")
        );
    }
    Ok(patch)
}

fn recover(v: &Value, def: &Value, sheet: &Value, rule: &Value) -> Result<Value> {
    let partial = &rule["partial"];
    let choice = list(&partial["options"])
        .iter()
        .find(|c| c["usedField"] == v["option"])
        .and_then(|option| devils_rules::composition::sheets::recovery_option(rule, option, sheet))
        .ok_or_else(|| bad("Unknown recovery option."))?;
    let field = text(&choice["usedField"]);
    let report_key = text(&partial["reportField"]);
    if sheet[field] == true || v["lastReport"] != render(&sheet[report_key]) {
        return Err(reject(409, "Recovery usage changed. Review the sheet."));
    }
    let bonuses = api::strings(&v["bonuses"]);
    let rolls = list(&choice["rolls"]);
    let allowed = rolls
        .iter()
        .flat_map(|r| api::strings(&r["bonusDice"]))
        .collect::<HashSet<_>>();
    if bonuses.iter().collect::<HashSet<_>>().len() != bonuses.len()
        || bonuses.iter().any(|s| !allowed.contains(s))
    {
        return Err(bad("Choose listed bonus dice."));
    }
    let active = api::strings(&rule["clear"])
        .into_iter()
        .filter(|s| choice["clearOne"] == true && sheet[s] == true)
        .collect::<Vec<_>>();
    let condition = v["condition"].as_str();
    if if active.is_empty() {
        condition.is_some()
    } else {
        condition.is_none_or(|s| s.is_empty() || !active.iter().any(|k| k == s))
    } {
        return Err(bad("Choose one current condition to clear."));
    }
    let mut patch = json!({(field):true});
    let mut report = vec![render(&choice["label"])];
    report.extend(bonuses.iter().cloned());
    for r in rolls {
        let pool = list(&rule["pools"])
            .iter()
            .find(|p| p["current"] == r["current"])
            .context("Unknown recovery pool")?;
        let key = text(&pool["current"]);
        let current = numeric(&sheet[key]);
        let maximum = numeric(&sheet[text(&pool["maximum"])]);
        let Some((cur, max)) = current
            .zip(maximum)
            .filter(|&(current, max)| current >= 0 && current <= max)
        else {
            return Err(bad("Check the current and maximum values before recovery."));
        };
        let count = 1 + api::strings(&r["bonusDice"])
            .iter()
            .filter(|s| bonuses.contains(s))
            .count();
        let dice = roll(count, &r["sides"])?;
        let total = std::cmp::min(max, cur + dice["total"].as_i64().context("Missing total")?);
        patch[key] = json!(total);
        let faces = list(&dice["rolls"])
            .iter()
            .map(render)
            .collect::<Vec<_>>()
            .join(" + ");
        report.push(format!(
            "{}: {faces} · {} → {total}",
            label(def, key),
            render(&sheet[key])
        ));
    }
    if let Some(key) = condition {
        patch[key] = json!(false);
        report.push(label(def, key))
    }
    patch[report_key] = json!(report.join("\n"));
    Ok(patch)
}
fn mark(v: &Value, sheet: &Value, key: &str, rule: &Value) -> Result<Value> {
    if rule.is_null() {
        return Err(bad("This field has no marking action."));
    }
    let mut entries = sheet[key].clone();
    if !entries.is_array() || !concurrent::same(&entries, &v["expected"]) {
        return Err(reject(409, "The entries changed. Reopen the sheet."));
    }
    let count = numeric(&sheet[text(&rule["field"])]).unwrap_or(i64::MIN);
    let limit = list(&rule["ladder"])
        .iter()
        .filter(|r| count >= r["atLeast"].as_i64().unwrap_or(0))
        .filter_map(|v| v["value"].as_u64())
        .max()
        .unwrap_or(0);
    let marked = list(&v["marked"]);
    let selected = marked
        .iter()
        .filter_map(Value::as_u64)
        .collect::<HashSet<_>>();
    let choices = api::strings(&rule["categories"]);
    let label = text(&rule["label"]);
    let category = |s: &str| {
        let line = s.lines().next().unwrap_or_default();
        choices
            .iter()
            .find(|key| line == **key || line == format!("{key} · {label}"))
    };
    if marked.len() != selected.len()
        || selected.len() as u64 > limit
        || selected.iter().any(|&i| {
            let e = &entries[i as usize];
            text(&e["title"]).trim().is_empty() || category(text(&e["text"])).is_none()
        })
    {
        return Err(bad("Choose eligible entries within the current limit."));
    }
    for (i, item) in entries.as_array_mut().into_iter().flatten().enumerate() {
        let s = text(&item["text"]);
        let Some(group) = category(s) else { continue };
        let rest = &s[s.find(['\n', '\r']).unwrap_or(s.len())..];
        item["text"] = json!(if selected.contains(&(i as u64)) {
            format!("{group} · {label}{rest}")
        } else {
            format!("{group}{rest}")
        });
    }
    Ok(json!({(key):entries}))
}
fn advance(v: &Value, def: &Value, sheet: &Value, rule: &Value) -> Result<Value> {
    if rule.is_null() {
        return Err(bad("This sheet has no advancement action here."));
    }
    let suffix = text(&rule["markSuffix"]);
    let marked = api::strings(&rule["ratings"])
        .into_iter()
        .filter(|key| sheet[format!("{key}{suffix}")] == true)
        .collect::<Vec<_>>();
    let report_key = text(&rule["reportField"]);
    if marked.is_empty()
        || v["ratings"].as_object().map_or(0, |m| m.len()) != marked.len()
        || marked
            .iter()
            .any(|key| v["ratings"][key].as_i64() != Some(numeric(&sheet[key]).unwrap_or(0)))
        || v["lastReport"] != render(&sheet[report_key])
    {
        return Err(reject(
            409,
            "Marks or ratings changed. Reopen the sheet before advancing.",
        ));
    }
    let mut patch = json!({});
    let mut report = vec![];
    let mut rewards = 0;
    let max = rule["maximum"].as_i64().context("Missing maximum")?;
    for key in marked {
        let before = numeric(&sheet[&key])
            .filter(|v| (1..=max).contains(v))
            .ok_or_else(|| {
                bad("Each marked skill needs a learned rating within its allowed range.")
            })?;
        let face = roll(1, &rule["sides"])?["total"]
            .as_i64()
            .context("Missing total")?;
        let result = dice_rules::evaluate("dice.advance", &json!([face, before, max]))?;
        let earned = if result["earned"] == true {
            rewards += 1;
            " (reward earned)"
        } else {
            ""
        };
        patch[&key] = result["after"].clone();
        patch[format!("{key}{suffix}")] = json!(false);
        report.push(format!(
            "{}: {face} · {before} → {}{earned}",
            label(def, &key),
            result["after"]
        ));
    }
    patch[report_key] = json!(report.join("\n"));
    if rewards > 0 {
        let key = text(&rule["rewardField"]);
        patch[key] = json!(numeric(&sheet[key]).unwrap_or(0) + rewards)
    }
    Ok(patch)
}
