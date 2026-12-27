//! One transaction includes the membership for a newly created room, data,
//! configuration and import ledger. Files are pinned in the upload journal.
//! A failed import leaves the original stage intact and sends no events.
use super::*;
use storage::Storage;

mod encounters;
mod gear;
mod group_rows;
mod media;
mod npcs;
mod people;
mod settings;
mod tables;
mod wiki_pages;

#[derive(Default, serde::Serialize)]
struct Tally {
    added: usize,
    replaced: usize,
    skipped: usize,
    unchanged: usize,
}
impl Tally {
    fn changed(&self) -> bool {
        self.added + self.replaced > 0
    }
    fn write(&mut self, replace: bool) {
        if replace {
            self.replaced += 1
        } else {
            self.added += 1
        }
    }
}
#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    media: Tally,
    playlists: Tally,
    characters: Tally,
    npcs: Tally,
    encounters: Tally,
    tables: Tally,
    items: Tally,
    group: Tally,
    wiki: Tally,
    wiki_folders_added: usize,
    room: Vec<String>,
    bytes: i64,
    skipped: Vec<String>,
    #[serde(skip)]
    invalidate: Vec<i64>,
}
#[derive(Default)]
struct Writer {
    ledger: Ledger,
    report: Report,
    media: HashMap<String, i64>,
    npcs: HashMap<String, i64>,
    hirelings: HashMap<String, i64>,
    items: HashMap<String, String>,
}
const BOOKS: &str = "required book configuration applied";
const GROUP: &str = "shared group sheet taken from the campaign";
impl Report {
    fn clear(&self, g: &Game) {
        for &id in &self.invalidate {
            crate::thumbnails::clear(&g.config.paths, id)
        }
    }
    fn notify(&self, g: &Game) {
        let rules = self.room.iter().any(|v| v == BOOKS);
        for (send, name) in [
            (true, ServerEvent::MediaUpdated),
            (self.playlists.changed(), ServerEvent::AudioUpdated),
            (self.npcs.changed(), ServerEvent::NpcsUpdated),
            (
                self.wiki.changed() || self.wiki_folders_added > 0,
                ServerEvent::WikiUpdated,
            ),
            (!self.room.is_empty(), ServerEvent::RoomUpdated),
            (
                rules || self.characters.added > 0,
                ServerEvent::CharactersUpdated,
            ),
            (
                rules || self.group.changed() || self.room.iter().any(|v| v == GROUP),
                ServerEvent::GroupUpdated,
            ),
        ] {
            if send {
                g.send("room", g.room(), json!(name))
            }
        }
    }
}

