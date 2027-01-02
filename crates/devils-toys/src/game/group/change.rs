//! Group revisions are monotonic even if two tabs write inside a second.
//! A row edit has its own revision independent of the group document.
use super::*;
const PRIVATE: [&str; 4] = [
    "$director.core.heat-state",
    "$director.core.plan-b",
    "$director.core.supporting-roster",
    "$director.core.hero-feats",
];
fn parse(g: &Game, kind: &str) -> Result<Value> {
    let create = g.method() == "POST";
    let schema = match kind {
        "hirelings" => "sheet",
        "assets" if !create => "sheet",
        _ => kind,
    };
    let empty = json!({});
    let body = if create && g.body().is_null() {
        &empty
    } else {
        g.body()
    };
    input::parse(schema, body).map_err(|e| match kind {
        "order" => bad("Say what to reorder, and in what order."),
        "obligations" => bad("Invalid obligation."),
        "assets" if create => bad("Invalid group asset."),
        "hirelings" if create => bad("Invalid hireling."),
        "group" if create => bad("Invalid group data."),
        _ => e,
    })
}
fn document(g: &Game, ctx: &Page) -> Result<Output> {
    let mut input = parse(g, "group")?;
    if input.get("revision").is_none() && input.get("updatedAt").is_some() {
        return Err(reject(409, "Reload this page before saving group changes."));
    }
    let (current, revision, _) = stored(g.db, g.room())?;
    if input.get("revision").is_some_and(|n| *n != revision) {
        return Err(reject(
            409,
            "The group changed elsewhere. Reload before saving.",
        ));
    }
    let partial = g.data.get("cliGrant").is_some();
    let mut proposed = json!({});
    for (k, v) in current.as_object().into_iter().flatten() {
        if partial || k.starts_with("$director.") || ctx.hidden.contains(k) {
            proposed[k] = v.clone()
        }
    }
    for (k, v) in input["state"].as_object_mut().into_iter().flatten() {
        if PRIVATE.contains(&k.as_str()) || ctx.hidden.contains(k) {
            continue;
        }
        if !(ctx.heat && k == "heat" && current.get(PRIVATE[0]).is_some()) {
            proposed[k] = v.take()
        }
    }
    if ctx.heat
        && current.get(PRIVATE[0]).is_some()
        && let Some(v) = current.get("heat")
    {
        proposed["heat"] = v.clone()
    }
    if ctx.plan {
        core::plan::sync(g, &mut proposed)?;
    }
    if ctx.core {
        core::chase::preserve(g, &current, &mut proposed)?;
    }
    if proposed.to_string().encode_utf16().count() > 250_000 {
        return Err(bad("Group data is too large."));
    }
    let (n, stamp) = store(g.db, g.room(), &proposed)?;
    Ok(Output::ok(
        json!({"state":ctx.visible(proposed),"revision":n,"updatedAt":stamp}),
    ))
}
struct Roster {
    key: &'static str,
    table: &'static str,
    id: &'static str,
    label: &'static str,
}
fn roster(ctx: &Page, key: &str, create: bool) -> Result<Roster> {
    Ok(match key {
        "hirelings" if ctx.page["hirelings"].is_object() => Roster {
            key: "hireling",
            table: "group_hirelings",
            id: "hirelingId",
            label: "Hireling",
        },
        "obligations" if ctx.page["obligations"].is_object() => Roster {
            key: "obligation",
            table: "group_obligations",
            id: "obligationId",
            label: "Obligation",
        },
        "assets" => Roster {
            key: "asset",
            table: "group_assets",
            id: "assetId",
            label: "Group asset",
        },
        "hirelings" if create => return Err(missing("This system has no hirelings.")),
        _ => return Err(missing("Group roster not available.")),
    })
}
fn order(g: &Game, ctx: &Page) -> Result<Output> {
    let input = parse(g, "order")?;
    let key = text(&input["kind"]);
    let table = roster(ctx, key, false)?.table;
    let ids = list(&input["ids"]);
    // Preserve SQLite order for rows omitted by a client, including an
    // insertion made while another client was dragging a row.
    let mut present = vec![];
    for v in api::rows(
        g.db,
        &format!("SELECT id FROM {table} WHERE room_id=?"),
        [g.room()],
    )? {
        let id = v["id"].as_i64().context("Missing row id")?;
        if key != "assets" || row(g, table, id)?.is_some_and(|v| available(&ctx.page, key, &v)) {
            present.push(id)
        }
    }
    let mut selected = ids
        .iter()
        .filter_map(Value::as_i64)
        .filter(|id| present.contains(id))
        .collect::<Vec<_>>();
    present.retain(|id| !selected.contains(id));
    selected.extend(present);
    let mut update = g.db.prepare_cached(&format!(
        "UPDATE {table} SET sort_order=? WHERE room_id=? AND id=?"
    ))?;
    for (i, id) in selected.into_iter().enumerate() {
        update.execute(params![i as i64, g.room(), id])?;
    }
    Ok(Output::ok(json!({"ordered":ids.len()})))
}
fn create(g: &Game, ctx: &Page, key: &str, r: &Roster) -> Result<Output> {
    let room = g.room();
    let input = parse(g, key)?;
    let name = text(&input["name"]);
    let next: i64 = g.db.query_row(
        &format!(
            "SELECT COALESCE(MAX(sort_order),-1)+1 FROM {} WHERE room_id=?",
            r.table
        ),
        [room],
        |v| v.get(0),
    )?;
    let sheet = || input.get("sheet").cloned().unwrap_or_else(|| json!({}));
    match key {
        "assets" => {
            let asset = list(&ctx.page["groupAssets"])
                .iter()
                .find(|v| v["kind"] == input["kind"])
                .ok_or_else(|| missing("This system has no shared property of that kind."))?;
            let sheet = assets::initial(asset, sheet())?;
            g.db.execute("INSERT INTO group_assets(room_id,kind,name,sort_order,sheet_json) VALUES(?,?,?,?,?)",params![room,text(&input["kind"]),name,next,sheet.to_string()])?;
        }
        "hirelings" => {
            g.db.execute(
                "INSERT INTO group_hirelings(room_id,name,sort_order,sheet_json) VALUES(?,?,?,?)",
                params![room, name, next, sheet().to_string()],
            )?;
        }
        _ => {
            g.db.execute("INSERT INTO group_obligations(room_id,name,owed_to,amount,details,sort_order) VALUES(?,?,?,?,?,?)",
                params![room,name,text(&input["owedTo"]),text(&input["amount"]),text(&input["details"]),next])?;
        }
    }
    let row = row(g, r.table, g.db.last_insert_rowid())?.context("Missing inserted group row")?;
    Ok(Output::json(201, json!({(r.key):public(key,&row)})))
}
pub(super) fn execute(g: &Game, ctx: &Page, files: &mut crate::uploads::Batch) -> Result<Output> {
    let key = g.resource().split('/').nth(5).unwrap_or("group");
    if key == "group" {
        return document(g, ctx);
    }
    if key == "order" {
        return order(g, ctx);
    }
    let r = roster(ctx, key, g.method() == "POST")?;
    if g.method() == "POST" {
        return create(g, ctx, key, &r);
    }
    let id = g.id(r.id);
    let unavailable = || missing(format!("{} not found.", r.label));
    let old = row(g, r.table, id)?
        .filter(|v| key != "assets" || available(&ctx.page, key, v))
        .ok_or_else(unavailable)?;
    if g.method() == "DELETE" {
        g.db.execute(
            &format!("DELETE FROM {} WHERE room_id=? AND id=?", r.table),
            [g.room(), id],
        )?;
        if let Some(name) = old["portrait_stored_name"].as_str() {
            files.remove(name)?
        }
        return Ok(Output::ok(json!({"deleted":id})));
    }
    let input = parse(g, key)?;
    if input.get("revision").is_some_and(|n| *n != old["revision"]) {
        return Err(reject(
            409,
            format!("That {} changed elsewhere. Reload before saving.", r.key),
        ));
    }
    let field = |k: &str| input[k].as_str();
    if key == "obligations" {
        g.db.execute("UPDATE group_obligations SET name=COALESCE(?,name),owed_to=COALESCE(?,owed_to),
            amount=COALESCE(?,amount),details=COALESCE(?,details),revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",
            params![field("name"),field("owedTo"),field("amount"),field("details"),id])?;
    } else {
        if key == "assets"
            && let Some(values) = input.get("sheet")
        {
            let asset = list(&ctx.page["groupAssets"])
                .iter()
                .find(|v| v["kind"] == old["kind"])
                .ok_or_else(unavailable)?;
            assets::profile(asset, values)?;
        }
        g.db.execute(&format!("UPDATE {} SET name=COALESCE(?,name),sheet_json=COALESCE(?,sheet_json),revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",r.table),params![field("name"),input.get("sheet").map(Value::to_string),id])?;
    }
    let current = row(g, r.table, id)?.context("Missing edited group row")?;
    Ok(Output::ok(json!({(r.key):public(key,&current)})))
}
