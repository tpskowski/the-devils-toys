use super::*;
use devils_tables::Row;

symbols!(TableRollVisibility{Public="public",Private="private",Invisible="invisible",Reveal="reveal"});
symbols!(RollTableSetOrigin{System="system",Repository="repository",Custom="custom"});
symbols!(MatchingRollMove{Reroll="reroll",FreeReroll="free-reroll",AllIn="all-in"});
symbols!(ChatKind{Chat="chat", Roll="roll", System="system"});
symbols!(PrivateRollVisibility{Private="private", Invisible="invisible"});

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TableRollResult {
    pub set_id: String,
    pub set_name: String,
    pub table_id: String,
    pub table_name: String,
    pub dice: String,
    pub total: i64,
    pub detail: String,
    /// The full die result is present on server-generated rolls.
    #[ts(optional, type = "unknown")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dice_result: Option<Value>,
    pub row: Option<Row>,
    pub text: String,
    /// Public rolls announce a generic notice to players. Only reveal shares the entries.
    pub visibility: TableRollVisibility,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct MeterCheckResult {
    pub character_name: String,
    pub label: String,
    pub roll: i64,
    pub before: i64,
    pub after: i64,
    pub maximum: i64,
    pub passed: bool,
    pub outcome: String,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spin_sound: Option<String>,
    pub result_sound: String,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct MercurialSource {
    pub message_id: i64,
    pub index: i64,
    pub option: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub no_spell_lost: Option<bool>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CastRecord {
    pub character_id: i64,
    pub spell: String,
    pub effects: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rolled_steps: Option<Vec<String>>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct ChatDicePair {
    pub values: (u8, u8),
    #[ts(type = r#"import("./dice-3d.js").DiceAppearance"#)]
    pub appearance: Value,
    pub check: bool,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct ChatMessage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dice_pair: Option<ChatDicePair>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub push_review: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub push_source_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#""crit" | "success" | "failure""#)]
    pub roll_class: Option<String>,
    pub id: i64,
    pub room_id: i64,
    pub account_id: i64,
    pub username: String,
    pub display_name: String,
    pub kind: ChatKind,
    pub body: String,
    /// Older providers omit detail. SQLite-backed chat includes explicit nulls.
    #[serde(
        default,
        deserialize_with = "media::present",
        skip_serializing_if = "Option::is_none"
    )]
    pub detail: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roll_visibility: Option<PrivateRollVisibility>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mercurial_source: Option<MercurialSource>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dcc-check.js").ThiefRoll"#)]
    pub dcc_skill: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dcc-attack.js").DccAttackRecord"#)]
    pub dcc_attack: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dcc_cast: Option<CastRecord>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meter_check: Option<MeterCheckResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept_matching_result: Option<KeptMatchingResult>,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RollTableSummary {
    pub id: String,
    pub name: String,
    pub section: String,
    pub category: String,
    pub dice: String,
    #[ts(type = "readonly string[]")]
    pub columns: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub tags: Vec<String>,
    pub row_count: usize,
    /// Rows beyond the stated die's range are reported so an author can correct them.
    pub unreachable_rows: usize,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub classification: Option<String>,
    #[ts(optional, type = "readonly string[]")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires: Option<Vec<String>>,
}
impl RollTableSummary {
    /// Read a catalogue without copying rulebook rows or source locations.
    pub fn describe(t: &devils_tables::Table, tags: Vec<String>) -> Self {
        Self {
            id: t.id.clone(),
            name: t.name.clone(),
            section: t.section.clone(),
            category: t.category.clone(),
            dice: t.dice.clone(),
            columns: t.columns.clone(),
            tags,
            classification: t.classification.clone(),
            requires: t.requires.clone(),
            row_count: t.rows.len(),
            unreachable_rows: t.unreachable(),
        }
    }
}
impl From<devils_tables::Table> for RollTableSummary {
    fn from(t: devils_tables::Table) -> Self {
        Self {
            unreachable_rows: t.unreachable(),
            row_count: t.rows.len(),
            id: t.id,
            name: t.name,
            section: t.section,
            category: t.category,
            dice: t.dice,
            columns: t.columns,
            tags: t.tags,
            classification: t.classification,
            requires: t.requires,
        }
    }
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RollTableSet {
    /// An ID uses a system, repository or custom prefix, followed by a colon and local ID.
    pub id: String,
    pub name: String,
    pub origin: RollTableSetOrigin,
    #[ts(type = "readonly RollTableSummary[]")]
    pub tables: Vec<RollTableSummary>,
    /// Only the editor returns timestamps for custom sets.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
}
