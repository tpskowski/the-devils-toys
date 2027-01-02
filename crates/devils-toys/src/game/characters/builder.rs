//! Three guided builder endpoints. There is no SQLite transaction during a
//! physical throw. Re-enter with a fresh access check and reject stale state.
use super::*;
use devils_rules::creation::{
    book::Book,
    change, ledger, ratings,
    run::{Draws, Source, Step},
};
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use sha2::{Digest, Sha256};

pub(super) fn book<'a>(g: &'a Game, world: &World, step: Option<&Value>) -> Result<Book<'a>> {
    let sys = g
        .registry
        .registered(world.def["id"].as_str().context("Missing system")?)?;
    system_book(g, sys, world, step)
}
pub(super) fn system_book<'a>(
    g: &Request,
    sys: &'a System,
    world: &World,
    step: Option<&Value>,
) -> Result<Book<'a>> {
    let required = |v: &Value| {
        v["kind"] == "packet"
            || v["editable"]["listSuggestions"] == true
            || list(&v["tables"])
                .iter()
                .any(|r| r["fromPacket"].is_string())
    };
    let needs_book = if let Some(step) = step {
        required(step)
    } else {
        ledger::declared(&world.def["characterCreation"]).any(required)
    };
    let md = if needs_book {
        library::markdown(
            g,
            &world.def,
            &world.state["contentModuleIds"],
            false,
            false,
        )?
    } else {
        String::new()
    };
    Ok(Book::new(&sys.tables[..sys.first_count], md))
}
fn str_field<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let action = g.r.data["resource"]
        .as_str()
        .unwrap_or_default()
        .rsplit('/')
        .next()
        .unwrap_or_default();
    let empty = json!({});
    let input = input::parse(
        &format!("creation.{action}"),
        if g.body().is_null() { &empty } else { g.body() },
    )
    .map_err(|e| match action {
        "roll" => bad("Invalid creation step."),
        "finish" => bad("Invalid finish request."),
        _ => e,
    })?;
    let id = g.id("characterId");
    let access = || missing("Character not found.");
    let role = g.role(g.room())?.ok_or_else(access)?;
    if !visible(g, g.room(), id, &role, true)? {
        return Err(access());
    }
    let finish = action == "finish";
    if !finish && links::read(g.db, id)?.is_some() {
        return Err(reject(409, "Use the sheet editor for linked characters."));
    }
    let world = World::new(g)?;
    let row = super::row(g, id)?;
    let definition = world.creation()?;
    let d = definition.as_ref();
    let system = str_field(&row, "system");
    if !finish && d.is_null() {
        return Err(missing("This system has no character creation."));
    }
    let mut draft = ledger::read(
        &world.def["characterCreation"],
        system,
        &row["creation_json"],
    )
    .unwrap_or_else(|| {
        if finish {
            Value::Null
        } else {
            let mut draft = ledger::initial(system, d);
            draft["existingCharacter"] = json!(true);
            draft
        }
    });
    let mut sheet = group::sheet(&row);
    sheet["$name"] = row["name"].clone();
    let (packet, key) = reservations::packet(&world.def).unwrap_or_default();
    let reserved = reservations::field(&world.def).unwrap_or_default();
    let old = sheet[reserved].clone();
    let previous = sheet[key].clone();
    let recorded = draft["steps"][packet]["chosen"].clone();
    let mut animations = vec![];
    let revision = read::revision(&row);
    let stale = read::stale(&world.def, &row, &input, &revision);
    if finish {
        if stale || (d["guidedFinish"] == true && input.get("revision").is_none()) {
            return Err(reject(
                409,
                "Reopen the draft to finish its latest revision.",
            ));
        }
        if d["guidedFinish"] == true && input["manual"] != true {
            let issues = ratings::issues(d, &draft, &sheet);
            if let Some((key, msg)) = issues.as_object().into_iter().flatten().next() {
                let label = list(&d["steps"])
                    .iter()
                    .find(|s| s["id"] == *key)
                    .and_then(|s| s["label"].as_str())
                    .unwrap_or(key);
                return Err(bad(format!(
                    "{label}: {}",
                    msg.as_str().unwrap_or_default()
                )));
            }
        }
        for step in list(&d["steps"]).iter().filter(|v| v["automatic"] == true) {
            let outcome = perform(g, &world, step, &sheet, &draft, &input, None)?;
            ledger::apply(&mut sheet, &outcome["applied"], &Value::Null)?;
        }
    } else {
        if stale {
            return Err(reject(409, "The draft changed. Reopen it to continue."));
        }
        let key = input.get("stepId").unwrap_or(&draft["stepId"]);
        let kit = system == "boy-problems" && key == "kit";
        let original = kit.then(|| sheet.clone());
        let previous = kit.then(|| draft["steps"]["kit"].clone());
        let step = ledger::available(d, &draft)
            .into_iter()
            .find(|s| s["id"] == *key)
            .ok_or_else(|| bad("That is not a step this character can be on."))?;
        if action == "creation" {
            let stock = if step["kind"] == "grant" && step["items"].is_array() {
                items::overlay(g, &world.def, &world.state)?
            } else {
                Value::Null
            };
            change::apply(step, &input, &stock, &mut sheet, &mut draft).map_err(invalid)?;
        } else {
            let snapshot = Sha256::digest(serde_json::to_vec(&(
                &revision,
                &world.state,
                &row["owner_account_id"],
                &row["pool_room_id"],
                d,
            ))?);
            let mut roller = dice::Roller::new(g, &json!(snapshot[..]))?;
            let (mut records, changes) = check(step, &input, &draft, &sheet)?;
            // The role can be edited directly on a saved sheet. Recompute
            // that packet before deriving the offered items for the kit.
            if kit
                && sheet["role"].as_str().is_some_and(|s| !s.is_empty())
                && draft["steps"]["role"]["chosen"] != sheet["role"]
                && let Some(role) = ledger::available(d, &draft)
                    .into_iter()
                    .find(|v| v["id"] == "role" && v["kind"] == "packet")
            {
                let fresh = perform(
                    g,
                    &world,
                    role,
                    &sheet,
                    &draft,
                    &json!({"choice":sheet["role"]}),
                    None,
                )?;
                let saved = &mut draft["steps"]["role"];
                if !saved.is_object() {
                    *saved = json!({});
                }
                for field in ["chosen", "candidates", "applied"] {
                    if let Some(value) = fresh.get(field) {
                        saved[field] = value.clone();
                    } else if let Some(obj) = saved.as_object_mut() {
                        obj.shift_remove(field);
                    }
                }
                records["steps"]["role"] = saved.clone();
            }
            let outcome = perform(
                g,
                &world,
                step,
                &sheet,
                &records,
                &input,
                Some((&mut roller, &mut animations)),
            )?;
            roller.finish(g)?;
            record(step, &input, &mut draft, &mut sheet, outcome, &changes)?;
        }
        ledger::prune(d, &mut draft, &mut sheet)?;
        if let (Some(original), Some(previous)) = (original, previous)
            && draft["stepId"] == "kit"
            && let Some(slots) = list(&world.def["characterSheet"]["lists"])
                .iter()
                .find(|v| v["key"] == "gear")
                .and_then(|l| l["slots"].as_array())
        {
            reconcile_kit(
                &mut sheet,
                &mut draft["steps"]["kit"],
                &original,
                &previous,
                slots.len(),
                input["deferIfFull"] == true,
            )?;
        }
    }
    let changed_book = previous != sheet[key];
    if !packet.is_empty()
        && !finish
        && ((save::truthy(&previous) && changed_book)
            || (save::truthy(&recorded) && recorded != sheet[key] && draft["stepId"] == packet))
    {
        reservations::reset(d, &mut sheet, &mut draft)?;
    }
    let name = sheet
        .as_object_mut()
        .context("Invalid sheet")?
        .remove("$name");
    let name = name
        .as_ref()
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| api::clip(s, 80));
    let encoded = sheet.to_string();
    if encoded.encode_utf16().count() > 250_000 {
        return Err(bad("Invalid character data."));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if finish || old != sheet[reserved] {
        reservations::check_linked(g, &world, id, &sheet)?;
    }
    if tx.execute("UPDATE characters SET name=COALESCE(?,name),sheet_json=?,creation_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND name=? AND sheet_json=? AND creation_json IS ?",params![name,encoded,(!finish).then(||draft.to_string()),id,row["name"].as_str(),row["sheet_json"].as_str(),row["creation_json"].as_str()])?!=1{
        return Err(reject(409,"The draft changed. Reopen it to continue."))
    }
    let updated = super::row(g, id)?;
    if let Some(reason) = world.admission(&updated, &links::read(g.db, id)?.unwrap_or_default()) {
        return Err(reject(409, reason));
    }
    clear_incompatible(g.db, &world, &updated)?;
    let mut response = json!({"character":read::describe(g,&world,&updated)?});
    if action == "roll" {
        response["diceAnimations"] = Value::Array(animations)
    }
    tx.commit()?;
    changed(g, &updated)?;
    Ok(Output::ok(response))
}
fn check(step: &Value, input: &Value, draft: &Value, sheet: &Value) -> Result<(Value, Value)> {
    let key = str_field(step, "id");
    let kind = str_field(step, "kind");
    let record = &draft["steps"][key];
    let runs = record["runs"].as_i64().unwrap_or(0);
    let stale = input["expectedRuns"] != runs;
    if kind == "roll-scores"
        && (step["sequential"] == true || step["sequential"].is_object())
        && stale
    {
        return Err(reject(
            409,
            "This score has changed. Reopen the draft to see the pending roll.",
        ));
    }
    if kind == "grant" && step["loadouts"].is_object() && stale {
        return Err(reject(
            409,
            "The equipment selection has changed. Reopen the step.",
        ));
    }
    let entries = kind == "grant" && step["entryChoices"].is_object();
    if entries && stale {
        return Err(reject(
            409,
            "Reopen this step to review the current entries.",
        ));
    }
    if !entries && (input["selectedEntries"].is_array() || input["markedEntries"].is_array()) {
        return Err(bad("This step does not accept entry choices."));
    }
    if input["selectedRatings"].is_array() && stale {
        return Err(reject(
            409,
            "Reopen this step to review the current selections.",
        ));
    }
    let mut records = draft.clone();
    if let Some(selected) = input
        .get("selectedRatings")
        .or_else(|| record.get("selectedRatings"))
    {
        if kind != "derive" {
            return Err(bad("This step has no selectable ratings."));
        }
        ratings::selection(step, sheet, selected).map_err(invalid)?;
        records["steps"][key]["selectedRatings"] = selected.clone();
    }
    let changed = if kind == "derive"
        && step["reviewChanges"] == true
        && record["applied"].is_object()
        && record["skipped"] != true
    {
        ratings::changed(step, record, sheet)
    } else {
        json!({})
    };
    if changed
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
        .any(Value::is_null)
    {
        return Err(bad(
            "Restore the missing input before recalculating these ratings.",
        ));
    }
    if let Some(review) = input.get("reviewedRatings")
        && (changed.as_object().is_none_or(|m| m.is_empty()) || *review != changed)
    {
        return Err(reject(
            409,
            "These ratings have changed. Reopen the draft to review the current values.",
        ));
    }
    Ok((records, changed))
}

