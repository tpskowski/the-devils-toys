//! A PC created by a campaign can subsequently belong to a player. Even
//! 'replace' may not reset that person's sheet when a campaign is updated.
use super::*;
use anyhow::ensure;
use devils_rules::composition::{character, sheets};

fn prepare(world: &World, pc: &Value, context: &Value) -> Result<(Value, Value)> {
    let rules = character::resolve_sheet(&world.def, &world.state, &pc["sheet"], context)?;
    let definition = &rules["sheetDefinition"];
    let mut sheet = sheets::defaults(definition);
    sheet
        .as_object_mut()
        .context("Missing sheet")?
        .extend(pc["sheet"].as_object().context("Missing sheet")?.clone());
    devils_rules::dcc::inventory::initialize(&mut sheet, &world.def["dccAdvancement"])?;
    let missing = api::strings(&rules["missingModules"]);
    ensure!(
        missing.is_empty(),
        "requires unavailable modules: {}",
        missing.join(", ")
    );
    sheets::imported(definition, &sheet)?;
    Ok((rules, sheet))
}
fn keys(sheet: &Value) -> HashSet<&str> {
    sheets::fields(sheet)
        .chain(list(&sheet["lists"]))
        .map(|v| text(&v["key"]))
        .collect()
}
impl Campaign {
    pub(in crate::game::campaign) fn character_paths(
        &self,
        g: &Game,
    ) -> Result<HashMap<String, String>> {
        let mut stmt=g.db.prepare("SELECT e.path,e.source_digest FROM room_import_entries e JOIN room_imports i ON i.id=e.import_id JOIN characters pc ON pc.id=e.row_id AND pc.origin_room_id=i.room_id WHERE i.room_id=? AND i.campaign_id=? AND e.kind='characters'")?;
        Ok(stmt
            .query_map(params![g.room(), self.id()], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?)
    }
    pub(in crate::game::campaign) fn check_characters(
        &self,
        g: &mut Game,
        original: &Value,
    ) -> Result<()> {
        if self.characters.is_empty() || self.room["systemConfiguration"].is_object() {
            return Ok(());
        }
        let held = self.character_paths(g)?;
        let world = World::new(g)?;
        let context = world.fresh()?;
        let rules = &world.def["composition"];
        let mut declared = keys(&world.def["characterSheet"]);
        for source in list(&rules["bases"]).iter().chain(list(&rules["modules"])) {
            declared.extend(keys(&source["characterSheet"]))
        }
        for variant in list(&rules["mechanicVariants"]) {
            let sheet = &variant["characterSheet"];
            declared.extend(sheets::fields(sheet).map(|v| text(&v["key"])));
            declared.extend(
                list(&sheet["fields"])
                    .iter()
                    .map(|v| text(&v["field"]["key"])),
            )
        }
        for pc in &self.characters {
            let path = text(&pc["path"]);
            if held.contains_key(path) {
                continue;
            }
            if original.is_object() && original["base"] != context["profile"] {
                return Err(bad(format!(
                    "{path}: this character uses the {} base, which does not match this room.",
                    text(&original["base"])
                )));
            }
            let (prepared, _) =
                prepare(&world, pc, &context).map_err(|e| bad(format!("{path}: {e}")))?;
            let available = keys(&prepared["sheetDefinition"]);
            let missing = pc["sheet"]
                .as_object()
                .into_iter()
                .flat_map(|map| map.keys())
                .map(String::as_str)
                .filter(|k| declared.contains(k) && !available.contains(k))
                .collect::<Vec<_>>();
            if !missing.is_empty() {
                return Err(bad(format!(
                    "{path}: this room's rules don't provide {}.",
                    missing.join(", ")
                )));
            }
        }
        Ok(())
    }
}
impl Writer {
    pub(super) fn characters(&mut self, g: &Game, c: &Campaign, world: &World) -> Result<()> {
        if c.characters.is_empty() {
            return Ok(());
        }
        let held = c.character_paths(g)?;
        let context = world.fresh()?;
        let counts = &mut self.report.characters;
        for pc in &c.characters {
            let path = text(&pc["path"]);
            let name = text(&pc["name"]);
            let source = digest(&[name, &wire::compact(&pc["sheet"])]);
            if let Some(previous) = held.get(path) {
                self.ledger.keep("characters", path);
                if previous == &source {
                    counts.unchanged += 1
                } else {
                    counts.skipped += 1;
                    self.report.skipped.push(format!(
                        "{path}: kept the previously imported player character."
                    ))
                }
                continue;
            }
            let (rules, mut sheet) =
                prepare(world, pc, &context).map_err(|e| bad(format!("{path}: {e}")))?;
            crate::game::characters::reservations::initial(
                g,
                world,
                g.room(),
                &mut sheet,
                &pc["sheet"],
            )?;
            g.db.execute("INSERT INTO characters(system,pool_room_id,origin_room_id,created_by,name,sheet_json,rule_context_json) VALUES(?,?,?,?,?,?,?)",
 params![text(&world.def["id"]),g.room(),g.room(),g.user.id,name,wire::compact(&sheet),rules.get("context").filter(|v|!v.is_null()).map(wire::compact)])?;
            self.ledger.record(
                "characters",
                path,
                g.db.last_insert_rowid(),
                &source,
                &source,
            );
            counts.added += 1;
        }
        Ok(())
    }
}
