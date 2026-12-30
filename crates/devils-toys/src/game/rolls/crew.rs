//! Public sheet rolls. Include the current name and personality number
//! in preparation so a changed sheet cannot silently reuse an earlier throw.
use super::*;

#[derive(serde::Serialize)]
pub(super) struct Crew {
    pub label: String,
    pub(super) target: i64,
    approach: Option<&'static str>,
}

const SWORDS: &str = "Swords";
const EMOTIONS: &str = "E•MO•TIONS";

pub(super) fn read(g: &Game, role: &str, body: &Value) -> Result<Option<Crew>> {
    let Some(source) = body.get("crewCharacterId") else {
        return Ok(None);
    };
    if body["expression"] != "1d6"
        || [
            "check",
            "attack",
            "save",
            "matchingPool",
            "matchingFollowUp",
            "resultMode",
            "customDie",
            "count",
        ]
        .iter()
        .any(|k| !body[*k].is_null())
        || body["private"] == true
        || body["invisible"] == true
    {
        return Err(bad("A crew sheet roll is one public d6."));
    }
    let denied = || reject(403, "Choose your own crew member in this room.");
    let id = source.as_i64().ok_or_else(denied)?;
    if !characters::visible(g, g.room(), id, role, true)? {
        return Err(denied());
    }
    let row = characters::row(g, id)?;
    if row["owner_account_id"] != g.user.id || row["system"] != "boy-problems" {
        return Err(denied());
    }
    let sheet: Value = serde_json::from_str(text(&row, "sheet_json")).unwrap_or_default();
    let target = devils_rules::warnings::number(&sheet["number"])
        .filter(|n| [2., 3., 4., 5.].contains(n))
        .ok_or_else(|| bad("Choose a personality number before rolling."))? as i64;
    let approach = match body["crewApproach"].as_str() {
        Some("emotions") => Some(EMOTIONS),
        Some("swords") => Some(SWORDS),
        _ => None,
    };
    let name = text(&row, "name");
    let label = if let Some(approach) = approach {
        format!("{name} · Rolling {approach} · 1d6")
    } else {
        format!("{name} · 1d6")
    };
    Ok(Some(Crew {
        label,
        target,
        approach,
    }))
}

impl Crew {
    pub fn result(&self, face: i64) -> (String, bool) {
        let target = self.target;
        if face == target {
            return (
                format!(
                    "Matched {target} — Cut to the Feeling! Ask the GM a question for an honest answer. You may change your action, then succeed."
                ),
                true,
            );
        }
        let (comparison, hit, miss) = if face < target {
            ("Below", SWORDS, EMOTIONS)
        } else {
            ("Above", EMOTIONS, SWORDS)
        };
        let success = "Succeeds with a cost, harm or complication.";
        let failure = "Misses and things get worse.";
        let help = match self.approach {
            Some(selected) if selected == hit => success.into(),
            Some(_) => failure.into(),
            None => format!(
                "{hit} {} {miss} {}",
                success.to_lowercase(),
                failure.to_lowercase()
            ),
        };
        (format!("{comparison} {target}. {help}"), false)
    }
}
