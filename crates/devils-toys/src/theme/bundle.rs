//! Theme packages are closed archives. Decode raster images and only publish
//! the new bytes. Font table offsets and expanded sizes are bounded before
//! handing the font to the browser.
use super::*;
use crate::images;
use anyhow::{Context, ensure};
use devils_archives::{CheckedZip, Limits};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    io::Cursor,
    sync::LazyLock,
};

pub const LIMIT: u64 = 8 << 20;
pub const EXPANDED: u64 = 20 << 20;
pub const PER_FILE: u64 = 4 << 20;
pub const ENTRIES: usize = 128;
pub struct Asset {
    pub hash: String,
    pub mime: String,
    pub data: Vec<u8>,
    width: u64,
    height: u64,
}
pub struct Package {
    pub theme: Value,
    pub source: Value,
    pub assets: Vec<Asset>,
}
pub fn digest(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}
pub fn valid_hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
pub fn valid_path(name: &str) -> bool {
    static PATTERN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:[A-Za-z0-9_-]+/)*(?:[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*)?$").unwrap()
    });
    !name.is_empty() && name.len() <= 150 && PATTERN.is_match(name)
}
impl Asset {
    pub fn image(input: &[u8], ext: Option<&str>) -> Result<Self> {
        let meta = images::metadata(input, 4096 * 4096)?;
        let kind = meta["format"].as_str().context("Missing image format")?;
        let width = meta["width"].as_u64().context("Missing image width")?;
        let height = meta["height"].as_u64().context("Missing image height")?;
        ensure!(
            ext.is_none_or(|s| s == kind || s == "jpg" && kind == "jpeg")
                && width <= 4096
                && height <= 4096
                && meta["pages"] == 1,
            "Use a static PNG, JPEG or WebP up to 4096 × 4096."
        );
        let data = images::sanitize(input, 4096 * 4096)?;
        Ok(Self {
            hash: digest(&data),
            mime: format!("image/{kind}"),
            width,
            height,
            data,
        })
    }
    fn font(data: &[u8], ext: &str) -> Result<Self> {
        let w2 = ext == "woff2";
        let size = if w2 { 48 } else { 44 };
        ensure!(data.len() >= size, "Invalid WOFF header.");
        // All ranges below are bounded by the header and table count checks.
        let u16_at = |i: usize| usize::from(u16::from_be_bytes(data[i..i + 2].try_into().unwrap()));
        let u32_at = |i: usize| u32::from_be_bytes(data[i..i + 4].try_into().unwrap()) as usize;
        ensure!(
            &data[..4] == if w2 { b"wOF2" } else { b"wOFF" }
                && u32_at(8) == data.len()
                && matches!(u32_at(4), 0x10000 | 0x4f54544f)
                && u16_at(14) == 0,
            "Invalid WOFF header."
        );
        let count = u16_at(12);
        let expanded = u32_at(16);
        ensure!(
            (1..=128).contains(&count)
                && expanded >= 12 + count * 16
                && expanded <= 12 << 20
                && data.len() >= size + count * if w2 { 2 } else { 20 },
            "Invalid font table count or size."
        );
        if w2 {
            ensure!(
                (1..=data.len() - size).contains(&u32_at(20)),
                "Invalid WOFF2 stream size."
            );
        } else {
            for i in 0..count {
                let offset = size + i * 20;
                let start = u32_at(offset + 4);
                let len = u32_at(offset + 8);
                let raw = u32_at(offset + 12);
                ensure!(
                    start >= size + count * 20
                        && len > 0
                        && len <= raw
                        && raw <= expanded
                        && start.checked_add(len).is_some_and(|end| end <= data.len()),
                    "Invalid WOFF table."
                );
            }
        }
        Ok(Self {
            hash: digest(data),
            mime: format!("font/{ext}"),
            width: 0,
            height: 0,
            data: data.to_vec(),
        })
    }
    fn info(&self) -> Value {
        let mut value = json!({"hash":self.hash,"mime":self.mime});
        if self.width > 0 {
            value["width"] = json!(self.width);
            value["height"] = json!(self.height);
        }
        value
    }
}