fn perform(
    g: &Game,
    world: &World,
    step: &Value,
    sheet: &Value,
    draft: &Value,
    input: &Value,
    mut live: Option<(&mut dice::Roller, &mut Vec<Value>)>,
) -> Result<Value> {
    let book = book(g, world, Some(step))?;
    let system = g.registry.registered(str_field(&world.def, "id"))?;
    let vices = read::vices(system);
    let stock = if matches!(str_field(step, "kind"), "grant" | "roll-table" | "packet") {
        items::overlay(g, &world.def, &world.state)?
    } else {
        Value::Null
    };
    let source = Source {
        book: &book,
        system: &world.def,
        stock: &stock,
        vices: &vices,
    };
    let totals = ledger::totals(draft);
    let run = Step {
        source: &source,
        step,
        records: &draft["steps"],
        totals: &totals,
        sheet,
        input,
    };
    let mut roll = |expr: &str| -> Result<Value> {
        if let Some((roller, animations)) = &mut live {
            let result = roller.standard(g, expr)?;
            if let Some(animation) = roller.animation(g, &result, Some("Character creation"))? {
                animations.push(animation)
            }
            Ok(result.value)
        } else {
            devils_rules::dice::parse(expr)?.roll(|n| Ok(random::random(n as u64)? as i64))
        }
    };
    let mut choose = dice::choices(g);
    run.perform(&mut Draws {
        roll: &mut roll,
        choose: &mut choose,
    })
    .map_err(|e| {
        if e.is::<Pending>() || api::is_rejection(&e) {
            e
        } else {
            invalid(e)
        }
    })
}
fn reconcile_kit(
    sheet: &mut Value,
    kit: &mut Value,
    original: &Value,
    previous: &Value,
    capacity: usize,
    defer: bool,
) -> Result<()> {
    if !kit.is_object()
        || (original["gear"] == sheet["gear"]
            && !kit["applied"]["stow"].is_array()
            && !previous["applied"]["stow"].is_array())
    {
        return Ok(());
    }
    if let Some((placed, slots)) =
        devils_rules::creation::crew::place(original, previous, kit, capacity)
    {
        // Reconcile only slot-owned values. Other changes from this step
        // and any pruned grants outside the pack must survive.
        let target = sheet.as_object_mut().context("Invalid sheet")?;
        for key in std::iter::once("gear".to_owned())
            .chain(std::iter::once("gearWeapons".to_owned()))
            .chain(
                original
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter(|(k, _)| k.starts_with("crewGearUses"))
                    .map(|(k, _)| k.clone()),
            )
        {
            if let Some(value) = placed.get(&key) {
                target.insert(key, value.clone());
            } else {
                target.shift_remove(&key);
            }
        }
        kit["gearSlots"] = json!(slots);
    } else if defer {
        let target = sheet.as_object_mut().context("Invalid sheet")?;
        if let Some(gear) = original.get("gear") {
            target.insert("gear".into(), gear.clone());
        } else {
            target.shift_remove("gear");
        }
        let saved = kit.as_object_mut().context("Invalid kit")?;
        for key in ["applied", "gearSlots"] {
            if let Some(v) = previous.get(key) {
                saved.insert(key.into(), v.clone());
            } else {
                saved.shift_remove(key);
            }
        }
    } else {
        return Err(reject(
            409,
            "Make room in Gear for your kit, then resume creation.",
        ));
    }
    Ok(())
}
fn record(
    step: &Value,
    input: &Value,
    draft: &mut Value,
    target: &mut Value,
    mut outcome: Value,
    changes: &Value,
) -> Result<()> {
    let key = str_field(step, "id");
    let saved = &draft["steps"][key];
    let previous = &saved["applied"];
    let mut value = json!({});
    if let Some(entries) = input.get("selectedEntries") {
        value["selectedEntries"] = entries.clone();
        value["markedEntries"] = input
            .get("markedEntries")
            .cloned()
            .unwrap_or_else(|| json!([]));
    }
    if let Some(ratings) = input
        .get("selectedRatings")
        .or_else(|| saved.get("selectedRatings"))
    {
        value["selectedRatings"] = ratings.clone();
    }
    assign(
        &mut value,
        &api::select(
            &outcome,
            &["total", "rolled", "scores", "source", "chosen", "save"],
        ),
    )?;
    if !list(&outcome["candidates"]).is_empty() {
        value["candidates"] = outcome["candidates"].take()
    }
    if outcome["skipped"] == true {
        value["skipped"] = json!(true)
    } else {
        value["applied"] = outcome["applied"].clone()
    }
    value["runs"] = json!(saved["runs"].as_u64().unwrap_or(0).saturating_add(1));
    if step["kind"] == "grant" && step["entryChoices"].is_object() && step["entryInto"].is_object()
    {
        devils_rules::creation::grants::replace(target, step, saved, &mut value, None)?;
        draft["steps"][key] = value;
        draft["stepId"] = json!(key);
        return Ok(());
    }
    if previous.is_object() && saved["skipped"] != true {
        ledger::revert(target, previous)?
    }
    let mut write = if changes.as_object().is_some_and(|m| !m.is_empty()) {
        json!({"set":changes})
    } else {
        outcome["applied"].clone()
    };
    if let Some(selected) = input.get("selectedRatings") {
        let calculated = &outcome["applied"]["set"];
        if api::strings(selected)
            .iter()
            .any(|k| calculated.get(k).is_none())
        {
            return Err(bad(
                "Enter the base attributes for all selected ratings first.",
            ));
        }
        let mut set = json!({});
        for (k, v) in calculated.as_object().into_iter().flatten() {
            if previous["set"].get(k) != Some(v) {
                set[k] = v.clone()
            }
        }
        for k in api::strings(&saved["selectedRatings"]) {
            if calculated.get(&k).is_none() && !list(selected).iter().any(|v| v == &k) {
                set[k] = json!("")
            }
        }
        write = json!({"set":set})
    }
    if outcome["skipped"] != true {
        ledger::apply(target, &write, &Value::Null)?
    }
    draft["steps"][key] = value;
    draft["stepId"] = json!(key);
    if step["kind"] == "save" && outcome["save"]["matched"] != true {
        for nested in list(&step["then"]) {
            let index = str_field(nested, "id");
            if draft["steps"][index]["applied"].is_object() {
                let record = &mut draft["steps"][index];
                ledger::revert(target, &record["applied"])?;
                record
                    .as_object_mut()
                    .context("Missing step record")?
                    .remove("applied");
                record["skipped"] = json!(true);
            }
        }
    }
    Ok(())
}
