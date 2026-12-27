//! Read campaign formats 1 through 4. The new-room and existing-room entry
//! points both pass through this reader. Resolution against an installed book
//! or a particular room belongs to the authenticated application thread.
use super::*;
use anyhow::ensure;
pub(crate) mod author;
mod inventory;
pub use inventory::{Caps, Inventory, Source};
mod media;
mod schema;
mod wiki;
pub use media::Proof;

#[derive(Default)]
pub struct Campaign {
    pub manifest: Value,
    pub guessed: Vec<String>,
    pub overview: String,
    pub room: Value,
    pub media: Vec<Value>,
    pub playlists: Vec<Value>,
    pub characters: Vec<Value>,
    pub npcs: Vec<Value>,
    pub encounters: Vec<Value>,
    pub tables: Vec<Value>,
    pub added: Vec<Value>,
    pub retired: Vec<String>,
    pub pages: Vec<Value>,
    pub folders: Vec<Value>,
    pub hirelings: Vec<Value>,
    pub assets: Vec<Value>,
    pub obligations: Vec<Value>,
    pub calendar: Option<Value>,
    pub warnings: Vec<String>,
}
pub fn table_warning(count: usize) -> String {
    format!(
        "{count} table set{} would be added to this server's table catalogue, which every room can read.",
        if count == 1 { "" } else { "s" }
    )
}
fn fallback(archive: &str) -> String {
    let mut name = archive.rsplit(['\\', '/']).next().unwrap_or_default();
    for suffix in [".zip", ".devilcampaign"] {
        if name.to_ascii_lowercase().ends_with(suffix) {
            name = &name[..name.len() - suffix.len()]
        }
    }
    name = name.trim();
    if name.is_empty() {
        "Untitled campaign".into()
    } else {
        name.into()
    }
}
fn display(name: &str) -> String {
    use std::sync::LazyLock;
    static SEPARATORS: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new("[-_]+").unwrap());
    let stem = name
        .rsplit_once('.')
        .filter(|(_, s)| !s.is_empty())
        .map_or(name, |(stem, _)| stem);
    let value = SEPARATORS.replace_all(stem, " ");
    if value.trim().is_empty() {
        name.into()
    } else {
        value.trim().into()
    }
}
impl Source {
    fn records(&self, kind: &str, what: &str) -> Result<Vec<Value>> {
        self.files(kind)
            .into_iter()
            .filter(|f| ext(f).eq_ignore_ascii_case(".json"))
            .map(|file| {
                let path = format!("{kind}/{file}");
                let mut row = self.json(&path, kind, what)?;
                row["path"] = json!(path);
                Ok(row)
            })
            .collect()
    }
    pub fn campaign(&self, archive_name: &str) -> Result<Campaign> {
        let mut c = Campaign::default();
        if self.has("manifest.json") {
            c.manifest = self.json("manifest.json", "manifest", "the campaign")?;
            let version = n(&c.manifest["bundleVersion"]);
            ensure!(
                version <= 4,
                "That campaign was written by a newer version ({version}). Update this application first."
            );
        } else {
            let name = fallback(archive_name);
            let mut id = export::base(&name, "campaign");
            id.truncate(64);
            c.manifest = json!({"app":"devils-toys-campaign","bundleVersion":4,"campaignId":id,"name":name,"version":"","system":"*","exportedAt":"","licenses":[]});
            c.guessed.push(format!("This bundle carries no manifest.json, so it is called \"{name}\" after the file it arrived in."));
            c.guessed
                .push("It names no game system, so it is treated as one that needs none.".into());
        }
        c.room = if self.has("room.json") {
            self.json("room.json", "room", "the room")?
        } else {
            json!({})
        };
        let version = n(&c.manifest["bundleVersion"]);
        if let Some(group) = c.room["groupState"].as_object() {
            ensure!(
                version >= 4 || !group.keys().any(|k| k.starts_with("$director.")),
                "Director group values require campaign bundleVersion 4. Older readers would expose them as shared data."
            );
            ensure!(
                version >= 3,
                "room.json groupState requires campaign bundleVersion 3."
            );
            ensure!(
                c.manifest["system"] != "*",
                "A campaign with groupState must name its game system in manifest.json."
            );
        }
        if c.room.get("systemConfiguration").is_some() {
            ensure!(
                version >= 3,
                "room.json systemConfiguration requires campaign bundleVersion 3."
            );
            ensure!(
                c.manifest["system"] != "*",
                "A campaign with systemConfiguration must name its game system in manifest.json."
            );
        }
        self.media(&mut c)?;
        c.characters = self.records("characters", "the player character")?;
        c.npcs = self.records("npcs", "the NPC")?;
        c.hirelings = self.records("hirelings", "the hireling")?;
        c.assets = self.records("assets", "the group asset")?;
        self.portraits("hirelings", &mut c.hirelings, &mut c.warnings)?;
        self.portraits("assets", &mut c.assets, &mut c.warnings)?;
        c.obligations = self.records("obligations", "the obligation")?;
        c.encounters = self.records("encounters", "the encounter")?;
        c.resolve_encounters()?;
        for name in self.files("tables") {
            let path = format!("tables/{name}");
            let json = self.read(&path)?;
            let table = self.parse(&path, "tables", "the table set", &json)?;
            let name = table["setName"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| display(name));
            c.tables
                .push(json!({"path":path,"name":name,"tags":table["tags"],"json":json}));
        }
        if !c.tables.is_empty() {
            c.warnings.push(table_warning(c.tables.len()))
        }
        if self.has("items/index.json") {
            let mut items = self.json("items/index.json", "items", "the item list")?;
            c.added = serde_json::from_value(items["added"].take())?;
            c.retired = api::strings(&items["retired"]);
            let mut keys = HashSet::new();
            for key in c.added.iter().filter_map(|v| v["key"].as_str()) {
                ensure!(
                    keys.insert(key),
                    "The campaign's items/index.json uses a room-item key twice."
                )
            }
        }
        for name in self.files("items") {
            c.warnings.push(format!(
                "items/{name} is not read — a campaign's gear is listed in items/index.json."
            ))
        }
        self.wiki(&mut c)?;
        if self.has("calendar.json") {
            c.calendar = Some(self.json("calendar.json", "calendar", "the calendar")?)
        }
        if self.has("campaign.md") {
            c.overview = self.read("campaign.md")?
        }
        Ok(c)
    }
}

