use super::*;
fn total(roll: Option<&Roll>, choice: &Value) -> i64 {
    roll.map(|r| n(&r.value["total"]))
        .unwrap_or_else(|| rules::integer(&choice["expression"]).unwrap_or(0))
        + n(&choice["modifier"])
}
fn damage_detail(base: &str, modifier: i64, attack: &Value, combat: &Value) -> String {
    let Some(deed) = attack.get("deed") else {
        return format!("{base} · modifier {modifier:+}");
    };
    let bonus = n(&deed["total"]);
    let title = deed["label"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| {
            combat["maneuver"]["label"]
                .as_str()
                .unwrap_or("bonus")
                .to_lowercase()
        });
    format!("{base} {:+} {bonus:+} ({title})", modifier - bonus)
}
fn roll(g: &Game, roller: &mut Roller, choice: &Value) -> Result<Option<Roll>> {
    let expr = text(&choice["expression"]);
    if expr.bytes().all(|v| v.is_ascii_digit()) {
        Ok(None)
    } else {
        roller.standard(g, expr).map(Some)
    }
}
fn detail(roll: &Roll) -> &str {
    text(&roll.value["detail"])
}
pub(super) fn resolve(g: &mut Game) -> Result<Output> {
    let (source, w) = (g.id("messageId"), Writer::new(g));
    let row=api::rows(g.db,"SELECT m.dcc_attack_json,m.detail,m.body,r.system FROM messages m JOIN rooms r ON r.id=m.room_id WHERE m.id=? AND m.room_id=? AND m.account_id=?",[source,w.room,w.account])?.pop().unwrap_or_default();
    let raw = text(&row["dcc_attack_json"]);
    if raw.is_empty() || g.role(w.room)?.is_none() {
        return Err(missing("Attack unavailable."));
    }
    let mut attack: Value = serde_json::from_str(raw)?;
    let action = text(&g.r.data["params"]["action"]);
    let label = text(&attack["label"]).to_string();
    let mut result =
        json!({"label":label,"actions":{},"followUp":{"attackId":source,"action":action}});
    let mut description = String::new();
    let mut events = vec![];
    let mut body = format!("{label} · ");
    if action == "miss" {
        if !combat::can_miss(&attack, text(&row["detail"]), text(&row["body"])) {
            return Err(reject(409, "This attack cannot be marked as a miss."));
        }
        attack["outcome"] = json!("Miss");
        attack["actions"] = json!({});
        body.push_str("Miss")
    } else {
        let damage = matches!(action, "damage" | "backstab");
        let choice = &attack["actions"][action];
        let expr = text(&choice["expression"]);
        if !matches!(action, "critical" | "fumble" | "damage" | "backstab")
            || !(if damage {
                rules::inventory::valid_damage(expr)
            } else {
                combat::valid_die(expr)
            })
        {
            return Err(bad(
                "This roll is unavailable. Check the dice on the character sheet.",
            ));
        }
        let def = g.definition(text(&row["system"]))?;
        let config = &def["dccAdvancement"]["combat"];
        let mut roller = Roller::new(g, &json!([source, action, attack]))?;
        let first = roll(g, &mut roller, choice)?;
        let mut value = total(first.as_ref(), choice);
        if damage {
            value = value.max(1)
        }
        let name = if action == "backstab" {
            "backstab damage"
        } else {
            action
        };
        body.push_str(&format!("{name} → {value}"));
        let modifier = n(&choice["modifier"]);
        let base = first
            .as_ref()
            .map(|r| detail(r).to_owned())
            .unwrap_or_else(|| format!("{expr} fixed damage"));
        description = if damage {
            damage_detail(&base, modifier, &attack, config)
        } else {
            format!("{base} · modifier {modifier:+}")
        };
        let table = text(&choice["table"]);
        let mut miss = false;
        if !table.is_empty() {
            let entry=combat::table_entry(config,table,value).ok_or_else(||reject(409,"Install a system package with the matching combat result table before resolving this roll."))?;
            description.push_str(if action == "fumble" {
                " · "
            } else {
                " · Crit Table "
            });
            description.push_str(table);
            if let Some(s) = entry["text"].as_str().filter(|s| !s.is_empty()) {
                description.push_str(" · ");
                description.push_str(s)
            }
            miss = entry["miss"] == true;
        }
        let pending = attack["actions"]
            .get("damage")
            .filter(|_| action == "critical");
        let mut second = None;
        if let Some(p) = pending {
            let mut damage = 0;
            if !miss {
                second = roll(g, &mut roller, p)?;
                damage = total(second.as_ref(), p).max(1);
                let base = format!(
                    "{} {}",
                    text(&p["expression"]),
                    second.as_ref().map(detail).unwrap_or("fixed damage")
                );
                description.push_str("\nWeapon damage: ");
                description.push_str(&damage_detail(&base, n(&p["modifier"]), &attack, config));
            }
            body.push_str(&format!(" · weapon damage → {damage}"))
        }
        events = animations(g, &roller, first.iter().chain(second.iter()))?;
        let consumes = damage || pending.is_some();
        if miss {
            attack["outcome"] = json!("Miss");
            result["followUp"]["criticalMiss"] = json!(true)
        }
        let actions = attack["actions"]
            .as_object_mut()
            .context("Expected attack actions.")?;
        actions.remove(action);
        if consumes {
            actions.remove("damage");
            actions.remove("backstab");
            result["damageFor"] = json!(source)
        }
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if tx.execute("UPDATE messages SET dcc_attack_json=? WHERE id=? AND room_id=? AND account_id=? AND dcc_attack_json=?",params![attack.to_string(),source,w.room,w.account,raw])?==0{
        return Err(reject(409,if action=="miss"{"This attack has already been resolved."}else{"This result has already been rolled."}))
    }
    let id = w.save(&tx, &body, &description, Some(&result), None)?;
    tx.commit()?;
    reply(g, &[id], events, false)
}
