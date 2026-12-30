//! The normalized system and its authored sources, modules and catalogues.
use super::*;

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SystemSourceDocument {
    /// Stable within the owning system package.
    pub id: String,
    /// Runtime source read by the application.
    pub markdown_file: String,
    /// Canonical source used to audit the Markdown conversion.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canonical_file: Option<String>,
    /// Human-readable ledger of intentional differences from the canonical source.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corrections_file: Option<String>,
    /// File of extracted tables in the system repository's tables directory.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tables_file: Option<String>,
    /// Modules required by every table in this document.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tables_requires: Option<Vec<String>>,
    pub license: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SystemCompatibility {
    pub family: String,
    pub version: f64,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct SupplementSheet {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly CharacterSheetSection[]")]
    pub sections: Option<Vec<CharacterSheetSection>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly CharacterListDefinition[]")]
    pub lists: Option<Vec<CharacterListDefinition>>,
}

/// A named part of the book with its source and dependencies. An import identifies content
/// without loading any code.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct GameSystemContentModule {
    /// Stable id in the system's namespace.
    pub id: String,
    pub label: String,
    pub source_document_id: String,
    /// Root headings owned by this module in its source document.
    #[ts(type = "readonly string[]")]
    pub root_headings: Vec<String>,
    pub classification: RoomRole,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compatibility: Option<SystemCompatibility>,
    /// Namespace reserved for module-owned character data and anchors.
    pub storage_namespace: String,
    #[ts(type = "readonly string[]")]
    pub provides: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub requires: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly string[]")]
    pub conflicts_with: Option<Vec<String>>,
    /// Sheet sections and lists contributed by this module.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub character_sheet: Option<SupplementSheet>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct EntryCatalogue {
    pub field_key: String,
    pub options: Vec<CharacterEntryOption>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct PhysicalDiceRules {
    #[ts(type = "1")]
    pub version: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dice-3d.js").CustomDie[]"#)]
    pub dice: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dice-3d.js").DicePresentationPolicy"#)]
    pub presentation: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SystemSound {
    pub id: String,
    pub file: String,
    pub title: String,
    pub attribution: String,
    pub source_url: String,
    pub license: String,
    pub license_url: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TraitCatalog {
    #[ts(type = "readonly string[]")]
    pub headings: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct NpcCatalog {
    pub heading: String,
    pub entry_level: f64,
    #[ts(type = "readonly string[]")]
    pub exclude: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entries: Option<Vec<NpcCatalogueEntry>>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ViceCatalog {
    pub column: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TableCatalog {
    pub label: String,
    #[ts(type = "readonly string[]")]
    pub exclude: Vec<String>,
    /// Tags inherited by every table parsed from this system catalog.
    #[ts(type = "readonly string[]")]
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct GameSystem {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"NonNullable<import("./capabilities.js").SystemCapabilities["classReservation"]>"#
    )]
    pub class_reservation: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"NonNullable<import("./capabilities.js").SystemCapabilities["portraits"]>"#
    )]
    pub portraits: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"NonNullable<import("./capabilities.js").SystemCapabilities["nameGenerator"]>"#
    )]
    pub name_generator: Option<serde_json::Value>,

    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = r#"import("./dcc-advancement.js").DccAdvancement"#)]
    pub dcc_advancement: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./core-hero-creation.js").CoreHeroCreation"#
    )]
    pub core_hero_creation: Option<Value>,
    /// Room-scoped bases, books and dependencies, resolved without executing system content.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./system-composition.js").SystemComposition"#
    )]
    pub composition: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_catalogues: Option<Vec<EntryCatalogue>>,
    /// Numeric custom dice, declarative and validated on install.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(rename = "dice3d")]
    pub dice3d: Option<PhysicalDiceRules>,
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub glyph: String,
    pub default_theme: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_character_wizard_on_entry: Option<bool>,
    pub tagline: String,
    /// Heading to focus when the dice builder links to this system's rolling rules.
    pub roll_rules_query: String,
    #[ts(type = "readonly SystemSourceDocument[]")]
    pub source_documents: Vec<SystemSourceDocument>,
    /// Inert audio assets carried by a repository or bundle, with portable credits.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly SystemSound[]")]
    pub sounds: Option<Vec<SystemSound>>,
    #[ts(type = "readonly GameSystemContentModule[]")]
    pub content_modules: Vec<GameSystemContentModule>,
    /// Module references resolved during compilation.
    #[ts(type = "readonly string[]")]
    pub imports: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compatibility: Option<SystemCompatibility>,
    /// What this system calls the group of characters at the table.
    pub party_label: String,
    pub character_sheet: CharacterSheetDefinition,
    /// Omit this definition to remove the Group tab for a system.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_page: Option<GroupPageDefinition>,
    /// Advisory rules evaluated against character sheets.
    #[ts(type = r#"readonly import("./character-warnings.js").CharacterWarningRule[]"#)]
    pub warning_rules: Vec<Value>,
    pub initiative: InitiativeRules,
    pub npc_statblock: NpcStatblockDefinition,
    /// Omit for a system where hit points are the only pool damage touches.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribute_damage: Option<AttributeDamageDefinition>,
    /// Icon for ranged weapons.
    pub ranged_weapon_icon: RangedWeaponIcon,
    /// Book headings whose definition lists supply the trait catalogue.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trait_catalog: Option<TraitCatalog>,
    #[ts(type = "readonly string[]")]
    pub abilities: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub gm_only_headings: Vec<String>,
    pub npc_catalog: NpcCatalog,
    /// The first column identifies the table containing the system's vices. Omit to hide the
    /// choices.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vice_catalog: Option<ViceCatalog>,
    /// Label and exclusions for the tables extracted from the source Markdown.
    pub table_catalog: TableCatalog,
    /// Each rule names a feature and its room default. Required rules stay enabled in every
    /// room.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly SystemOptionalRule[]")]
    pub optional_rules: Option<Vec<SystemOptionalRule>>,
    /// Steps for guided character creation. Omit to offer manual creation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(
        optional,
        type = r#"import("./system-creation.js").CharacterCreationDefinition"#
    )]
    pub character_creation: Option<Value>,
    pub dice: DiceRules,
}
