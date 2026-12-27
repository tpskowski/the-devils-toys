//! Client commands and events on /ws. Keep private fields out of the
//! presence view. No connection or session credential is part of a frame.
use super::*;
use devils_rules::calendar::Calendar;

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum ClientCommand {
    Join { room_id: i64 },
    Watch { room_id: i64 },
    ScenePing { x: f64, y: f64 },
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ScenePing {
    pub id: u64,
    pub x: f64,
    pub y: f64,
    pub username: String,
    pub display_name: String,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
#[ts(rename = "ServerEvent", concrete(M = Box<ChatMessage>, A = Value))]
pub enum EventFrame<M, A> {
    Ready,
    RoomAccessRemoved {
        room_id: i64,
    },
    Presence {
        role: RoomRole,
        members: Vec<PresenceMember>,
    },
    PresenceNotice {
        message: M,
    },
    Message {
        message: M,
    },
    MessagesCleared,
    PrivateRollsCleared {
        through_id: i64,
    },
    Maintenance {
        #[serde(flatten)]
        state: MaintenanceState,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        code: Option<String>,
    },
    CharactersUpdated,
    MediaUpdated,
    WikiUpdated,
    AudioUpdated,
    ThemesUpdated,
    NpcsUpdated,
    GroupUpdated,
    ItemsUpdated,
    EncountersUpdated,
    TagsUpdated,
    RoomUpdated,
    CalendarUpdated {
        calendar: Calendar,
    },
    AudioPlayback {
        playback: AudioPlaybackState,
    },
    DiceRoll {
        #[ts(type = r#"import("./dice-3d.js").DicePresentation"#)]
        animation: A,
    },
    MatchingRollsChanged {
        room_id: i64,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        closed_token: Option<String>,
    },
    ScenePing {
        ping: ScenePing,
    },
    MapNotationsUpdated,
    MapNotationAdded {
        media_id: i64,
        notation: MapNotation,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        client_mutation_id: Option<String>,
    },
    MapNotationRemoved {
        media_id: i64,
        notation_id: i64,
    },
    MapNotationsCleared {
        media_id: i64,
    },
}

/// Read incoming test samples through the complete wire model. When writing,
/// borrow the original result from the ledger to retain any legacy fields.
pub type ServerEvent = EventFrame<Box<ChatMessage>, Value>;
pub type Outgoing<'a> = EventFrame<&'a Value, &'a Value>;
