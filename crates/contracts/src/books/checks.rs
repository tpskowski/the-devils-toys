//! Dice, damage and encounter options supplied by systems.
use super::*;

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcomeLabels {
    pub success: String,
    pub failure: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct FreeRollRules {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub all_dice_by_default: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "Record<string, boolean>")]
    pub sides: Option<BTreeMap<String, bool>>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SavePoolLabels {
    pub favorable: String,
    pub unfavorable: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SavePush {
    pub module: String,
    #[ts(type = "readonly string[]")]
    pub conditions: Vec<String>,
    #[ts(type = "Record<string, string[]>")]
    pub excluded_uses: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SaveType {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SaveOutcomes {
    pub normal: SaveOutcomeLabels,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub advantage: Option<SaveOutcomeLabels>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disadvantage: Option<SaveOutcomeLabels>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SaveRules {
    #[ts(type = "20")]
    pub sides: u8,
    pub success: SaveDirection,
    pub automatic_success: f64,
    pub automatic_failure: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automatic_labels: Option<SaveOutcomeLabels>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pool_labels: Option<SavePoolLabels>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opposed_best: Option<OpposedBest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub push: Option<SavePush>,
    /// Save choices shown by the dice builder when a roll is not launched from the sheet.
    #[ts(type = "readonly SaveType[]")]
    pub types: Vec<SaveType>,
    pub outcomes: SaveOutcomes,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct DamageRules {
    #[ts(type = "4")]
    pub impaired_sides: u8,
    #[ts(type = "12")]
    pub enhanced_sides: u8,
    pub multiple_rolls: DamageChoice,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ModifierLimits {
    pub min: i32,
    pub max: i32,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct CheckTiers {
    pub miss: String,
    pub weak_hit: String,
    pub strong_hit: String,
    pub strong_hit_at: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modifier_limits: Option<ModifierLimits>,
}
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SkillCheckRules {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tiers: Option<CheckTiers>,
    pub dice: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modifier_limits: Option<ModifierLimits>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./index.js").DiceResultRule[]"#)]
    pub results: Option<serde_json::Value>,

    pub success: SkillDirection,
    pub default_difficulty: f64,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct DiceRules {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"{id:string; label:string;expression:string}[]"#)]
    pub sheet_rolls: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"(import("./index.js").DiceResultRule & {sides:number;count?:number;modes:import("./index.js").ResultMode[]})[]"#
    )]
    pub results: Option<serde_json::Value>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub free_roll: Option<FreeRollRules>,
    /// Default free-roll die and guidance, without interpreting a game's results.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_sides: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roll_hint: Option<String>,
    /// Optional d6 pool mode that reads each group of matching faces as a success.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matching_pool: Option<MatchingPool>,
    /// Omit for systems without d20 saving throws.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub save: Option<SaveRules>,
    /// Cairn-family damage positions. Omit for systems that roll ordinary weapon damage.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub damage: Option<DamageRules>,
    /// A named check preset in addition to the free-form dice builder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_check: Option<SkillCheckRules>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct InitiativeCards {
    pub size: f64,
    pub slots_from: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_round_picks: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub waiting: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub npc_groups: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retain_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draw_two_label: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct InitiativeSide {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct InitiativeRoll {
    pub dice: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modifier_from: Option<InitiativeModifier>,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct EntrySave {
    pub label: String,
    pub applies_to: EntrySide,
    pub on_failure: EntryPenalty,
    pub description: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct InitiativeRules {
    pub model: InitiativeModel,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cards: Option<InitiativeCards>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly InitiativeSide[]")]
    pub sides: Option<Vec<InitiativeSide>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub side_order: Option<InitiativeOrder>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roll: Option<InitiativeRoll>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_save: Option<EntrySave>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tie_break: Option<InitiativeTie>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allow_individual_variant: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct NpcStatblockField {
    pub key: String,
    pub label: String,
    pub kind: NpcFieldKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_summary: Option<bool>,
    /// Allows the GM to revise this text on an individual encounter snapshot.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub editable_in_encounter: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct NpcAttackTables {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prevent_repeat: Option<bool>,
    pub field: String,
    #[ts(type = "Record<string, string>")]
    pub by_value: BTreeMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct NpcStatblockDefinition {
    pub hit_points_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attack_tables: Option<NpcAttackTables>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub armor_key: Option<String>,
    /// Defaults to `inline`, which is what most of these books write.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parser: Option<NpcStatblockParser>,
    /// Weapon fields in order of use, with the leading attack first and the other hand second.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub weapon_keys: Option<Vec<String>>,
    /// How the statblock states an attack's reach, in the system's own words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weapon_range: Option<WeaponRangeRules>,
    #[ts(type = "readonly NpcStatblockField[]")]
    pub fields: Vec<NpcStatblockField>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CriticalDamage {
    /// Which attribute's save leaves it.
    pub attribute_id: String,
    /// The sheet field and statblock key it is recorded under.
    pub key: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct DamageAttribute {
    /// The API uses this stable id. The sheet and statblock keys can differ.
    pub id: String,
    pub label: String,
    /// Character and hireling sheet keys. Both sheets use the same names.
    pub current_key: String,
    pub maximum_key: String,
    /// The NPC statblock field holding the same score, where there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub statblock_key: Option<String>,
}

/// Attribute pools that can take damage once hit points run out. Systems with only hit
/// points can omit this section.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct AttributeDamageDefinition {
    /// Names the dialog, in the words the system uses.
    pub label: String,
    /// One line of why, shown above the scores.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// The sheet records this condition when a critical damage save fails.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub critical_damage: Option<CriticalDamage>,
    #[ts(type = "readonly DamageAttribute[]")]
    pub attributes: Vec<DamageAttribute>,
}