fn fields(value: &Value, allowed: &[&str]) -> Result<()> {
    for key in value.as_object().context("Expected a JSON object.")?.keys() {
        ensure!(allowed.contains(&key.as_str()), "Unexpected field: {key}");
    }
    Ok(())
}
fn color(value: &Value, key: &str) -> Result<()> {
    ensure!(
        value[key].as_str().is_some_and(|s| s.len() == 7
            && s.starts_with('#')
            && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)),
        "Set {key} to a six-digit hex color, e.g. #243444."
    );
    Ok(())
}
pub fn palette(input: &Value) -> Result<Value> {
    static ID: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^installed-[a-z][a-z0-9-]{0,47}$").unwrap());
    fields(input, &["id", "name", "room", "dice"])?;
    ensure!(
        input["id"].as_str().is_some_and(|s| ID.is_match(s)),
        "Use an id like installed-harbor with lowercase letters, digits and hyphens."
    );
    let name = input["name"].as_str().unwrap_or_default();
    ensure!(
        !name.trim().is_empty() && name.encode_utf16().count() <= 64,
        "Give the theme a name of 1–64 characters."
    );
    ensure!(
        input["room"].is_object() || input["dice"].is_object(),
        "Include a room palette, dice or both."
    );
    if let Some(room) = input.get("room") {
        fields(room, &["scheme", "colors"])?;
        ensure!(
            room["scheme"] == "light" || room["scheme"] == "dark",
            "Choose a light or dark scheme."
        );
        let colors: Vec<&str> =
            serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/THEME_COLORS")))?;
        fields(&room["colors"], &colors)?;
        for key in colors {
            color(&room["colors"], key)?;
        }
    }
    if let Some(dice) = input.get("dice") {
        fields(dice, &["body", "ink", "accent", "finish"])?;
        for key in ["body", "ink", "accent"] {
            color(dice, key)?;
        }
        ensure!(
            matches!(dice["finish"].as_str(), Some("matte" | "satin" | "gloss")),
            "Choose a matte, satin or gloss finish."
        );
    }
    let mut value = input.clone();
    value["name"] = json!(name.trim());
    Ok(value)
}
pub fn installed(input: &Value) -> Result<Value> {
    if input["design"].is_object() || input["designRef"].is_object() {
        Ok(input.clone())
    } else {
        palette(input)
    }
}
pub fn check_api(data: &Value) -> Result<()> {
    let supported = include_str!(concat!(env!("OUT_DIR"), "/THEME_API")).parse::<u64>()?;
    let needed = data["minApi"].as_u64().unwrap_or(1);
    ensure!(needed <= supported, "This bundle needs theme API {needed}");
    Ok(())
}
impl Package {
    pub fn read(bytes: &[u8], registry: &mut Registry) -> Result<Self> {
        ensure!(bytes.len() as u64 <= LIMIT, "ZIP exceeds 8 MiB.");
        let zip = CheckedZip::open(
            Cursor::new(bytes),
            Limits {
                entries: ENTRIES,
                bytes: EXPANDED,
            },
        )?;
        for name in zip.names() {
            ensure!(valid_path(name), "Invalid theme path: {name}");
        }
        for file in zip.entries() {
            ensure!(
                file.uncompressed_size <= PER_FILE,
                "Theme file exceeds 4 MiB."
            );
        }
        let files = zip.into_files()?;
        let mut used = HashSet::new();
        let read = |path: &str, limit: usize| -> Result<&str> {
            let bytes = files
                .get(path)
                .filter(|v| v.len() <= limit)
                .with_context(|| format!("Missing or oversized theme file: {path}"))?;
            Ok(std::str::from_utf8(bytes)?.trim_start_matches('\u{feff}'))
        };
        let raw: Value = serde_json::from_str(read("theme.json", 65536)?)?;
        used.insert("theme.json".to_owned());
        let m = crate::contract::definition("theme", &raw)?;
        check_api(&m)?;
        let mut base = api::select(&m, &["id", "name", "room", "dice"]);
        let texture = base
            .get_mut("dice")
            .and_then(Value::as_object_mut)
            .and_then(|dice| dice.remove("texture"));
        let mut theme = palette(&base)?;
        let mut assets = vec![];
        let mut notices = vec![];
        let mut total = 0u64;
        let mut pixels = 0u64;
        let mut info = Vec::new();
        for descriptor in m["assets"].as_array().into_iter().flatten() {
            let path = descriptor["path"].as_str().context("Missing asset path")?;
            ensure!(
                used.insert(path.into()),
                "Missing, repeated or oversized asset: {path}"
            );
            let data = files
                .get(path)
                .with_context(|| format!("Missing, repeated or oversized asset: {path}"))?;
            let ext = path.rsplit('.').next().context("Missing extension")?;
            let asset = if matches!(ext, "woff" | "woff2") {
                Asset::font(data, ext)?
            } else {
                Asset::image(data, Some(ext))?
            };
            total += asset.data.len() as u64;
            pixels += asset.width * asset.height;
            ensure!(
                pixels <= 32 << 20,
                "Theme images exceed 32 megapixels in total."
            );
            ensure!(total <= EXPANDED, "Decoded theme assets exceed 20 MiB.");
            let parts = [
                Some(path),
                descriptor["credit"].as_str(),
                descriptor["license"].as_str(),
            ]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>();
            if parts.len() > 1 {
                notices.push(parts.join(" · "));
            }
            info.push(json!([path, asset.info()]));
            assets.push(asset);
        }
        static NOTICE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^(LICENSE|THIRD-PARTY-NOTICES)(\.(md|txt))?$").unwrap());
        let mut seen = HashSet::new();
        for path in api::strings(&m["notices"])
            .into_iter()
            .chain(files.keys().filter(|name| NOTICE.is_match(name)).cloned())
        {
            if !seen.insert(path.clone()) {
                continue;
            }
            ensure!(
                path.ends_with(".md") || path.ends_with(".txt") || NOTICE.is_match(&path),
                "Notices must be text."
            );
            notices.push(format!("{path}\n{}", read(&path, 65536)?));
            used.insert(path);
        }
        let mut sheets = BTreeMap::new();
        for scope in std::iter::once(&m).chain(m["variants"].as_array().into_iter().flatten()) {
            for path in api::strings(&scope["stylesheets"]) {
                sheets.insert(path.clone(), read(&path, 128 << 10)?);
                used.insert(path);
            }
        }
        for path in files.keys() {
            ensure!(used.contains(path), "Unexpected file: {path}");
        }
        if let Some(name) = texture {
            let asset = info.iter().find(|a| a[0] == name).map(|a| &a[1]);
            ensure!(
                asset.is_some_and(|a| a["width"]
                    .as_u64()
                    .is_some_and(|w| w > 0 && w <= 1024 && a["height"] == w)),
                "Dice need a square image up to 1024px."
            );
            theme["dice"]["texture"] = json!(format!(
                "/api/theme-assets/{}",
                asset.unwrap()["hash"].as_str().context("Invalid texture")?
            ));
        }
        let source = json!({"manifest":m,"sheets":sheets,"assets":info});
        theme["design"] = registry.validate(
            "recompileDesign",
            &json!({"source":source,"hash":digest(bytes),"notices":notices}),
        )?;
        Ok(Self {
            theme,
            assets,
            source,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closed_schema_and_asset_checks() {
        let mut raw = json!({"id":"installed-ships","name":"Ships","dice":{"body":"#ababab","ink":"#312865","accent":"#324f00","finish":"gloss"}});
        assert_eq!(palette(&raw).unwrap(), raw);
        raw["dice"]["texture"] = json!("file:///secret");
        assert!(palette(&raw).is_err());
        assert!(Asset::font(&[0; 31], "woff").is_err());
        assert!(Asset::font(&[0; 128], "woff2").is_err());
        assert!(valid_path("fonts/body.woff2"));
        assert!(!valid_path("a/b/../../../z"));
    }
}
