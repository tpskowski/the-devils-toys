//! System releases are author declarations. The marker takes precedence over a
//! catalogue entry, and neither git nor a content hash supplies a version.
use super::*;
use serde::{Deserialize, Serialize};

pub const APP: &str = "devils-toys-system";
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub breaking: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub release_notes: Vec<String>,
}
impl Release {
    pub fn sparse(&self) -> Result<Value> {
        Ok(serde_json::to_value(self)?)
    }
    pub fn header(&self, system: &Value, stamp: Option<&str>) -> Result<Value> {
        let mut seen = HashSet::new();
        let mut licenses = Vec::new();
        for field in ["sourceDocuments", "sounds"] {
            for source in system[field].as_array().into_iter().flatten() {
                let license = text(source, "license")?;
                if seen.insert(license) {
                    licenses.push(license);
                }
            }
        }
        let id = text(system, "id")?;
        let name = text(system, "name")?;
        let mut record = if let Some(timestamp) = stamp {
            json!({"bundleVersion":2,"app":APP,"systemId":id,"systemName":name,"exportedAt":timestamp,"licenses":licenses})
        } else {
            json!({"app":APP,"formatVersion":2,"systemId":id,"systemName":name,"licenses":licenses})
        };
        for (key, v) in self
            .sparse()?
            .as_object()
            .context("Invalid release metadata")?
        {
            record[key] = v.clone();
        }
        Ok(record)
    }
}
pub fn parse(raw: &Value, bundle: bool) -> Result<Release> {
    let kind = if bundle {
        "bundleVersion"
    } else {
        "formatVersion"
    };
    ensure!(
        raw["app"] == APP,
        "The file is not a Devil's Toys game system."
    );
    let version = raw[kind].as_u64().context("Invalid system format")?;
    ensure!(
        matches!(version, 1 | 2),
        "Unsupported system format ({version})."
    );
    let keys = raw.as_object().context("Invalid metadata")?.keys();
    for key in keys {
        let allowed = matches!(
            key.as_str(),
            "app" | "systemId" | "systemName" | "licenses" | "version"
        ) || key == kind
            || bundle && key == "exportedAt"
            || version == 2 && matches!(key.as_str(), "breaking" | "releaseNotes");
        ensure!(allowed, "Unexpected field in system metadata: {key}");
    }
    text(raw, "systemId")?;
    text(raw, "systemName")?;
    if bundle {
        text(raw, "exportedAt")?;
    }
    if raw.get("version").is_some() {
        text(raw, "version")?;
    }
    ensure!(
        raw["licenses"]
            .as_array()
            .is_some_and(|items| items.iter().all(Value::is_string)),
        "Expected a list of licenses."
    );
    let release: Release = serde_json::from_value(raw.clone())?;
    ensure!(
        !release.breaking || !release.release_notes.is_empty(),
        "A breaking release needs at least one release note."
    );
    ensure!(release.release_notes.len() <= 12, "Too many release notes.");
    for note in &release.release_notes {
        ensure!(
            !note.trim().is_empty()
                && note.encode_utf16().count() <= 500
                && !note.bytes().any(|c| c <= 31 || c == 127),
            "Release notes must be non-empty plain text up to 500 characters."
        );
    }
    Ok(release)
}
pub fn timestamp() -> Result<(String, bool)> {
    let Some(input) = std::env::var_os("SOURCE_DATE_EPOCH") else {
        return Ok((api::iso_now()?, false));
    };
    let n = input
        .to_str()
        .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|s| s.parse::<i64>().ok())
        .context("SOURCE_DATE_EPOCH must be a Unix timestamp in whole seconds.")?;
    let date = time::OffsetDateTime::from_unix_timestamp(n)?;
    Ok((
        date.format(time::macros::format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].000Z"
        ))?,
        true,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn never_drop_breaking_information_from_v1() {
        for bundle in [true, false] {
            let mut raw =
                json!({"app":APP,"systemId":"sample","systemName":"Sample","licenses":[]});
            let key = if bundle {
                "bundleVersion"
            } else {
                "formatVersion"
            };
            raw[key] = json!(1);
            if bundle {
                raw["exportedAt"] = json!("2026-01-01");
            }
            assert_eq!(parse(&raw, bundle).unwrap().sparse().unwrap(), json!({}));
            raw["breaking"] = json!(true);
            assert!(parse(&raw, bundle).is_err());
            raw[key] = json!(2);
            assert!(parse(&raw, bundle).is_err());
            raw["releaseNotes"] = json!(["First\nSecond"]);
            assert!(parse(&raw, bundle).is_err());
            raw["releaseNotes"] = json!(["Save before upgrading."]);
            assert!(parse(&raw, bundle).unwrap().breaking);
            raw["unknown"] = json!(1);
            assert!(parse(&raw, bundle).is_err());
        }
    }
}
