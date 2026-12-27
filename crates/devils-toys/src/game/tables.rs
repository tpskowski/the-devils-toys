//! GM catalogue, player-safe rule lookups, encounter attacks and table
//! chains. A public roll is a generic player notice. Only reveal shares text.
use super::*;
use crate::editor::{self, Set};
use devils_contracts::{TableRollResult, TableRollVisibility};
use devils_rules::tables::Table;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub(super) fn supports(path: &str) -> bool {
    matches!(
        path,
        "/api/rooms/:roomId/tables"
            | "/api/rooms/:roomId/tables/:setId/:tableId"
            | "/api/rooms/:roomId/tables/roll"
            | "/api/rooms/:roomId/rules-tables/:setId/:tableId"
            | "/api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId/attack-table"
    )
}
// Editor materialization has refreshed the registry immediately before
// this call, so all tables in a response use the same system revision.
fn enabled(
    g: &Game,
    system: &str,
    set: &str,
    conditional: bool,
) -> Result<Option<HashSet<String>>> {
    if let Some(id) = set.strip_prefix("system:")
        && conditional
    {
        let def = &g.registry.registered(id)?.definition;
        return composition::modules(g.r.db, def, (id == system).then_some(g.room())).map(Some);
    }
    Ok(None)
}
fn available(g: &mut Game, system: &str, wanted: Option<&str>) -> Result<Vec<Set>> {
    let mut sets = editor::room_sets(&g.r, g.registry, &g.user, wanted)?;
    for s in &mut sets {
        if let Some(enabled) = enabled(
            g,
            system,
            &s.id,
            s.tables.iter().any(|t| t.requires.is_some()),
        )? {
            s.tables
                .retain(|t| t.requires.iter().flatten().all(|m| enabled.contains(m)));
        }
    }
    Ok(sets)
}
fn attack(g: &mut Game, system: &str) -> Result<Output> {
    let no = || missing("No active attack table for this combatant.");
    let id = g.id("combatantId");
    let raw:String=g.db.query_row("SELECT c.statblock_json FROM encounter_combatants c JOIN encounters e ON e.id=c.encounter_id WHERE c.id=? AND c.kind='npc' AND e.id=? AND e.room_id=?",[id,g.id("encounterId"),g.room()],|r|r.get(0)).optional()?.ok_or_else(no)?;
    let stat: Value = serde_json::from_str(&raw)?;
    let mapping = &g
        .systems()?
        .iter()
        .find(|s| s.id == system)
        .ok_or_else(no)?
        .definition["npcStatblock"]["attackTables"];
    let key = &stat[mapping["field"].as_str().ok_or_else(no)?];
    let table_id = mapping["byValue"][key
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| key.to_string())]
    .as_str()
    .ok_or_else(no)?
    .to_owned();
    let prevent = mapping.get("preventRepeat").cloned();
    let t = available(g, system, Some(&format!("system:{system}")))?
        .into_iter()
        .flat_map(|s| s.tables)
        .find(|t| t.id == table_id && !t.rows.is_empty())
        .ok_or_else(no)?;
    let history: Option<(String, i64, i64)> =
        g.db.query_row(
            "SELECT table_id,row_index,revision FROM encounter_attack_history WHERE combatant_id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let revision = history.as_ref().map_or(0, |h| h.2);
    let previous = history.filter(|h| h.0 == t.id).map(|h| h.1);
    if g.method() == "GET" {
        let mut out = json!({"name":t.name,"rows":t.rows.iter().map(|row|t.render_row(Some(row))).collect::<Vec<_>>(),"previous":previous,"revision":revision});
        if let Some(p) = prevent {
            out["preventRepeat"] = p
        }
        return Ok(Output::ok(out));
    }
    let invalid = || bad("Choose an attack or roll on the table.");
    let b = g.body();
    if b.as_object()
        .ok_or_else(invalid)?
        .keys()
        .any(|s| s != "revision" && s != "row")
    {
        return Err(invalid());
    }
    let row = b
        .get("row")
        .map(|v| api::integer(v, 0, t.rows.len() as i64 - 1))
        .transpose()
        .map_err(|_| invalid())?;
    if api::integer(&b["revision"], 0, i64::MAX).map_err(|_| invalid())? != revision {
        return Err(reject(409, "Refresh this monster’s last attack."));
    }
    if prevent == Some(json!(true)) && row.is_some() && row == previous {
        return Err(bad("Choose a different attack from the previous one."));
    }
    // Attacks are the GM's private choice and use an ordinary die, even in 3D rooms.
    let (selected, face) = if let Some(i) = row {
        (i, None)
    } else {
        let value =
            devils_rules::dice::parse(&t.dice)?.roll(|n| Ok(random::random(n as u64)? as i64))?;
        let total = value["total"].as_i64().context("Invalid total")?;
        let i = t
            .rows
            .iter()
            .position(|r| (r.min..=r.max).contains(&total))
            .ok_or_else(|| bad("The die has no matching attack row."))?;
        (i as i64, Some(total))
    };
    let advanced = face.is_some() && previous == Some(selected);
    let index = (selected as usize + usize::from(advanced)) % t.rows.len();
    let count=g.db.execute("INSERT INTO encounter_attack_history(combatant_id,table_id,row_index,revision) VALUES(?,?,?,?) ON CONFLICT(combatant_id) DO UPDATE SET table_id=excluded.table_id,row_index=excluded.row_index,revision=excluded.revision WHERE encounter_attack_history.revision=?",params![id,t.id,index as i64,revision+1,revision])?;
    if count != 1 {
        return Err(reject(409, "Refresh this monster’s last attack."));
    }
    Ok(Output::json(
        201,
        json!({"face":face,"advanced":advanced,"previous":index,"text":t.render_row(t.rows.get(index)),"revision":revision+1}),
    ))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let rules = g.resource().contains("/rules-tables/");
    let role = g.role(g.room())?;
    if rules {
        if role.is_none() {
            return Err(reject(403, "Join this room to read its rules tables."));
        }
    } else if role.as_deref() != Some("gm") {
        return Err(reject(403, "Random tables are reserved for the room GM."));
    }
    let system: String =
        g.db.query_row("SELECT system FROM rooms WHERE id=?", [g.room()], |r| {
            r.get(0)
        })?;
    let room_set = format!("system:{system}");
    if g.resource().ends_with("/attack-table") {
        return attack(g, &system);
    }
    if g.resource().ends_with("/tables") {
        #[derive(serde::Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Listings {
            sets: Vec<devils_contracts::RollTableSet>,
            room_set_id: String,
        }
        let mut sets = editor::room_summaries(&g.r, g.registry, &g.user)?;
        for s in &mut sets {
            if let Some(enabled) = enabled(
                g,
                &system,
                &s.id,
                s.tables.iter().any(|t| t.requires.is_some()),
            )? {
                s.tables
                    .retain(|t| t.requires.iter().flatten().all(|m| enabled.contains(m)));
            }
        }
        return Output::serialized(&Listings {
            sets,
            room_set_id: room_set,
        });
    }
    if g.method() == "POST" {
        return roll(g, &system);
    }
    let absent = || {
        missing(if rules {
            "Rules table not found."
        } else {
            "Table not found."
        })
    };
    let id = g.param("setId").to_owned();
    if rules && id != room_set {
        return Err(absent());
    }
    let mut t = available(g, &system, Some(&id))?
        .into_iter()
        .flat_map(|s| s.tables)
        .find(|t| t.id == g.param("tableId"))
        .ok_or_else(absent)?;
    if rules {
        if role.as_deref() == Some("player") && t.classification.as_deref() != Some("player") {
            return Err(reject(403, "That rules table is not available to players."));
        }
        t.classification = None;
    }
    t.source = None;
    Ok(Output::ok(json!({"table":t})))
}
pub(super) fn label(t: &Table) -> String {
    if t.name
        .split('(')
        .skip(1)
        .filter_map(|s| s.split_once(')'))
        .any(|(s, _)| s.trim().eq_ignore_ascii_case(&t.dice))
    {
        t.name.clone()
    } else {
        format!("{} ({})", t.name, t.dice)
    }
}
fn roll(g: &mut Game, system: &str) -> Result<Output> {
    let invalid = || bad("Choose a table and how the roll is shared.");
    let absent = || missing("Table not found.");
    let b = g.body();
    let string = |k: &str, max| {
        b[k].as_str()
            .filter(|s| !s.is_empty() && s.encode_utf16().count() <= max)
            .map(str::to_owned)
            .ok_or_else(invalid)
    };
    let id = string("setId", 80)?;
    let first = string("tableId", 200)?;
    let modifier = b
        .get("modifier")
        .map(|v| api::integer(v, -100, 100))
        .transpose()
        .map_err(|_| invalid())?
        .unwrap_or(0);
    let visibility = match b.get("visibility") {
        None => TableRollVisibility::Public,
        Some(v) => v
            .as_str()
            .and_then(TableRollVisibility::parse)
            .ok_or_else(invalid)?,
    };
    let s = available(g, system, Some(&id))?.pop().ok_or_else(absent)?;
    let mut table = s.tables.iter().find(|t| t.id == first).ok_or_else(absent)?;
    let stamp = Sha256::digest(serde_json::to_vec(&s.tables)?);
    let mut roller = dice::Roller::new(
        g,
        &json!([id, s.name, stamp[..], first, modifier, visibility]),
    )?;
    let mut seen = HashSet::new();
    let mut sequence = vec![];
    let mut labels = vec![];
    let mut headlines = vec![];
    let mut results = vec![];
    let mut details = vec![];
    let mut animations = vec![];
    while seen.insert(&table.id) {
        let expr = if sequence.is_empty() && modifier != 0 {
            format!("{}{modifier:+}", table.dice)
        } else {
            table.dice.clone()
        };
        let roll = roller.standard(g, &expr)?;
        let total = roll.value["total"].as_i64().context("Missing table roll")?;
        let detail = roll.value["detail"].as_str().unwrap_or_default();
        let row = table.row_for(total);
        let text = table.render_row(row);
        let label = label(table);
        headlines.push(format!("{label} → {total}"));
        labels.push(label);
        results.push(format!(
            "{}: {}",
            table.name,
            if text.is_empty() {
                format!("No entry for {total}")
            } else {
                text.clone()
            }
        ));
        details.push(detail.to_owned());
        animations.extend(roller.animation(g, &roll, Some(&table.name))?);
        sequence.push(TableRollResult {
            set_id: id.clone(),
            set_name: s.name.clone(),
            table_id: table.id.clone(),
            table_name: table.name.clone(),
            dice: table.dice.clone(),
            total,
            detail: detail.to_owned(),
            dice_result: Some(roll.value),
            row: row.cloned(),
            text,
            visibility,
        });
        let Some(next) = row
            .and_then(|r| r.next_table_id.as_ref())
            .and_then(|id| s.tables.iter().find(|t| &t.id == id))
        else {
            break;
        };
        table = next;
    }
    roller.finish(g)?;
    let headline = headlines.join(" · ");
    let text = results.join(" · ");
    let detail = details.join(" · ");
    let show = visibility == TableRollVisibility::Reveal;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let message = if show {
        chat::insert(
            g,
            "roll",
            &headline,
            Some(if text.is_empty() { &detail } else { &text }),
        )?
    } else {
        let stored = json!({"total":sequence[0].total,"detail":([detail,text].into_iter().filter(|s|!s.is_empty()).collect::<Vec<_>>().join(" · ")),
            "visibility":if visibility==TableRollVisibility::Invisible{"invisible"}else{"private"}});
        let mut m = chat::record(g, &labels.join(" → "), &stored)?;
        m["body"] = json!(headline);
        m
    };
    let notice = match visibility.as_str() {
        "public" => Some(chat::NOTICE.to_owned()),
        "private" => Some(format!("Rolled privately on {}", sequence[0].table_name)),
        _ => None,
    }
    .map(|text| chat::insert(g, "roll", &text, None))
    .transpose()?;
    tx.commit()?;
    let send = |target: &str, m: &Value| g.send(target, g.room(), chat_frame(m));
    if show {
        send("room", &message)
    } else if visibility == TableRollVisibility::Public {
        send("gm", &message)
    }
    if let Some(mut notice) = notice {
        notice.as_object_mut().unwrap().remove("detail");
        send(
            if visibility == TableRollVisibility::Public {
                "player"
            } else {
                "room"
            },
            &notice,
        )
    }
    dice::animate(
        g,
        match visibility.as_str() {
            "public" => "roller-and-gms",
            "reveal" => "room",
            _ => "roller",
        },
        &animations,
    );
    let mut out = json!({"roll":sequence[0],"followUps":&sequence[1..],"message":message,"diceAnimations":animations});
    if !show {
        out["private"] = json!(true)
    }
    Ok(Output::json(201, out))
}
