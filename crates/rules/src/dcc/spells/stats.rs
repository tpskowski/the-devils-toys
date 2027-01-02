use super::*;
pub fn known<'a>(sheet: &'a Value, name: &str) -> Option<(usize, &'a Value)> {
    let normalized = key(name);
    list(&sheet["spells"])
        .iter()
        .enumerate()
        .find(|(_, v)| key(v.as_str().unwrap_or_else(|| text(&v["title"]))) == normalized)
}
pub fn stats(sheet: &Value, rules: &Value, name: &str, note: &str, legacy: &Value) -> Value {
    static DIE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)d([0-9]+)").unwrap());
    static RANGE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?:1\s*[-–—]\s*)?([0-9]+)$").unwrap());
    static MAGIC: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)mercurial magic[^:\n]*:\s*(-?[0-9]+)").unwrap());
    static EXTRA: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)Mercurial effects: ([-0-9, ]+)\.").unwrap());
    let level = integer(&sheet["casterLevel"])
        .or_else(|| integer(&sheet["level"]))
        .unwrap_or(1);
    let profile = &rules["classes"][text(&sheet["class"])];
    let promotion = &profile["promotion"];
    let magic = settings(rules, legacy);
    let arcane = level::arcane(profile);
    let dice = dice(rules);
    let normal = integer(&rules["combat"]["baseDie"]).unwrap_or(20);
    let ability_name = promotion["castingAbility"].as_str().unwrap_or(if arcane {
        "intelligence"
    } else {
        "personality"
    });
    let ability_mod = modifier(sheet, ability_name, rules).unwrap_or(0);
    let bonus = integer(
        &sheet[if arcane {
            "baseSpellCheck"
        } else {
            "spellCheck"
        }],
    )
    .unwrap_or(level + ability_mod)
        + if arcane {
            n(&sheet["dccArmorPenalty"])
        } else {
            0
        };
    let lucky = if promotion["luckySpell"] == true
        && !name.is_empty()
        && text(&sheet["luckyFirstLevelSpell"]).to_lowercase() == name.to_lowercase()
    {
        integer(&sheet["birthAugurModifier"])
            .or_else(|| {
                ability(
                    sheet
                        .get("startingLuck")
                        .filter(|v| !v.is_null())
                        .unwrap_or(&sheet["luck"]),
                    rules,
                )
            })
            .unwrap_or(0)
    } else {
        0
    };
    let die = DIE
        .captures(text(&sheet["actionDice"]))
        .and_then(|c| c[1].parse::<i64>().ok())
        .filter(|n| dice.contains(n))
        .unwrap_or(normal);
    let range = if truthy(&sheet["disapprovalRange"]) {
        let raw = sheet["disapprovalRange"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| sheet["disapprovalRange"].to_string());
        RANGE
            .captures(raw.trim())
            .and_then(|c| c[1].parse::<i64>().ok())
    } else {
        Some(1)
    };
    let mercurial = if arcane {
        MAGIC.captures(note).and_then(|c| c[1].parse::<i64>().ok())
    } else {
        None
    };
    let effects = if arcane && let Some(extra) = EXTRA.captures(note) {
        extra[1]
            .split(',')
            .map(|v| {
                if v.trim().is_empty() {
                    Some(0)
                } else {
                    v.trim().parse().ok()
                }
            })
            .collect::<Vec<_>>()
    } else {
        vec![mercurial]
    };
    let known = known(sheet, name).map(|(_, v)| v).unwrap_or(&Value::Null);
    let mut shift = 0i64;
    let mut freed = None;
    for (i, score) in effects.iter().enumerate() {
        let Some(score) = score else { continue };
        let k = score.to_string();
        shift += n(&magic["dieShifts"][&k]);
        if freed.is_none() && known["mercurialState"][format!("{i}-{score}")]["dispelled"] == true {
            freed = integer(&magic["dispelledDice"][&k]).filter(|v| *v != 0)
        }
    }
    let index = dice.iter().position(|v| *v == die).map_or(-1, |i| i as i64) + shift;
    let sides = freed.or_else(|| {
        dice.get(index.max(0) as usize)
            .or_else(|| dice.last())
            .copied()
    });
    json!({"level":level,"bonus":bonus,"mercurial":mercurial,"effects":effects,"ability":ability_name,"abilityModifier":ability_mod,"luckySpell":lucky,"arcane":arcane,"die":sides,"range":range,"luck":modifier(sheet,"luck",rules).unwrap_or(0)})
}
