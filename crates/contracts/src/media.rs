use super::*;
symbols!(MediaKind{Map="map",Scene="scene",Reference="reference",Audio="audio"});
symbols!(AudioRepeatMode{Off="off",All="all",One="one"});
symbols!(MapNotationColor{
    Red="#e53935", Yellow="#ffb300", Green="#43a047", Blue="#1e88e5", Purple="#8e24aa", White="#f5f5f5"
});

// Library responses and track responses use the same shape. A field can
// be absent on an image and explicitly null on a track without metadata.
pub(crate) fn present<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MapLegend {
    pub slug: String,
    pub title: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MediaAsset {
    pub id: i64,
    pub room_id: i64,
    pub kind: MediaKind,
    pub filename: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub display_name: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub artist: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub title: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub album: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub track_no: Option<Option<i64>>,
    pub mime_type: String,
    pub size: i64,
    pub visible: bool,
    pub created_at: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub thumbnail_url: Option<String>,
    /// Only the GM can see the count in the Library.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub notation_count: Option<usize>,
    /// The active map's Wiki link is null when no page is available to this reader.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(optional)]
    pub legend: Option<Option<MapLegend>>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudioPlaybackState {
    /// The server advances CLI playback, even when a GM browser is open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub server_managed: Option<bool>,
    pub track_id: Option<i64>,
    pub playing: bool,
    pub position: f64,
    pub repeat: AudioRepeatMode,
    pub shuffle: bool,
    pub playlist_id: Option<i64>,
    pub updated_at: String,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomPlaylist {
    pub id: i64,
    pub name: String,
    pub sort_order: i64,
    pub track_ids: Vec<i64>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomAudioState {
    pub tracks: Vec<MediaAsset>,
    pub playback: AudioPlaybackState,
    pub playlists: Vec<RoomPlaylist>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct NotationPoint {
    pub x: f64,
    pub y: f64,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum MapNotation {
    Line {
        id: i64,
        color: MapNotationColor,
        points: Vec<NotationPoint>,
    },
    Label {
        id: i64,
        color: MapNotationColor,
        x: f64,
        y: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        width: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        height: Option<f64>,
        text: String,
        font_size: i64,
    },
    Box {
        id: i64,
        color: MapNotationColor,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
    Circle {
        id: i64,
        color: MapNotationColor,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
}

impl MapNotation {
    pub fn set_id(&mut self, assigned: i64) {
        match self {
            Self::Line { id, .. }
            | Self::Label { id, .. }
            | Self::Box { id, .. }
            | Self::Circle { id, .. } => *id = assigned,
        }
    }
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomMediaState {
    pub map: Option<MediaAsset>,
    pub scene: Option<MediaAsset>,
    pub references: Vec<MediaAsset>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub library: Option<Vec<MediaAsset>>,
    /// The count and IDs of hidden references stay out of a player response.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub revealed_reference_ids: Option<Vec<i64>>,
}
