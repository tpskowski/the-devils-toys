//! Browser contracts for normalized system content. The installer owns
//! validation and defaults. This representation describes the objects seen
//! by the clients after that step. Extensions with their own schema use the
//! existing client types and preserve their JSON on a round trip.
use super::*;
mod checks;
mod content;
mod groups;
mod sheet;
pub use checks::*;
pub use content::*;
pub use groups::*;
pub use sheet::*;

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum InitialValue {
    Text(String),
    Number(f64),
    Flag(bool),
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum StatValue {
    Text(String),
    Number(f64),
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum SheetLayout {
    Rails(CharacterSheetRailsLayout),
    Folio(FolioLayout),
}

/// Case-insensitive expressions matched against one trait at a time.
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct WeaponRangeRules {
    #[ts(type = "readonly string[]")]
    pub melee: Vec<String>,
    #[ts(type = "readonly string[]")]
    pub ranged: Vec<String>,
}

/// Fields needed for interpreting a weapon from free text.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(optional_fields)]
pub struct WeaponReading {
    #[ts(optional, type = "readonly string[]")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weapon_categories: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weapon_range: Option<WeaponRangeRules>,
}

pub const HIRELINGS_VIEW: &str = "group";
pub fn party_view() -> GroupViewOption {
    GroupViewOption {
        id: "party".into(),
        label: "Party Members".into(),
    }
}
symbols!(MeterShape{Diamond="diamond",Box="box",Circle="circle",Shield="shield",Bolt="bolt",Dollar="dollar"});
symbols!(MeterPresentation{Badge="badge",Strip="strip",Cylinder="cylinder"});
symbols!(FieldRollKind{Save="save"});
symbols!(SectionLayout{PairedCurrentMax="paired-current-max",Meters="meters"});
symbols!(RailsKind{Rails="rails"});
symbols!(FolioKind{Folio="folio"});
symbols!(GmVisibility{Gm="gm"});
symbols!(MatchingPool{DirectorsCut="directors-cut"});
symbols!(SaveDirection{EqualOrUnder="equal-or-under",EqualOrOver="equal-or-over"});
symbols!(OpposedBest{Lower="lower",Higher="higher"});
symbols!(DamageChoice{KeepHighest="keep-highest"});
symbols!(SkillDice{TwoD6="2d6"});
symbols!(SkillDirection{EqualOrOver="equal-or-over"});
symbols!(InitiativeOrder{Fixed="fixed",Roll="roll"});
symbols!(InitiativeModifier{BestDex="best-dex",Dex="dex"});
symbols!(EntrySide{Party="party"});
symbols!(EntryPenalty{AfterOpponents="after-opponents",SkipFirstTurn="skip-first-turn"});
symbols!(InitiativeTie{PartyWins="party-wins"});
symbols!(NpcFieldKind{Number="number",Text="text"});
symbols!(RangedWeaponIcon{Gun="gun",Bow="bow"});
