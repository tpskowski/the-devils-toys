use super::*;
use devils_rules::{
    composition::character,
    creation::{ledger, ratings},
    warnings,
};
use percent_encoding::utf8_percent_encode;
use sha2::{Digest, Sha256};

pub(super) fn stale(d: &Value, row: &Value, input: &Value, revision: &str) -> bool {
    ((row["system"] == "boy-problems" || reservations::packet(d).is_some())
        && (row["creation_json"].as_str().is_none_or(str::is_empty)
            || input["revision"].as_str().is_none_or(str::is_empty)))
        || input.get("revision").is_some_and(|v| v != revision)
}
pub(in crate::game) fn revision(row: &Value) -> String {
    let key = json!([
        row["id"],
        row["name"],
        row["sheet_json"],
        row["creation_json"],
        row["portrait_stored_name"]
    ]);
    format!("{:x}", Sha256::digest(key.to_string().as_bytes()))
}
pub(in crate::game) fn describe(g: &Game, world: &World, row: &Value) -> Result<Value> {
    let mut out = json!({"id":row["id"],"system":row["system"],"ownerAccountId":row["owner_account_id"],"ownerUsername":row["owner_username"],
        "poolRoomId":row["pool_room_id"],"name":row["name"],"portraitFilename":row["portrait_filename"],"portraitUrl":null,"updatedAt":row["updated_at"],"creation":null});
    let who = row["id"].as_i64().context("Missing character ID")?;
    if let Some(name) = row["portrait_stored_name"]
        .as_str()
        .filter(|s| !s.is_empty())
    {
        out["portraitUrl"] = json!(format!(
            "/api/rooms/{}/characters/{who}/portrait?v={}",
            g.room(),
            utf8_percent_encode(name, media::serve::ENCODE)
        ))
    }
    let link = links::read(g.db, who)?.unwrap_or_default();
    let sheet = world.sheet(g, row, &link)?;
    let rules = world.rules(row, &sheet, &link, None)?;
    if let Some(c) = rules.get("context") {
        out["ruleContext"] = c.clone();
        assign(
            &mut out,
            &api::select(
                &rules,
                &["requiredModules", "sheetDefinition", "lockedResolutions"],
            ),
        )?
    }
    if !link.is_null() {
        let real = link["real_character_id"] == who;
        let keys: Value = serde_json::from_str(
            link["shared_fields_json"]
                .as_str()
                .context("Missing shared keys")?,
        )?;
        out["link"] = json!({"side":if real{"real"}else{"avatar"},"label":link["label"],"counterpartId":if real{&link["avatar_character_id"]}else{&link["real_character_id"]},"sharedFields":keys,"sharedRevision":link["revision"]})
    }
    let d = &world.def;
    let library = &d["portraits"];
    let presentation = &d["characterCreation"]["packetGuide"]["presentation"];
    let (profiles, key) = if library.is_object() {
        (&library["profiles"], library["field"].as_str())
    } else {
        (
            &presentation["profiles"],
            reservations::packet(d).map(|(_, key)| key),
        )
    };
    if let Some(key) = key
        && let Some(profile) = list(profiles).iter().find(|p| p["name"] == sheet[key])
    {
        if profile["mirror"] == true {
            out["portraitPreset"] = json!("mirror");
        } else if let Some(v) = profile.get("portrait") {
            out["portraitPreset"] = v.clone();
        }
    }
    let advancement = &d["dccAdvancement"];
    if !advancement.is_null() {
        let creation = &advancement["creation"];
        let keys = creation["coinValues"]
            .as_object()
            .context("Missing coin values")?
            .keys()
            .collect::<Vec<_>>();
        out["coinUnits"] = json!(keys);
        out["abilityTable"] =
            json!({"order":creation["abilityOrder"],"modifiers":advancement["modifiers"]});
        if let Some(combat) = advancement.get("combat") {
            let class = sheet["class"].as_str().unwrap_or("undefined");
            out["combatTraining"] = combat["classWeapons"]
                .get(class)
                .cloned()
                .unwrap_or_else(|| json!([]));
            if list(&combat["backstabClasses"]).contains(&sheet["class"]) {
                out["backstabWeapons"] = combat["backstabWeapons"].clone()
            }
        }
    }
    let resolved = world.creation()?;
    let creation = resolved.as_ref();
    if creation.is_object() {
        let mut target = group::sheet(row);
        target["$name"] = row["name"].clone();
        let draft = ledger::read(
            &d["characterCreation"],
            row["system"].as_str().unwrap_or_default(),
            &row["creation_json"],
        )
        .unwrap_or_default();
        if draft.is_object() {
            let review = ratings::review(creation, &draft, &target);
            if review.as_object().is_some_and(|o| !o.is_empty()) {
                out["ratingReview"] = review
            }
        }
        if creation["guidedFinish"] == true
            || row["system"] == "boy-problems"
            || reservations::packet(d).is_some()
        {
            out["creationRevision"] = json!(revision(row));
        }
        if creation["guidedFinish"] == true {
            out["creationIssues"] = ratings::issues(creation, &draft, &target);
        }
        out["creation"] = draft;
    }
    out["warnings"] = json!(warnings::for_system(
        &d["warningRules"],
        &sheet,
        row["system"].as_str()
    ));
    out["sheet"] = sheet;
    let mut seats = api::rows(
        g.db,
        "SELECT m.account_id AS accountId,a.username FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.room_id=? AND m.active_character_id=? ORDER BY a.username",
        [g.room(), who],
    )?;
    for s in &mut seats {
        s["displayName"] = json!(roster::display(
            s["username"].as_str().unwrap_or_default(),
            row["name"].as_str()
        ))
    }
    out["activeBy"] = Value::Array(seats);
    Ok(out)
}
/// Share the room/pool rules across reads and writes. Incompatible local
/// characters remain visible by name to their owner, never to bystanders.
pub(super) fn roster(g: &mut Game, world: &World, role: &str) -> Result<Output> {
    let room = g.room();
    let user = g.user.id;
    let d = &world.def;
    if let Some(raw) = g.data["query"].get("reservedFor") {
        return reservations::query(g, world, role, raw);
    }
    let gm = role == "gm";
    let rows=api::rows(g.db,&format!("WITH links AS ({}), scoped AS (
        SELECT c.*,a.username AS owner_username,
        COALESCE(c.pool_room_id,c.origin_room_id)=r.id OR
          (c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND EXISTS(
            SELECT 1 FROM links WHERE character_id=c.id AND room_id=r.id)) AS local,
        r.show_other_room_characters AND EXISTS(
          SELECT 1 FROM links l JOIN rooms home ON home.id=l.room_id WHERE l.character_id=c.id AND home.archived=0) AS visiting,
        EXISTS(SELECT 1 FROM memberships WHERE room_id=r.id AND active_character_id=c.id) AS seated
        FROM characters c JOIN rooms r ON r.system=c.system LEFT JOIN accounts a ON a.id=c.owner_account_id WHERE r.id=?1)
        SELECT * FROM scoped WHERE (local OR visiting) AND
        CASE WHEN ?3 THEN (local OR owner_account_id=?2 OR seated) AND (pool_room_id=?1 OR owner_account_id IN
          (SELECT account_id FROM memberships WHERE room_id=?1))
        ELSE owner_account_id=?2 OR (owner_account_id IS NULL AND pool_room_id=?1) OR seated END
        ORDER BY owner_account_id IS NULL,owner_username,name",roster::LINKS),params![room,user,gm])?;
    let active =
        g.db.query_row(
            "SELECT active_character_id FROM memberships WHERE room_id=? AND account_id=?",
            [room, user],
            |r| r.get::<_, Option<i64>>(0),
        )
        .optional()?
        .flatten();
    let mut characters = vec![];
    let mut unavailable = vec![];
    for row in rows {
        let id = row["id"].as_i64().context("Missing character ID")?;
        let link = links::read(g.db, id)?.unwrap_or_default();
        if let Some(reason) = world.admission(&row, &link) {
            if gm
                || row["owner_account_id"] == user
                || row["owner_account_id"].is_null() && row["pool_room_id"] == room
            {
                unavailable.push(json!({"id":id,"name":row["name"],"reason":reason}))
            }
        } else {
            characters.push(describe(g, world, &row)?)
        }
    }
    let active = active.filter(|id| characters.iter().any(|v| v["id"] == *id));
    let grants = api::rows(
        g.db,
        "SELECT id,character_id AS characterId,milestone,label FROM core_advancement_grants WHERE room_id=? AND result_json IS NULL",
        [room],
    )?;
    let mut out = api::select(d, &["dccAdvancement", "partyLabel"]);
    // The room definition was just resolved by World::new. Use the
    // same revision for the catalogue and for the sheet projection.
    let sys = g
        .registry
        .registered(d["id"].as_str().context("Missing system")?)?;
    out["dccFunnel"] = json!(!funnel::available(world, sys, gm).is_empty());
    let vices = vices(sys);
    if let Some(c) = world.core_creation() {
        out["coreHeroCreation"] = c.clone()
    }
    if world.state.is_object() {
        out["ruleContextChoices"] = world.options()?;
        out["newCharacterContext"] = world.fresh()?;
        out["characterLinkChoices"] = world.state["characterLinks"].clone();
    }
    out["entryCatalogues"] = character::entries(d, &world.state);
    out["sheetDefinition"] = composition::sheet(d, &world.state)?;
    out["itemCatalogue"] = items::overlay(g, d, &world.state)?;
    out["viceCatalogue"] = Value::Array(vices);
    out["coreAdvancements"] = Value::Array(grants);
    out["characters"] = Value::Array(characters);
    out["unavailableCharacters"] = Value::Array(unavailable);
    out["activeCharacterId"] = json!(active);
    out["creationDefinition"] = if d["characterCreation"].is_object() {
        let mut definition = builder::book(g, world, None)?.definition(world.creation()?.as_ref());
        if let Some(labels) = devils_rules::creation::supplements::labels(&world.state["modules"]) {
            definition["specialtyLabels"] = labels;
        }
        definition
    } else {
        Value::Null
    };
    for key in ["nameGenerator", "portraits", "classReservation"] {
        if let Some(v) = d.get(key) {
            out[key] = v.clone();
            if out["creationDefinition"].is_object() {
                out["creationDefinition"][key] = v.clone();
            }
        }
    }
    if let Some(guide) = d["characterCreation"].get("packetGuide") {
        out["creationDefinition"]["packetGuide"] = guide.clone();
    }
    Ok(Output::ok(out))
}

pub(super) fn vices(sys: &System) -> Vec<Value> {
    let d = &sys.definition;
    let mut vices = vec![];
    if let Some(v) = d.get("viceCatalog") {
        let column = v["column"].as_str().unwrap_or("Vice").to_lowercase();
        if let Some(table) = sys.tables.iter().take(sys.first_count).find(|t| {
            t.columns
                .first()
                .is_some_and(|s| s.to_lowercase() == column)
        }) {
            for r in &table.rows {
                let cell = |i: usize| r.cells.get(i).map(String::as_str).unwrap_or_default();
                vices.push(json!(devils_contracts::CharacterVice {
                    name: cell(0).to_owned(),
                    triggers: cell(1).to_owned(),
                    satisfying: cell(2).to_owned(),
                    custom: None
                }));
            }
        }
    }
    vices
}
