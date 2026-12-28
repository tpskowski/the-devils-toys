//! Public wire shapes shared by the server, editor and browser type generator.
//! Serde owns the field names and omissions. Storage-only fields never appear
//! in a response struct. See schema for requests and installed documents.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use ts_rs::TS;

pub mod books;
pub mod schema;
pub use books::*;
pub mod events;
pub mod matching;
pub mod media;
pub mod rolls;
pub use events::*;
pub use matching::*;
pub use media::*;
pub use rolls::*;

macro_rules! symbols {
    ( $name:ident { $( $variant:ident = $key:literal ),+ $(,)? } ) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
        pub enum $name {
            $(#[serde(rename=$key)] $variant),+
        }
        impl $name {
            pub const NAMES:&'static [&'static str]=&[$($key),+];
            pub const fn as_str(self)->&'static str {
                match self {$(Self::$variant=>$key),+}
            }
            pub fn parse(value:&str)->Option<Self>{
                match value {$($key=>Some(Self::$variant),)+ _=>None}
            }
        }
    };
}
pub(crate) use symbols;

symbols!(AccountRole{ Admin="admin", Gm="gm", Player="player" });
symbols!(RoomRole{ Gm="gm", Player="player" });
symbols!(RoomConfigAccess{ Gm="gm", Admin="admin" });
symbols!(RoomConfigToggle{Calendar="calendarEnabled",Music="musicEnabled",Wiki="wikiEnabled"});
symbols!(RoomConfigSectionId{
    Books="books", Cleanup="module-cleanup", Library="library",Wiki="wiki",Npcs="npcs",Items="items",Calendar="calendar",
    Playlists="playlists",Hirelings="hirelings",Assets="assets",Campaign="campaign"
});
symbols!(SystemRuleFeature{
    Tags="tags", MissionHeat="core-mission-heat", PlanB="core-plan-b", CombatRolls="core-combat-rolls"
});
impl SystemRuleFeature {
    /// Legacy CORE systems predate configurable switches. Tags require an explicit declaration.
    pub const fn when_undeclared(self) -> bool {
        match self {
            Self::Tags => false,
            Self::MissionHeat | Self::PlanB | Self::CombatRolls => true,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(optional_fields)]
pub struct SystemOptionalRule {
    /// Stable key for this room setting, unique within the system.
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    pub feature: SystemRuleFeature,
    /// A room follows the current default until it records its own setting.
    pub default: bool,
    /// Required rules are always enabled and have no switch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    /// Heading used by the reference link in the book.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
}
impl SystemOptionalRule {
    pub fn enabled(&self, setting: Option<bool>) -> bool {
        self.required.unwrap_or(false) || setting.unwrap_or(self.default)
    }
}
symbols!(HelpGuideId{Player="player", Gm="gm", Admin="admin", Tables="tables"});
symbols!(NpcStatblockParser{Inline="inline",Labelled="labelled"});
symbols!(SavePosition{Normal="normal",Advantage="advantage",Disadvantage="disadvantage"});
symbols!(InitiativeModel{None="none",Side="side",Individual="individual",Cards="cards"});
symbols!(CharacterFieldKind{Text="text",Number="number",Checkbox="checkbox",Textarea="textarea",Entries="entries",Vices="vices"});

pub const MAINTENANCE_MESSAGE_LIMIT: usize = 500;
pub const DEFAULT_MAINTENANCE_MESSAGE: &str =
    "The server is temporarily unavailable for maintenance.";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceState {
    pub enabled: bool,
    pub message: String,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceStatus {
    #[serde(flatten)]
    pub state: MaintenanceState,
    pub is_admin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrivateRollClearPreview {
    pub room_id: i64,
    pub room_name: String,
    pub private_count: i64,
    pub invisible_count: i64,
    pub last_id: i64,
}

pub const THEMES: &[&str] = &[
    "used",
    "grim",
    "shinji",
    "production-type",
    "roanapur-1995",
    "chinese-cigarettes",
    "classic-dungeons",
    "christmas-town",
    "paper",
    "jacaranda",
];
pub const TABLE_TAGS: &[&str] = &[
    "fantasy",
    "scifi",
    "cyberpunk",
    "real-world",
    "character-building",
    "world-building",
    "random-encounter",
    "names",
    "gear",
    "loot",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Account {
    pub id: i64,
    pub username: String,
    pub is_admin: bool,
    pub role: AccountRole,
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PresenceMember {
    pub account_id: i64,
    pub username: String,
    pub display_name: String,
    pub active_character_id: Option<i64>,
    pub role: RoomRole,
    pub online: bool,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(optional_fields)]
pub struct RoomSummary {
    pub id: i64,
    pub name: String,
    pub slug: String,
    pub system: String,
    /// The installed system's display name.
    pub system_name: String,
    pub theme: String,
    pub role: RoomRole,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assumed_admin: Option<bool>,
    pub archived: bool,
    pub calendar_enabled: bool,
    pub map_notation_enabled: bool,
    pub music_enabled: bool,
    pub wiki_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub character_wizard_on_entry: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected_character_count: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_other_room_characters: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dice3d_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dice-3d.js").DiceThemeId | "room""#)]
    pub dice3d_theme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dice-3d.js").DicePresentationPolicy"#)]
    pub dice3d_presentation: Option<Value>,
    /// The effective settings already include defaults and required rules.
    #[ts(type = r#"import("./system-rules.js").RoomRuleSettings"#)]
    pub rules: BTreeMap<String, bool>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(optional_fields)]
pub struct RoomConfigRoom {
    pub id: i64,
    pub name: String,
    pub system: String,
    pub theme: String,
    pub archived: bool,
    pub calendar_enabled: bool,
    pub map_notation_enabled: bool,
    pub music_enabled: bool,
    pub wiki_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub character_wizard_on_entry: Option<bool>,
    #[ts(type = r#"import("./system-rules.js").RoomRuleSettings"#)]
    pub rules: BTreeMap<String, bool>,
    pub access: RoomConfigAccess,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires_privacy_screen: Option<bool>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomConfigSection {
    pub id: RoomConfigSectionId,
    pub label: String,
    pub hint: String,
    /// An unavailable feature is omitted. A switchable feature is listed with its toggle.
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub enabled_by: Option<RoomConfigToggle>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomConfigSystem {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub glyph: String,
    pub party_label: String,
    #[ts(type = r#"import("./index.js").NpcStatblockDefinition"#)]
    pub npc_statblock: Value,
    #[ts(type = "readonly SystemOptionalRule[]")]
    pub optional_rules: Vec<SystemOptionalRule>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomConfigPayload {
    pub room: RoomConfigRoom,
    pub system: RoomConfigSystem,
    pub sections: Vec<RoomConfigSection>,
    pub calendar: devils_rules::calendar::Calendar,
}
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct HelpPage {
    pub slug: String,
    pub title: String,
    pub markdown: String,
}
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct HelpGuide {
    pub id: HelpGuideId,
    pub label: String,
    pub pages: Vec<HelpPage>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct HelpPayload {
    pub viewer_role: AccountRole,
    pub guides: Vec<HelpGuide>,
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TableTagDefinition {
    pub slug: String,
    pub label: String,
    #[serde(default)]
    pub builtin: bool,
    #[serde(default)]
    pub sort_order: i64,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct TableTagUsage {
    pub sets: usize,
    pub tables: usize,
}
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct TagWithUsage {
    #[serde(flatten)]
    pub definition: TableTagDefinition,
    pub usage: TableTagUsage,
}
