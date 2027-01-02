//! Matching dice and Death Roulette responses. The pending and kept variants
//! deliberately exclude the server's private decision and target state.
use super::*;

symbols!(MatchingTurn { Action="action", Reaction="reaction" });

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct MatchingSuccess {
    pub face: i64,
    pub count: usize,
    pub level: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct MatchingPoolResult {
    pub successes: Vec<MatchingSuccess>,
    pub label: String,
    pub snake_eyes: usize,
    /// Continuations carry these two fields into both the pending list and chat.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub improved: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lost_face: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PendingMatchingResult {
    #[serde(flatten)]
    pub result: MatchingPoolResult,
    pub token: String,
    pub account_id: i64,
    pub display_name: String,
    pub turn: MatchingTurn,
    pub pool: Vec<i64>,
    pub moves: Vec<MatchingRollMove>,
    pub expires_at: i64,
    pub gamble: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./core-difficulty.js").CoreDifficultyAssessment"#
    )]
    pub assessment: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct KeptMatchingResult {
    #[serde(flatten)]
    pub result: MatchingPoolResult,
    pub turn: MatchingTurn,
    pub pool: Vec<i64>,
    pub gamble: bool,
    pub automatic: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./core-difficulty.js").CoreDifficultyAssessment"#
    )]
    pub assessment: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct MatchingRollProgress {
    #[serde(flatten)]
    pub result: MatchingPoolResult,
    pub pool: Vec<i64>,
    pub moves: Vec<MatchingRollMove>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    pub gamble: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./core-difficulty.js").CoreDifficultyAssessment"#
    )]
    pub assessment: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gamble_hero: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shooting_gamble: Option<ShootingGamble>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dangerous: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danger_hero: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./core-combat.js").CoreAttackTarget & { defenseDifficulty: import("./core-difficulty.js").CoreDifficulty }"#
    )]
    pub attack_target: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encounter_reaction: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub combat_feats: Option<CombatFeatHints>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"{ actionTurn: number; budget: number; options: import("./core-combat.js").CoreCoverOptions }"#
    )]
    pub cover_move: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protection: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"{ turn: import("./core-chase.js").CoreChaseTurn; actionTurn: number; special?: string }"#
    )]
    pub chase: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub treatment: Option<MatchingSubject>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hero_healing: Option<HealingSubject>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repair: Option<MatchingSubject>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub supporting: Option<MatchingSubject>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct ShootingGamble {
    pub melee: Vec<String>,
    pub nearby: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CombatFeatHints {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub combo: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub punch_reload: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct MatchingSubject {
    pub name: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct HealingSubject {
    pub name: String,
    pub condition: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RouletteRescuer {
    pub character_id: i64,
    pub name: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CoreRoulettePending {
    pub check_id: String,
    pub character_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rescuer_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rescuers: Option<Vec<RouletteRescuer>>,
}