fn write(g: &mut Game, job: &Job, choice: &Choice, files: &mut uploads::Batch) -> Result<Report> {
    let c = &job.campaign;
    let mut world = World::new(g)?;
    let book = c.plan(&world)?;
    let mut w = Writer {
        ledger: Ledger::read(g.db, g.room(), c)?,
        ..Default::default()
    };
    let storage = Storage::plan(g, job, &w.ledger, &book.page)?;
    w.report.bytes = storage.bytes(choice.policy);
    for row in &c.media {
        let key = text(&row["path"]);
        let check = job.proofs.get(key).context("Missing media proof")?;
        if !check.valid {
            return Err(bad(format!(
                "The campaign's \"{key}\" does not contain the {} its name says it does.",
                check.mime
            )));
        }
    }
    if w.report.bytes > 0 && w.report.bytes > uploads::remaining(&g.r)? {
        return Err(bad(
            "This campaign would take the server past its upload-storage allowance.",
        ));
    }
    book.write(g)?;
    if book.changed {
        w.report.room.push(BOOKS.into())
    }
    world.state = book.state;
    w.media(g, job, files, &storage, choice.policy)?;
    w.characters(g, c, &world)?;
    w.playlists(g, c, choice.policy)?;
    w.npcs(g, c, &world, choice.policy)?;
    w.gear(g, c, &world, choice.policy)?;
    w.group(g, job, files, &storage)?;
    w.report.wiki_folders_added = w.wiki(g, c)?;
    w.encounters(g, c, &world)?;
    w.tables(g, c, choice.policy)?;
    if choice.settings {
        w.settings(g, c)?
    }
    w.ledger.commit(g, c, choice.selection.is_some())?;
    Ok(w.report)
}
fn request<'a>(g: &Game<'a>) -> Request<'a> {
    Request {
        db: g.r.db,
        config: g.r.config,
        data: g.r.data,
    }
}
pub(super) fn existing(g: &mut Game, job: &mut Job, choice: &Choice) -> Result<Output> {
    job.campaign.titles(g)?;
    let mut hidden = false;
    let result = uploads::edit(&request(g), |files| {
        let value = write(g, job, choice, files)?;
        hidden = true;
        consume::hide(&g.config.paths, g.db, job.stage.token())?;
        Ok(value)
    });
    if hidden && consume::settle(&g.config.paths, g.db, job.stage.token()).is_err() {
        g.config.log(
            "warn",
            "Campaign cleanup deferred until restart",
            Value::Null,
        );
    }
    let result = result?;
    result.clear(g);
    result.notify(g);
    let mut body = serde_json::to_value(&result)?;
    body["campaign"] = json!(job.campaign.name());
    Ok(Output::ok(body))
}
pub(super) fn new_room(g: &mut Game, job: &mut Job) -> Result<Output> {
    job.campaign.titles(g)?;
    let campaign = &job.campaign;
    let wanted = campaign.system();
    let system = if wanted == "*" {
        text(&g.r.data["body"]["system"]).trim()
    } else {
        wanted
    };
    if system.is_empty() {
        return Err(bad(format!(
            "{} names no game system, so choose which system the new room runs.",
            campaign.name()
        )));
    }
    let Some(found) = g.systems()?.iter().find(|v| v.id == system) else {
        return Err(reject(
            409,
            format!(
                "{} needs the \"{system}\" system, which this server has not got.",
                campaign.name()
            ),
        ));
    };
    let def = found.definition.clone();
    if found.retired {
        return Err(reject(
            409,
            format!(
                "{} is retired and cannot take new rooms.",
                text(&def["name"])
            ),
        ));
    }
    let room = &campaign.room;
    let name = api::clip(room["name"].as_str().unwrap_or_else(|| campaign.name()), 80);
    let asked = room.get("theme").unwrap_or(&def["defaultTheme"]);
    let theme = if rooms::check_theme(g.db, asked, false).is_ok() {
        text(asked)
    } else {
        "grim"
    };
    let config = campaign.incoming(&def)?;
    let choice = Choice::read(g)?;
    let (room_id, result) = uploads::edit(&request(g), |files| {
        let (id, _) =
            rooms::insert_in_transaction(g.db, &name, system, theme, g.user.id, &config, None)?;
        let mut data = g.data.clone();
        data["params"]["roomId"] = json!(id.to_string());
        let r = Request {
            config: g.r.config,
            db: g.r.db,
            data: &data,
        };
        let mut here = Game {
            r,
            user: g.user.clone(),
            registry: g.registry,
            engine: g.engine,
            preview: None,
        };
        Ok((id, write(&mut here, job, &choice, files)?))
    })?;
    result.clear(g);
    let mut result = json!({"room":{
 "id":room_id,"name":name,"system":system,"systemName":def["name"],"theme":theme,"role":"gm","archived":false,
 "calendarEnabled":campaign.calendar.is_some(),"mapNotationEnabled":room["mapNotationEnabled"]==true,"musicEnabled":room["musicEnabled"]==true,
 "dice3dEnabled":room["dice3dEnabled"]!=false,"dice3dTheme":room["dice3dTheme"].as_str().unwrap_or("room")
 },"campaign":campaign.name(),"imported":result});
    if let Some(wizard) =
        crate::registry::character_wizard(&def, room["characterWizardOnEntry"].as_bool())
    {
        result["room"]["characterWizardOnEntry"] = json!(wizard);
    }
    Ok(Output::json(201, result))
}
