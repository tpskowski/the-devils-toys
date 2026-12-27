//! A campaign is a portable copy of prepared content. Build paths first so
//! aliases in playlists, encounters and wiki documents refer to the new files.
//! Pin immutable uploads under the same read transaction as the database rows.
use super::*;
use crate::exports::{Export, Snapshot};
use devils_archives::{Plan, Source};
use sha2::{Digest, Sha256};
mod scenes;
mod wiki;
#[derive(Default)]
struct Book {
    files: Plan,
    media: HashMap<i64, String>,
    npcs: HashMap<i64, (String, Value)>,
    followers: HashMap<i64, String>,
    items: HashMap<String, String>,
    warnings: Vec<String>,
}
pub(super) fn base(name: &str, default: &str) -> String {
    let value = name
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if value.is_empty() {
        default.to_owned()
    } else {
        value
    }
}
#[derive(Default)]
struct Slugs(HashSet<String>);
impl Slugs {
    fn name(&mut self, title: &str, extension: &str) -> String {
        let base = base(title, "untitled");
        let mut slug = base.clone();
        let mut i = 1;
        // A Windows device name in the title must not make the entire archive
        // impossible to import. Use the same suffix as other filename collisions.
        while devils_archives::checked_name(&slug).is_err()
            || !self.0.insert(format!("{slug}{extension}"))
        {
            i += 1;
            slug = format!("{base}-{i}")
        }
        format!("{slug}{extension}")
    }
}
fn available(g: &Game, file: &str) -> bool {
    !file.is_empty()
        && !file.contains(['/', '\\'])
        && g.config
            .paths
            .data(&format!("uploads/{file}"))
            .is_ok_and(|v| v.is_file())
}
impl Book {
    fn put(&mut self, name: impl Into<String>, value: &Value) {
        self.files.insert(
            name.into(),
            Source::Text {
                text: wire::pretty(value),
            },
        );
    }
    fn settings(&mut self, g: &Game, room: &Value, system: &Value) -> Result<String> {
        let mut campaign = base(text(&room["name"]), "campaign");
        campaign.truncate(64);
        let mut group = api::rows(
            g.db,
            "SELECT group_json FROM room_state WHERE room_id=?",
            [g.room()],
        )?
        .first()
        .map(|r| object(&r["group_json"]))
        .unwrap_or_else(|| json!({}));
        let fields = group.as_object_mut().unwrap();
        fields.shift_remove("$director.core.active-chase");
        let private = fields.keys().any(|key| key.starts_with("$director."));
        self.put("manifest.json",&json!({"app":"devils-toys-campaign","bundleVersion":if private{4}else{3},"campaignId":campaign,"name":room["name"],"version":"","system":room["system"],"exportedAt":api::iso_now()?,"licenses":[]}));
        let mut settings = json!({"name":room["name"],"theme":room["theme"],"calendarEnabled":n(&room["calendar_enabled"])!=0,"musicEnabled":n(&room["music_enabled"])!=0,"mapNotationEnabled":n(&room["map_notation_enabled"])!=0,"wikiEnabled":n(&room["wiki_enabled"])!=0});
        if let Some(value) = room["character_wizard_on_entry"].as_i64() {
            settings["characterWizardOnEntry"] = json!(value != 0);
        }
        settings["dice3dEnabled"] = json!(n(&room["dice_3d_enabled"]) != 0);
        settings["dice3dTheme"] = room["dice_3d_theme"].clone();
        let state = composition::current(g.db, system, g.room())?;
        if let Some(config) = state.get("configuration") {
            settings["systemConfiguration"] = config.clone()
        }
        if !fields.is_empty() {
            settings["groupState"] = group
        }
        self.put("room.json", &settings);
        if !text(&room["calendar_json"]).is_empty() {
            self.put("calendar.json", &object(&room["calendar_json"]))
        }
        Ok(campaign)
    }
    fn media(&mut self, g: &Game) -> Result<()> {
        let mut slugs = Slugs::default();
        let mut indexes: HashMap<&str, Vec<Value>> = HashMap::new();
        for r in api::rows(
            g.db,
            "SELECT id,COALESCE(category,kind) AS kind,filename,display_name,stored_name,mime_type,artist,title,album FROM media WHERE room_id=? ORDER BY id",
            [g.room()],
        )? {
            let folder = match text(&r["kind"]) {
                "map" => "maps",
                "scene" => "scenes",
                "reference" => "references",
                "audio" => "audio",
                _ => continue,
            };
            let upload = text(&r["stored_name"]);
            if !available(g, upload) {
                continue;
            }
            let filename = text(&r["filename"]);
            let name = text(&r["display_name"]).trim();
            let name = if name.is_empty() {
                filename
                    .rsplit_once('.')
                    .filter(|(_, suffix)| !suffix.is_empty())
                    .map_or(filename, |(stem, _)| stem)
            } else {
                name
            };
            let suffix = ext(filename).to_lowercase();
            let file = slugs.name(
                name,
                if suffix.is_empty() {
                    ext(upload)
                } else {
                    &suffix
                },
            );
            let path = format!("{folder}/{file}");
            self.files.insert(
                path.clone(),
                Source::Upload {
                    upload: upload.to_owned(),
                    stored: r["mime_type"] != "text/markdown",
                },
            );
            self.media.insert(n(&r["id"]), path);
            let mut entry = json!({"file":file,"name":name});
            for k in ["artist", "title", "album"] {
                if !text(&r[k]).is_empty() {
                    entry[k] = r[k].clone()
                }
            }
            indexes.entry(folder).or_default().push(entry)
        }
        for (folder, entries) in indexes {
            self.put(format!("{folder}/index.json"), &json!({"files":entries}))
        }
        let mut playlists = Slugs::default();
        for r in api::rows(
            g.db,
            "SELECT id,name,sort_order FROM room_playlists WHERE room_id=? ORDER BY sort_order,id",
            [g.room()],
        )? {
            let tracks = api::rows(
                g.db,
                "SELECT media_id FROM room_playlist_tracks WHERE playlist_id=? ORDER BY sort_order",
                [n(&r["id"])],
            )?
            .iter()
            .filter_map(|v| self.media.get(&n(&v["media_id"])))
            .collect::<Vec<_>>();
            let file = playlists.name(text(&r["name"]), ".json");
            self.put(
                format!("playlists/{file}"),
                &json!({"name":r["name"],"sortOrder":r["sort_order"],"tracks":tracks}),
            )
        }
        Ok(())
    }
    fn catalogues(&mut self, g: &Game) -> Result<()> {
        let mut added = vec![];
        for row in api::rows(
            g.db,
            "SELECT item_id,list_key,item_json FROM room_items WHERE room_id=? ORDER BY list_key,id",
            [g.room()],
        )? {
            let item = object(&row["item_json"]);
            if !item["name"].is_string() {
                continue;
            }
            let id = text(&row["item_id"]);
            let key = format!(
                "item-{}",
                &format!("{:x}", Sha256::digest(id.as_bytes()))[..20]
            );
            self.items
                .insert(id.into(), format!("items/index.json#{key}"));
            let mut entry = json!({"key":key,"listKey":row["list_key"],"name":item["name"]});
            for k in ["spec", "detail", "cost", "requires", "category"] {
                if k == "requires" && item.get(k).is_none() {
                    continue;
                }
                entry[k] = if item[k].is_null() && k != "requires" {
                    json!("")
                } else {
                    item[k].clone()
                }
            }
            added.push(entry)
        }
        let retired = api::rows(
            g.db,
            "SELECT item_id FROM room_retired_items WHERE room_id=?",
            [g.room()],
        )?
        .into_iter()
        .map(|mut v| v["item_id"].take())
        .filter(|id| !text(id).starts_with("room:"))
        .collect::<Vec<_>>();
        if !added.is_empty() || !retired.is_empty() {
            self.put(
                "items/index.json",
                &json!({"added":added,"retired":retired}),
            )
        }
        let mut slugs = Slugs::default();
        for key in api::rows(
            g.db,
            "SELECT DISTINCT e.row_id FROM room_import_entries e JOIN room_imports i ON i.id=e.import_id WHERE i.room_id=? AND e.kind='tables'",
            [g.room()],
        )? {
            let Some(row) = api::rows(
                g.db,
                "SELECT name,markdown,tags_json FROM table_sets WHERE id=?",
                [n(&key["row_id"])],
            )?
            .pop() else {
                continue;
            };
            let mut tables = devils_rules::tables::parse(text(&row["markdown"]), &[]);
            if tables.is_empty() {
                continue;
            }
            for t in &mut tables {
                t.source = None;
                t.classification = None;
                t.requires = None
            }
            let file = slugs.name(text(&row["name"]), ".json");
            let tags =
                api::strings(&serde_json::from_str(text(&row["tags_json"])).unwrap_or_default());
            self.put(
                format!("tables/{file}"),
                &json!({"formatVersion":1,"setName":row["name"],"tags":tags,"tables":tables}),
            )
        }
        Ok(())
    }
}
pub(super) fn download(g: &mut Game) -> Result<Output> {
    let tx = g.r.db.unchecked_transaction()?;
    let room = api::rows(g.db, "SELECT * FROM rooms WHERE id=?", [g.room()])?
        .pop()
        .ok_or_else(|| missing("Room not found."))?;
    let system = g
        .systems()?
        .iter()
        .find(|v| v.id == room["system"])
        .map(|v| v.definition.clone())
        .unwrap_or_default();
    let mut book = Book::default();
    let name = book.settings(g, &room, &system)?;
    book.media(g)?;
    book.people(g)?;
    book.encounters(g, &system)?;
    book.catalogues(g)?;
    book.wiki(g)?;
    let snapshot = Snapshot::pin(
        &g.r,
        Export {
            files: book.files,
            room_id: g.room(),
        },
    )?;
    tx.commit()?;
    for warning in book.warnings {
        g.config.log(
            "warn",
            "Campaign export warning",
            json!({"room":g.room(),"warning":warning}),
        )
    }
    let mut out = Output::empty(200)
        .header("content-type", "application/zip")
        .header(
            "content-disposition",
            format!("attachment; filename=\"{name}.devilcampaign.zip\""),
        );
    out.snapshot = Some(snapshot);
    Ok(out)
}
