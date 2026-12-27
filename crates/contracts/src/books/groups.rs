//! Group page, asset sheets and hireling definitions.
use super::*;

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(transparent)]
pub struct GroupFieldDefinition(pub CharacterFieldDefinition);

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct GroupSheetSection {
    pub id: String,
    pub label: String,
    /// Director-only group controls. Their keys must use the reserved $director. prefix.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<GmVisibility>,
    #[ts(type = "readonly GroupFieldDefinition[]")]
    pub fields: Vec<GroupFieldDefinition>,
}

/// A hull class a ship can be built at, and the stats that class fixes.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct StarshipSizeDefinition {
    pub id: String,
    pub label: String,
    /// Holds of this size, which is its capacity for parts and cargo.
    pub holds: f64,
    /// Sheet values the size decides, reapplied whenever the size changes.
    #[ts(type = "Readonly<Record<string, string | number>>")]
    pub fixed: BTreeMap<String, StatValue>,
    /// A short reminder of the class, shown once it is chosen.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// One installable part, read from the system's own parts list.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct StarshipPart {
    pub category: String,
    pub name: String,
    /// The parenthetical the book gives, such as "D10, bulky" or "+2 HUL".
    pub spec: String,
    pub detail: String,
    pub cost: String,
    /// Bulky parts take two holds.
    pub bulky: bool,
    /// The hold displays the name with its parenthetical from the book.
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct StarshipSheetDefinition {
    #[serde(flatten)]
    pub base: CharacterSheetDefinition,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly StarshipSizeDefinition[]")]
    pub sizes: Option<Vec<StarshipSizeDefinition>>,
    /// Fill blank fields for every ship size. Preserve values raised by modules when the size
    /// changes.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "Readonly<Record<string, string | number>>")]
    pub base_values: Option<BTreeMap<String, StatValue>>,
    /// Which list holds installable parts, and the parts on offer for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts_list: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly StarshipPart[]")]
    pub parts: Option<Vec<StarshipPart>>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct GroupAssetProfile {
    pub id: String,
    pub label: String,
    pub requires: Vec<String>,
    pub sheet: StarshipSheetDefinition,
}

/// One type of shared property on the group page. Its kind identifies its tab and stored
/// records.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct GroupAssetDefinition {
    /// Stable, and stored on every row of this kind.
    pub kind: String,
    pub label: String,
    pub singular_label: String,
    /// What an empty roster of them says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub empty_hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
    /// The sheet stores its selected set of rules in $profile.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profiles: Option<Vec<GroupAssetProfile>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "Record<string, string>")]
    pub default_profiles_by_base: Option<BTreeMap<String, String>>,
    pub sheet: StarshipSheetDefinition,
}

/// One tab of the group page.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct GroupViewOption {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct HirelingPool {
    pub current_key: String,
    pub maximum_key: String,
    pub dice: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct FinishingTouches {
    pub section: String,
    #[ts(type = "readonly string[]")]
    pub details: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub first_names: Vec<String>,
    pub last_name: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct HirelingCreation {
    #[ts(type = "readonly HirelingPool[]")]
    pub abilities: Vec<HirelingPool>,
    pub hit_protection: HirelingPool,
    pub weapon: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finishing_touches: Option<FinishingTouches>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct HirelingDefinition {
    pub label: String,
    pub singular_label: String,
    pub rules_query: String,
    pub creation_hint: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creation_roll: Option<HirelingCreation>,
    pub sheet: CharacterSheetDefinition,
    pub level_up_hint: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct ObligationDefinition {
    pub label: String,
    pub singular_label: String,
    /// What an empty roster says, and the rules heading it points at.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub empty_hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules_query: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct GroupPageDefinition {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[ts(type = "readonly GroupSheetSection[]")]
    pub sections: Vec<GroupSheetSection>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hirelings: Option<HirelingDefinition>,
    /// The group's standing debts, favours and other obligations.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub obligations: Option<ObligationDefinition>,
    /// Older books can define a shared ship directly. The group view also supports the newer
    /// groupAssets collection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub starship_sheet: Option<StarshipSheetDefinition>,
    /// Every kind of shared property this system's party can own.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "readonly GroupAssetDefinition[]")]
    pub group_assets: Option<Vec<GroupAssetDefinition>>,
}
