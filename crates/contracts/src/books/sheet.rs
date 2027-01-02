//! Character fields and sheet layouts. Keep an absent setting distinct from false or an empty list.
use super::*;

/// One title and its rules text in an entries field.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterEntry {
    /// Identifies a wizard grant independently of mutable text and manual copies.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creation_grant: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spell_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lost_for_day: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalogue_id: Option<String>,
    pub title: String,
    pub text: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct StartingChoice {
    pub step: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterEntryOption {
    /// Also offer this catalogue entry during creation, optionally tied to a trained rating.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub starting_choice: Option<StartingChoice>,
    pub id: String,
    pub title: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires: Option<Vec<String>>,
    /// Any one listed book or Role can supply this entry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub providers: Option<Vec<String>>,
}

/// The GM resolves the effects of this bestiary entry.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct NpcCatalogueEntry {
    pub id: String,
    pub name: String,
    pub markdown: String,
    #[ts(type = "Record<string, string | number>")]
    pub statblock: BTreeMap<String, StatValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires: Option<Vec<String>>,
}

/// One row of the system's vice table.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterVice {
    pub name: String,
    pub triggers: String,
    pub satisfying: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custom: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SpendOption {
    pub label: String,
    pub cost: f64,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct EntryThreshold {
    pub at_least: f64,
    pub value: f64,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct EntryMarking {
    pub label: String,
    pub action: String,
    #[ts(type = "readonly string[]")]
    pub categories: Vec<String>,
    pub field: String,
    #[ts(type = "readonly EntryThreshold[]")]
    pub ladder: Vec<EntryThreshold>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct FieldChoice {
    pub value: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CounterCheck {
    pub label: String,
    pub sides: f64,
    pub success_label: String,
    pub failure_label: String,
    pub success_sound: String,
    pub failure_sound: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct MeterMarker {
    pub at: f64,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reminder: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterMeter {
    pub max: f64,
    /// Optional number field holding usable boxes. Missing/disabled fields leave the full track available.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_key: Option<String>,
    /// Allow direct track edits while keeping the numeric editor hidden.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clickable: Option<bool>,
    /// Hide the visible field label when the section already identifies the track.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hide_label: Option<bool>,
    pub shape: MeterShape,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub presentation: Option<MeterPresentation>,
    /// Id of an imported sound to play while a cylinder spins.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spin_sound: Option<String>,
    /// Roll one die above the current count, then increment the counter once.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check: Option<CounterCheck>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caption: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly MeterMarker[]")]
    pub markers: Option<Vec<MeterMarker>>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct FieldRoll {
    pub kind: FieldRollKind,
    pub label: String,
    /// A checked field adds one unfavorable die to a save from this sheet field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unfavorable_when: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterFieldDefinition {
    pub key: String,
    pub label: String,
    pub kind: CharacterFieldKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly SpendOption[]")]
    pub spend_options: Option<Vec<SpendOption>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_marking: Option<EntryMarking>,
    /// The system supplies the choices. An empty value remains valid.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly FieldChoice[]")]
    pub options: Option<Vec<FieldChoice>>,
    /// Starting value for a new character, never reapplied to existing sheets.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_value: Option<InitialValue>,
    /// Offer this clickable numeric meter as a manual encounter resource.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_encounter: Option<bool>,
    /// Draw a counter and retain direct numeric editing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meter: Option<CharacterMeter>,
    /// A number field that can open a configured system roll with this value as its target.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roll: Option<FieldRoll>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SheetAdvancement {
    pub label: String,
    pub sides: f64,
    pub maximum: f64,
    #[ts(type = "readonly string[]")]
    pub ratings: Vec<String>,
    pub mark_suffix: String,
    pub report_field: String,
    pub reward_field: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryLimit {
    pub field: String,
    #[ts(type = "readonly string[]")]
    pub allow: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryPool {
    pub current: String,
    pub maximum: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct RecoveryRoll {
    pub current: String,
    pub sides: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub bonus_dice: Option<Vec<String>>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct RecoveryChoice {
    pub label: String,
    pub used_field: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clear_one: Option<bool>,
    #[ts(type = "readonly RecoveryRoll[]")]
    pub rolls: Vec<RecoveryRoll>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PartialRecovery {
    pub report_field: String,
    #[ts(type = "readonly RecoveryChoice[]")]
    pub options: Vec<RecoveryChoice>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SheetRecovery {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly RecoveryLimit[]")]
    pub limits: Option<Vec<RecoveryLimit>>,
    #[ts(type = "readonly RecoveryPool[]")]
    pub pools: Vec<RecoveryPool>,
    #[ts(type = "readonly string[]")]
    pub clear: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub partial: Option<PartialRecovery>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterSheetSection {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout: Option<SectionLayout>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hide_header: Option<bool>,
    #[ts(type = "readonly CharacterFieldDefinition[]")]
    pub fields: Vec<CharacterFieldDefinition>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub advancement: Option<SheetAdvancement>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery: Option<SheetRecovery>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterListDefinition {
    pub key: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
    #[ts(type = "readonly string[]")]
    pub slots: Vec<String>,
    /// Stable type for each slot, used when catalogue entries name compatible slots.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub slot_types: Option<Vec<String>>,
    /// Slot indexes that begin a new group of slots, drawn starting on a fresh row.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly number[]")]
    pub group_starts: Option<Vec<f64>>,
    /// Show only filled slots on the sheet and edit the full set in a dialog.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edit_in_dialog: Option<bool>,
    /// Rules headings whose priced tables stock this list's picker.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub item_headings: Option<Vec<String>>,
    /// Categories under those headings that are not things a character carries.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub skip_categories: Option<Vec<String>>,
    /// The initial catalogue treats every entry under these headings as a weapon, even when it
    /// has no damage die. Edit the seeded catalogue to correct individual exceptions.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub weapon_categories: Option<Vec<String>>,
    /// How this system states a weapon's reach, for reading one off its notation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weapon_range: Option<WeaponRangeRules>,
}

/// One entry from a system's priced tables, offered when filling a slot.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterItem {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires: Option<Vec<String>>,
    /// Combat, shops and loot tables use this stable id. Changing the item's name can change
    /// the id. Reformatting the rulebook preserves it.
    pub id: String,
    pub category: String,
    pub name: String,
    /// The parenthetical the book gives, such as "D8, bulky" or "Armor 2".
    pub spec: String,
    pub detail: String,
    pub cost: String,
    pub bulky: bool,
    /// Something a character attacks with, so combat can offer it as one.
    pub weapon: bool,
    /// The damage the item's parenthetical states, when it states any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub damage: Option<String>,
    /// What else that parenthetical says of a weapon, in the book's own words.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub traits: Option<Vec<String>>,
    /// Reach in the system's own notation, Melee or unknown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<String>,
    /// Slot types named by the item's authoritative parenthetical, when present.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub allowed_slot_types: Option<Vec<String>>,
    /// The slot displays the name and its parenthetical from the book.
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct RightRail {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub sections: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub lists: Option<Vec<String>>,
}

/// Wide sheets can name a narrow left rail, a highlighted column, and a right rail.
/// Remaining sections go in the middle. Omitting the layout keeps the default arrangement
/// in bands.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterSheetRailsLayout {
    pub kind: RailsKind,
    /// When declared, the sheet opens in play mode. These fields stay editable.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub play_fields: Option<Vec<String>>,
    /// Section displayed beneath the character name beside the portrait.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header_section: Option<String>,
    /// Entry field keys rendered as separate, full-width sections above the sheet footer.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub full_width_entries: Option<Vec<String>>,
    /// Section ids on the narrow left rail.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub left: Option<Vec<String>>,
    /// Section ids in the highlighted column beside the middle.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub feature: Option<Vec<String>>,
    /// Place these lists and sections in the right rail.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right: Option<RightRail>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ProtectedField {
    pub key: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct FolioLayout {
    pub kind: FolioKind,
    pub title: String,
    pub identity: String,
    #[ts(type = "readonly string[]")]
    pub stats: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub main: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub aside: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CharacterSheetDefinition {
    /// Runtime-only save baselines, including optional fields that may appear between two edits.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly ProtectedField[]")]
    pub protected_fields: Option<Vec<ProtectedField>>,
    #[ts(type = "readonly CharacterSheetSection[]")]
    pub sections: Vec<CharacterSheetSection>,
    #[ts(type = "readonly CharacterListDefinition[]")]
    pub lists: Vec<CharacterListDefinition>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout: Option<SheetLayout>,
}

/// A system repository stores the gear catalogue separately in items.json. The book
/// supplies initial entries. Later catalogue rebuilds preserve hand edits and respect
/// retired ids.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SystemItemCatalog {
    pub system: String,
    /// The rulebook the entries were read out of.
    pub source: String,
    /// Items by the sheet list they stock, matching `CharacterListDefinition.key`.
    #[ts(type = "Readonly<Record<string, readonly CharacterItem[]>>")]
    pub lists: BTreeMap<String, Vec<CharacterItem>>,
    /// Retired ids stay absent when rebuilding. Deleting an entry alone allows it to return on
    /// the next build.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub retired: Option<Vec<String>>,
}
