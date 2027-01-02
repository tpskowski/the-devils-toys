use super::*;

fn store(
    g: &Game,
    tx: &Connection,
    s: &Spell,
    body: &str,
    detail: &str,
    reminder: bool,
) -> Result<i64> {
    let draft = s.draft();
    let rows = if let Some(k) = &draft {
        api::rows(
            tx,
            "SELECT mercurial_effect_index AS i,mercurial_option AS choice,mercurial_target AS target,detail,json_extract(mercurial_result_json,'$.spellLost') AS loss FROM messages WHERE room_id=? AND account_id=? AND mercurial_draft=? AND mercurial_message_id IS NULL",
            params![g.room(), g.user.id, k],
        )?
    } else {
        vec![]
    };
    let mut steps = vec![];
    for row in &rows {
        let i = n(&row["i"]);
        steps.push(spells::step(i, n(&row["choice"]), text(&row["target"])));
        if s.stats["effects"][i as usize] == s.magic["loss"]
            && (row["loss"] == 0
                || row["loss"].is_null() && text(&row["detail"]).ends_with("\nNo spell lost."))
        {
            steps.push(spells::step(i, 1, ""))
        }
    }
    let source = if reminder {
        let mut v = json!({"characterId":s.pc.id,"spell":s.name(),"effects":s.stats["effects"]});
        if !steps.is_empty() {
            v["rolledSteps"] = json!(steps)
        }
        Some(v.to_string())
    } else {
        None
    };
    tx.execute("INSERT INTO messages(room_id,account_id,kind,body,detail,dcc_cast_json,mercurial_option,mercurial_target) VALUES(?,?,'roll',?,?,?,0,'')",params![g.room(),g.user.id,body,detail,source])?;
    let id = tx.last_insert_rowid();
    if !rows.is_empty() {
        tx.execute("UPDATE messages SET mercurial_message_id=? WHERE room_id=? AND account_id=? AND mercurial_draft=? AND mercurial_message_id IS NULL AND mercurial_result_json IS NOT NULL",params![id,g.room(),g.user.id,draft])?;
    }
    Ok(id)
}
struct Burn {
    paid: Vec<String>,
    points: i64,
    cost: i64,
    bonus: i64,
    critical: bool,
}
fn burn(s: &Spell, info: &Value, patch: &mut Value) -> Result<Burn> {
    let mut points = 0;
    let mut paid = vec![];
    for k in ["strength", "agility", "stamina"] {
        let amount = n(&s.b["burn"][k]);
        if amount == 0 {
            continue;
        }
        let remaining = rules::integer(&s.pc.sheet[k])
            .map(|v| v - amount)
            .filter(|v| s.arcane && *v >= 0)
            .ok_or_else(|| bad("Spellburn must come from available physical ability points."))?;
        points += amount;
        paid.push(format!("{amount} {k}"));
        patch[k] = json!(remaining);
        patch[format!("{k}Modifier")] = rules::ability(&patch[k], s.pc.rules())
            .map_or_else(|| s.pc.rules()["modifiers"][0].clone(), Value::from)
    }
    let cost = if s.arcane && s.known["lostForDay"] == true {
        n(&info["rank"])
    } else {
        0
    };
    if points < cost {
        return Err(reject(
            409,
            "Spend the lost spell’s level in spellburn to cast it once.",
        ));
    }
    let bonus = points - cost;
    let minimum = n(&info["minimum"]);
    if s.arcane && bonus < minimum {
        return Err(bad(format!(
            "This spell requires at least {minimum} spellburn."
        )));
    }
    Ok(Burn {
        paid,
        points,
        cost,
        bonus,
        critical: bonus >= s.magic["burnCritical"].as_i64().unwrap_or(20),
    })
}
fn karma(s: &Spell) -> Result<(Value, i64)> {
    let mut state = s.known["mercurialState"]
        .as_object()
        .cloned()
        .map(Value::Object)
        .unwrap_or_else(|| json!({}));
    let mut bonus = 0;
    for (i, score) in list(&s.stats["effects"]).iter().enumerate() {
        if score != &s.magic["karma"] || score.is_null() {
            continue;
        }
        let k = format!("{i}-{score}");
        let due = n(&state[&k]["karmaDue"]);
        let value = n(&s.b["karmic"][i.to_string()]);
        if due != 0 && value.signum() != due {
            return Err(bad(
                "Roll the required opposite karmic modifier before casting.",
            ));
        }
        if value != 0 {
            bonus += value;
            if !state[&k].is_object() {
                state[&k] = json!({})
            }
            state[k]["karmaDue"] = json!(if due != 0 { 0 } else { -value.signum() })
        }
    }
    Ok((state, bonus))
}
fn fumble(s: &Spell, info: &Value, effect: &str, sides: i64, roll: &Roll, parts: &mut Vec<String>) {
    let mut face = n(&roll.value["total"]);
    if sides == 2 {
        face = (face + 1) / 2
    }
    let luck = n(&s.stats["luck"]);
    let borrowed = info["borrowed"] == true;
    let score = face + luck;
    let result = if borrowed {
        s.magic["borrowedFumble"][(face - 1) as usize]
            .as_str()
            .map(str::to_owned)
    } else {
        spells::fumble(effect, score)
    };
    let Some(consequence) = result.filter(|v| !v.is_empty()) else {
        return;
    };
    let extra = if borrowed {
        String::new()
    } else {
        format!(" + Luck ({luck}) = {score}")
    };
    parts.push(format!("Fumble: d{sides} ({face}){extra} · {consequence}."));
    if !borrowed {
        for heading in api::strings(&s.magic["fumbleHeadings"]) {
            if consequence.to_lowercase().contains(&heading.to_lowercase())
                && let Ok(re) = Regex::new(&format!(
                    r"(?im)^\*\*{}\*\*\s+([^\n]+)",
                    regex::escape(&heading)
                ))
                && let Some(c) = re.captures(text(&info["entry"]["effects"]))
            {
                parts.push(format!("{heading}: {}", &c[1]))
            }
        }
    }
}
pub(super) fn apply(g: &mut Game, s: &Spell) -> Result<Output> {
    static FAILURE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(?:Failure\b|The affinity fails)").unwrap());
    static PARAGRAPH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n\s*\n").unwrap());
    static TIME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^[0-9]+ (?:rounds?|turns?|hours?|days?)\s+").unwrap());
    static LOST: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^Lost\b").unwrap());
    let (magic, b, stats, arcane) = (s.magic, s.b, &s.stats, s.arcane);
    let info = s.entry();
    let key = text(&info["key"]);
    let reverse = b["reverse"] == true;
    let forms = &info["forms"];
    let name = if reverse {
        list(forms)
            .iter()
            .filter_map(Value::as_str)
            .find(|v| !v.is_empty() && spells::key(v) != spells::key(s.name()))
            .ok_or_else(|| bad("This spell has no reverse form."))?
    } else {
        s.name()
    };
    let targets = &magic["targets"][key];
    let mut label = format!("{} casts {name}", s.pc.name());
    let target = if !targets.is_null() {
        let selected = b.get("target").unwrap_or(&targets[0]);
        let index = list(targets)
            .iter()
            .position(|v| v == selected && !text(v).is_empty())
            .ok_or_else(|| bad("Choose a listed spell target."))?;
        label.push_str(&format!(" ({})", text(selected)));
        Some(index)
    } else {
        None
    };
    let mut patch = json!({});
    let (state, karmic) = karma(s)?;
    let burn = burn(s, &info, &mut patch)?;
    let entry = &info["entry"];
    let table = entry.is_object().then(|| {
        format!(
            "{}\n\n{}",
            text(&entry["overview"]),
            text(&entry["effects"])
        )
    });
    if (!arcane && table.is_none())
        || table
            .as_ref()
            .is_some_and(|v| spells::result(v, 1).is_none())
    {
        return Err(reject(
            422,
            "No casting table was found for this spell in the installed rules.",
        ));
    }
    let dice = spells::dice(s.pc.rules());
    let index = dice
        .iter()
        .position(|v| *v == b["sides"])
        .ok_or_else(|| bad("Choose an available die."))?;
    let offset = if reverse {
        magic["reverseSteps"].as_i64().unwrap_or(-1)
    } else {
        0
    };
    let sides = dice[(index as i64 + offset).clamp(0, dice.len() as i64 - 1) as usize];
    let effects = list(&stats["effects"]);
    let half = if effects.contains(&magic["splitDie"]) && sides % 2 == 0 {
        sides / 2
    } else {
        0
    };
    let convert = matches!(half, 2 | 15);
    let check = if half > 0 {
        format!("2d{half}")
    } else {
        format!("d{sides}")
    };
    let expression = if half > 0 {
        format!("2d{}", if convert { sides } else { half })
    } else {
        format!("1d{sides}")
    };
    let mut roller = s.roller(g, false)?;
    let die = if burn.critical {
        None
    } else {
        Some(roller.standard(g, &expression)?)
    };
    let crit = magic["criticalFace"].as_i64().unwrap_or(20);
    let natural = match &die {
        None => crit,
        Some(v) if convert => list(&v.value["rolls"]).iter().map(|x| (n(x) + 1) / 2).sum(),
        Some(v) => n(&v.value["total"]),
    };
    let disapproved = !arcane && natural <= n(&stats["range"]);
    let critical = natural == crit && !disapproved;
    let level = n(&stats["level"]);
    let borrowed = info["borrowed"] == true;
    let penalty = n(&info["borrowedPenalty"]);
    let adjustment = n(&b["adjustment"]) + karmic + penalty;
    let bonus = n(&stats["bonus"]);
    let lucky = n(&stats["luckySpell"]);
    let total =
        natural + bonus + lucky + burn.bonus + adjustment + if critical { level } else { 0 };
    let failed_roll = arcane && natural == magic["fumbleFace"].as_i64().unwrap_or(1);
    let score = if disapproved || failed_roll {
        1
    } else if arcane {
        total.max(2)
    } else {
        total
    };
    let row = if let Some(raw) = table {
        spells::result(&raw, score).ok_or_else(|| {
            reject(
                422,
                "The installed spell table has no result for this check.",
            )
        })?
    } else {
        json!({"band":score.max(1).to_string(),"text":"Consult the judge for this spell’s effect and availability."})
    };
    let band = text(&row["band"]);
    let mut effect = text(&row["text"]);
    if let Some(t) = target
        && !effect.to_lowercase().starts_with("failure.")
    {
        effect = PARAGRAPH.split(effect).nth(t).unwrap_or(effect)
    }
    let outcome = TIME.replace(effect, "");
    let lost = arcane
        && (LOST.is_match(&outcome)
            || effect.to_lowercase().contains("this spell is lost")
            || borrowed && (failed_roll || total <= n(&magic["borrowedLossMax"])));
    let failed =
        lost || failed_roll || disapproved || FAILURE.is_match(&outcome) || band.starts_with("1-");
    let mut description = format!(
        "{check} ({natural}), spell check {bonus}, {} {}",
        text(&stats["ability"]),
        n(&stats["abilityModifier"])
    );
    if lucky != 0 {
        description.push_str(&format!(", lucky spell {lucky}"))
    }
    if burn.bonus != 0 {
        description.push_str(&format!(", spellburn {}", burn.bonus))
    }
    description.push_str(&format!(", adjustment {adjustment}"));
    if critical {
        description.push_str(&format!(", critical +{level}"))
    }
    let mut parts = vec![description, format!("{band}: {effect}")];
    let fumble_sides = if borrowed {
        list(&magic["borrowedFumble"]).len() as i64
    } else if effect
        .to_lowercase()
        .contains(&text(&magic["fumbleTrigger"]).to_lowercase())
    {
        n(&magic["fumbleSides"])
    } else {
        0
    };
    let mut events = vec![];
    if let Some(roll) = die
        && let Some(event) = roller.animation(g, &roll, Some(&label))?
    {
        events.push(event)
    }
    if failed_roll && fumble_sides > 0 {
        let face = roller.standard(
            g,
            &format!("1d{}", if fumble_sides == 2 { 4 } else { fumble_sides }),
        )?;
        fumble(s, &info, effect, fumble_sides, &face, &mut parts);
        if let Some(event) = roller.animation(g, &face, Some("Arcane fumble"))? {
            events.push(event)
        }
    }
    let reminder = effects
        .iter()
        .filter_map(Value::as_i64)
        .filter_map(|score| spells::mercurial(&s.md, score))
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
    if !reminder.is_empty() {
        parts.push(format!("Mercurial magic: {reminder}"))
    }
    if burn.points != 0 {
        let mut paid = format!("Spellburn spent: {}.", burn.paid.join(", "));
        if burn.cost != 0 {
            paid.push_str(&format!(" {} spent to recast the lost spell.", burn.cost))
        }
        if burn.critical {
            paid.push_str(&format!(" Treated as a natural {crit}."))
        }
        parts.push(paid);
        if failed_roll {
            parts.push(text(&magic["failedBurn"]).to_owned())
        }
    }
    if penalty != 0 {
        parts.push(format!(
            "The adjustment includes {penalty} for using a {} table of a different spell level.",
            text(&magic["books"]["divine"])
        ))
    }
    if lost && s.known["lostForDay"] != true {
        s.set_spells(&mut patch)?;
        patch["spells"][s.index]["lostForDay"] = json!(true);
        parts.push("Marked lost on the spell sheet.".into())
    }
    if b["karmic"].is_object() && effects.contains(&magic["karma"]) {
        s.set_spells(&mut patch)?;
        patch["spells"][s.index]["mercurialState"] = state;
        parts.push(format!("Karmic modifier included in adjustment: {karmic}."))
    }
    if forms.is_array() && spells::key(name) != key {
        parts.push(format!("Apply the reversed effect of {}.", text(&forms[0])))
    }
    if disapproved {
        let sides = magic["disapprovalSides"].as_i64().unwrap_or(4);
        let damage = roller.standard(g, &format!("{natural}d{sides}"))?;
        let luck = n(&stats["luck"]);
        let value = n(&damage.value["total"]);
        let score = value - luck;
        let advice =
            spells::disapproval(&s.md, score).unwrap_or_else(|| "Consult Table 5-7.".to_owned());
        parts.push(format!("Disapproval: {natural}d{sides} ({value}) minus Luck modifier ({luck}) = {score}. {advice}"));
        if let Some(event) = roller.animation(g, &damage, Some("Divine disapproval"))? {
            events.push(event)
        }
    }
    if !arcane && failed {
        let next = crit.min(n(&stats["range"]) + 1);
        patch["disapprovalRange"] = json!(format!("1–{next}"));
        parts.push(format!("Disapproval range now 1–{next}."))
    }
    roller.finish(g)?;
    let outcome = if disapproved {
        "Divine disapproval"
    } else if !entry.is_object() && !failed_roll {
        "Judge resolves"
    } else if failed {
        "Failure"
    } else if critical {
        "Critical success"
    } else {
        "Success"
    };
    let body = format!("{label} → {total} · {outcome}");
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let changed = s.save(&tx, &patch)?;
    let id = store(g, &tx, s, &body, &parts.join("\n"), !reminder.is_empty())?;
    tx.commit()?;
    Ok(Output::ok(
        json!({"message":s.publish(g,id,changed,&events)?}),
    ))
}