impl Campaign {
    pub fn id(&self) -> &str {
        text(&self.manifest["campaignId"])
    }
    pub fn name(&self) -> &str {
        text(&self.manifest["name"])
    }
    pub fn system(&self) -> &str {
        text(&self.manifest["system"])
    }
    pub fn themes(&mut self, g: &Game) -> Result<()> {
        match text(&self.room["theme"]) {
            "heroic" => self.room["theme"] = json!("used"),
            "digital" => self.room["theme"] = json!("grim"),
            _ => {}
        }
        if matches!(
            text(&self.room["dice3dTheme"]),
            "heroic" | "digital" | "midnight-gold" | "sea-glass"
        ) {
            self.room["dice3dTheme"] = json!("room")
        }
        let mut missing = vec![];
        for (field, dice, prefix) in [("theme", false, ""), ("dice3dTheme", true, "dice ")] {
            let Some(id) = self.room[field].as_str() else {
                continue;
            };
            if (dice && id == "room") || (!dice && id.is_empty()) {
                continue;
            }
            if let Err(e) = rooms::check_theme(g.db, &self.room[field], dice) {
                if !api::is_rejection(&e) {
                    return Err(e);
                }
                missing.push(format!("room.json names the {prefix}theme \"{id}\", which this server does not have. The room keeps its own."));
                self.room.as_object_mut().unwrap().shift_remove(field);
            }
        }
        self.warnings.splice(..0, missing);
        Ok(())
    }
    fn resolve_encounters(&self) -> Result<()> {
        let maps = self
            .media
            .iter()
            .filter(|r| matches!(text(&r["folder"]), "maps" | "scenes"))
            .map(|r| text(&r["path"]))
            .collect::<HashSet<_>>();
        let paths = |rows: &[Value]| {
            rows.iter()
                .map(|r| text(&r["path"]).to_owned())
                .collect::<HashSet<_>>()
        };
        let npcs = paths(&self.npcs);
        let party = paths(&self.hirelings);
        for e in &self.encounters {
            let path = text(&e["path"]);
            if let Some(m) = e["map"].as_str() {
                ensure!(
                    maps.contains(m),
                    "The campaign's {path} names \"{m}\", which the bundle does not contain as a map or a scene."
                )
            }
            for r in list(&e["combatants"]) {
                let npc = r["npc"].is_string();
                ensure!(
                    npc != r["hireling"].is_string(),
                    "The campaign's {path} names a combatant that is neither one NPC nor one hireling."
                );
                ensure!(
                    npc || (!r["statblockOverrides"].is_object()
                        && !r["statblockText"].is_object()),
                    "The campaign's {path} names statblock overrides for a combatant that is not an NPC."
                );
                let (id, known) = if npc {
                    (text(&r["npc"]), &npcs)
                } else {
                    (text(&r["hireling"]), &party)
                };
                ensure!(
                    known.contains(id),
                    "The campaign's {path} names \"{id}\", which the bundle does not contain."
                );
                if let Some(zone) = r["zone"].as_str() {
                    ensure!(
                        list(&e["zones"]).contains(&r["zone"]),
                        "The campaign's {path} names the zone \"{zone}\", which it does not declare."
                    )
                }
            }
        }
        Ok(())
    }
}
