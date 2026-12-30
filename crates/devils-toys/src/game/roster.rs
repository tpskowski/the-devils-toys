use super::*;
pub(super) const SEATABLE:&str="SELECT a.id,a.username,a.account_role FROM accounts a WHERE NOT EXISTS(
    SELECT 1 FROM invitations i WHERE i.account_id=a.id AND i.redeemed_at IS NULL AND i.revoked_at IS NULL
    AND julianday(i.expires_at)>julianday('now'))";

pub(super) const LINKS:&str="SELECT id AS character_id,COALESCE(pool_room_id,origin_room_id) AS room_id
FROM characters WHERE COALESCE(pool_room_id,origin_room_id) IS NOT NULL
UNION SELECT legacy.character_id,legacy.room_id FROM legacy_character_rooms legacy
JOIN characters c ON c.id=legacy.character_id WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL
UNION SELECT active_character_id,room_id FROM memberships WHERE active_character_id IS NOT NULL";
pub(super) const AFFECTED:&str="SELECT c.id,c.portrait_stored_name FROM characters c JOIN links here ON here.character_id=c.id
JOIN rooms target ON target.id=here.room_id WHERE here.room_id=? AND NOT EXISTS(
SELECT 1 FROM links other JOIN rooms r ON r.id=other.room_id WHERE other.character_id=c.id AND other.room_id<>here.room_id
AND (r.archived=0 OR target.archived=1))";
pub(super) fn impact(db: &Connection, room: i64) -> Result<i64> {
    Ok(db
        .prepare_cached(&format!(
            "WITH links AS ({LINKS}) SELECT COUNT(*) FROM ({AFFECTED})"
        ))?
        .query_row([room], |r| r.get(0))?)
}
pub(super) fn display(name: &str, character: Option<&str>) -> String {
    match character.map(str::trim).filter(|s| !s.is_empty()) {
        Some(c) => format!("{c} ({name})"),
        None => name.to_owned(),
    }
}
struct Seat {
    account: i64,
    name: String,
    character: Option<i64>,
    label: Option<String>,
    role: String,
    admin: bool,
}
pub(crate) fn members(
    engine: &Engine,
    registry: &Registry,
    room: i64,
    presence: bool,
) -> Result<Value> {
    let db = &engine.db;
    let mut stmt=db.prepare_cached("SELECT m.account_id,a.username,m.active_character_id,c.name,m.role,a.is_admin
        FROM memberships m JOIN accounts a ON a.id=m.account_id LEFT JOIN characters c ON c.id=m.active_character_id
        WHERE m.room_id=? ORDER BY m.role,a.username")?;
    let rows = stmt
        .query_map([room], |r| {
            Ok(Seat {
                account: r.get(0)?,
                name: r.get(1)?,
                character: r.get(2)?,
                label: r.get(3)?,
                role: r.get(4)?,
                admin: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let ids = rows.iter().filter_map(|s| s.character).collect::<Vec<_>>();
    let admitted = characters::admitted(db, registry, room, &ids)?;
    let users = engine.online.borrow();
    let online = users.get(&room);
    Ok(Value::Array(rows.into_iter().map(|seat|{
        let active=seat.character.filter(|id|admitted.contains(id));
        let display=display(&seat.name,active.and(seat.label.as_deref()));
        let mut row=json!({"accountId":seat.account,"username":seat.name,"activeCharacterId":active,"displayName":display,"role":seat.role});
        if presence{row["online"]=json!(online.is_some_and(|users|users.contains(&seat.account)));}
        else{row["isAdmin"]=json!(seat.admin);}
        row
    }).collect()))
}
pub(super) fn refresh(g: &Game, room: i64, access: bool) -> Result<()> {
    g.send(
        if access { "access" } else { "presence" },
        room,
        members(g.engine, g.registry, room, true)?,
    );
    Ok(())
}
pub(super) fn rosters(g: &Game, system: &str) -> Result<()> {
    for row in
        g.db.prepare_cached("SELECT id FROM rooms WHERE system=?")?
            .query_map([system], |r| r.get(0))?
    {
        g.send("room", row?, json!(ServerEvent::CharactersUpdated));
    }
    Ok(())
}
fn enabled(g: &Game) -> Result<Output> {
    let room = g.room();
    if !g.user.is_admin {
        return Err(reject(403, "Server admin access required."));
    }
    let body = g.body();
    let length = body.as_object().map_or(0, |v| v.len());
    if !((body["enabled"] == true && body["confirmed"] == true && length == 2)
        || (body["enabled"] == false && length == 1))
    {
        return Err(bad("Confirm access to private room content."));
    }
    if g.param("roomId").parse::<i64>().is_err() {
        return Err(reject(403, "You must be seated as a player in this room."));
    }
    if body["enabled"]==false{
        g.db.execute("DELETE FROM room_admin_sessions WHERE session_id=? AND room_id=?",params![g.session(),room])?;
    }else if g.db.execute("INSERT INTO room_admin_sessions(session_id,room_id,account_id)
        SELECT s.id,m.room_id,a.id FROM sessions s JOIN accounts a ON a.id=s.account_id JOIN memberships m ON m.account_id=a.id
        WHERE s.id=? AND a.id=? AND a.is_admin=1 AND m.room_id=? AND m.role='player'
        ON CONFLICT DO UPDATE SET account_id=excluded.account_id",params![g.session(),g.user.id,room])?==0{
        return Err(reject(403,"You must be seated as a player in this room."));
    }
    refresh(g, room, true)?;
    Ok(Output::empty(204))
}
pub(super) fn change(g: &mut Game) -> Result<Output> {
    let room = g.room();
    if g.resource().ends_with("/admin-access") {
        return enabled(g);
    }
    if g.resource().ends_with("/active-character") {
        return active(g);
    }
    if g.role(room)?.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can manage players."));
    }
    let output = match g.method() {
        "GET" => {
            let mut stmt=g.db.prepare_cached(&format!("SELECT id,username FROM ({SEATABLE}) a WHERE NOT EXISTS(
                SELECT 1 FROM memberships m WHERE m.room_id=? AND m.account_id=a.id) ORDER BY a.username"))?;
            let accounts = stmt
                .query_map([room], |r| {
                    Ok(json!({"id":r.get::<_,i64>(0)?,"username":r.get::<_,String>(1)?}))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            return Ok(Output::ok(json!({"accounts":accounts})));
        }
        "POST" => {
            let account = g.body()["accountId"]
                .as_i64()
                .filter(|id| *id > 0)
                .ok_or_else(|| bad("Choose a valid player account."))?;
            let name =
                g.db.query_row(&format!("{SEATABLE} AND a.id=?"), [account], |r| {
                    r.get::<_, String>(1)
                })
                .optional()?
                .ok_or_else(|| missing("Account not found."))?;
            let tx = rusqlite::Transaction::new_unchecked(
                g.db,
                rusqlite::TransactionBehavior::Immediate,
            )?;
            characters::reservations::admit(g, room, account)?;
            if g.db.execute("INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'player') ON CONFLICT DO NOTHING",[room,account])?==0{
                return Err(reject(409,"That account is already a member."));
            }
            tx.commit()?;
            Output::json(
                201,
                json!({"member":{"accountId":account,"username":name,"role":"player"}}),
            )
        }
        "DELETE" => {
            if g.db.execute(
                "DELETE FROM memberships WHERE room_id=? AND account_id=? AND role='player'",
                [room, g.id("accountId")],
            )? == 0
            {
                return Err(missing("Player membership not found."));
            }
            Output::empty(204)
        }
        _ => return Err(missing("Not found.")),
    };
    refresh(g, room, true)?;
    Ok(output)
}
fn active(g: &mut Game) -> Result<Output> {
    g.member()?;
    let room = g.room();
    let id = match g.body().get("characterId") {
        Some(Value::Null) => None,
        Some(v) if v.as_i64().is_some_and(|n| n > 0) => v.as_i64(),
        _ => return Err(bad("Choose a valid character.")),
    };
    let tx =
        rusqlite::Transaction::new_unchecked(g.r.db, rusqlite::TransactionBehavior::Immediate)?;
    if let Some(id) = id {
        let row=g.db.query_row(&format!("WITH links AS ({LINKS}) SELECT c.system,c.sheet_json,c.rule_context_json,c.creation_json
             FROM characters c JOIN rooms r ON r.id=? WHERE c.id=? AND c.owner_account_id=? AND c.system=r.system AND
             (COALESCE(c.pool_room_id,c.origin_room_id)=r.id OR
               (c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND EXISTS(SELECT 1 FROM links WHERE character_id=c.id AND room_id=r.id)) OR
               (r.show_other_room_characters=1 AND EXISTS(SELECT 1 FROM links l JOIN rooms active ON active.id=l.room_id WHERE l.character_id=c.id AND active.archived=0)))"),
             [room,id,g.user.id],|r|Ok(json!({"id":id,"system":r.get::<_,String>(0)?,"sheet_json":r.get::<_,String>(1)?,"rule_context_json":r.get::<_,Option<String>>(2)?,"creation_json":r.get::<_,Option<String>>(3)?})))
             .optional()?.ok_or_else(||reject(403,"You can only activate one of your own compatible characters."))?;
        let world = characters::World::new(g)?;
        let link = links::read(g.db, id)?.unwrap_or_default();
        if characters::reservations::field(&world.def).is_some() {
            characters::reservations::verify(g, &world, room, id, &world.sheet(g, &row, &link)?)?;
        }
        if let Some(reason) = world.admission(&row, &link) {
            return Err(reject(409, reason));
        }
    }
    g.db.execute(
        "UPDATE memberships SET active_character_id=? WHERE room_id=? AND account_id=?",
        params![id, room, g.user.id],
    )?;
    tx.commit()?;
    g.send("room", room, json!(ServerEvent::CharactersUpdated));
    refresh(g, room, false)?;
    Ok(Output::ok(json!({"activeCharacterId":id})))
}
