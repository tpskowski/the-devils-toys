//! Read the same four fixed files and three content folders in a checkout,
//! an uploaded ZIP, or a registered installation. Never scan the whole repo.
use super::{
    Paths, leaf,
    metadata::{self, Release},
    pretty, text, write,
};
use crate::registry::{Registry, stored_tables};
use anyhow::{Context, Result, ensure};
use devils_archives::{CheckedZip, Limits, checked_name};
use regex::Regex;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    sync::LazyLock,
};

type Files = BTreeMap<String, Vec<u8>>;
const MARKER: &str = "devilsystem.json";
const MANIFEST: &str = "manifest.json";
const DIRECTORIES: [&str; 3] = ["rules", "tables", "sounds"];
pub(crate) fn limits() -> Result<Limits> {
    let mb = std::env::var("DEVILS_TOYS_SYSTEM_LIMIT_MB").unwrap_or_else(|_| "25".into());
    let bytes = mb
        .parse::<u64>()?
        .checked_mul(1024 * 1024)
        .context("Invalid system byte limit")?;
    Ok(Limits {
        bytes,
        entries: 100,
    })
}
fn read_file(path: &Path, remaining: &mut u64) -> Result<Vec<u8>> {
    ensure!(
        !path.is_symlink() && path.is_file(),
        "Expected a regular file at {}",
        path.display()
    );
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(remaining.saturating_add(1))
        .read_to_end(&mut bytes)?;
    *remaining = remaining
        .checked_sub(bytes.len() as u64)
        .context("That system is larger than this server accepts.")?;
    Ok(bytes)
}
fn directory(input: &Path, installed: bool) -> Result<Files> {
    let root = Paths::new(input)?;
    let limits = limits()?;
    let mut remaining = limits.bytes;
    let mut files = Files::new();
    for name in [MARKER, "system.json", "items.json", "traits.json"] {
        if installed && name == MARKER {
            continue;
        }
        let path = root.data(name)?;
        if path.exists() {
            files.insert(name.into(), read_file(&path, &mut remaining)?);
        }
    }
    for name in DIRECTORIES {
        let folder = root.data(name)?;
        if !folder.exists() {
            continue;
        }
        for entry in fs::read_dir(folder)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let key = checked_name(&format!(
                "{name}/{}",
                entry.file_name().to_str().context("Invalid system path")?
            ))?;
            ensure!(
                files.len() < limits.entries,
                "That system has too many files."
            );
            let bytes = read_file(&root.data(&key)?, &mut remaining)?;
            ensure!(files.insert(key, bytes).is_none(), "Duplicate system entry");
        }
    }
    Ok(files)
}

pub struct Content {
    pub system: Value,
    pub items: Value,
    pub traits: Value,
    pub rules: BTreeMap<String, String>,
    pub tables: BTreeMap<String, String>,
    pub sounds: Files,
    pub release: Release,
    pub manifest: Value,
    checker: Registry,
}
fn file_json(files: &Files, name: &str) -> Result<Value> {
    let bytes = files.get(name).with_context(|| format!("Missing {name}"))?;
    serde_json::from_slice(bytes).with_context(|| format!("Invalid JSON in {name}"))
}
fn supported_audio(file: &str, bytes: &[u8]) -> bool {
    if file.ends_with(".mp3") {
        bytes.starts_with(b"ID3") || matches!(bytes,[255,b,..] if b&224==224)
    } else if file.ends_with(".wav") {
        bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE")
    } else {
        file.ends_with(".ogg") && bytes.starts_with(b"OggS")
    }
}
fn allowed(name: &str) -> bool {
    static NAMES: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(manifest\.json|system\.json|items\.json|traits\.json|(rules|tables)/[^/]+|sounds/[a-z0-9][a-z0-9_-]*\.(mp3|wav|ogg))$").unwrap()
    });
    NAMES.is_match(name)
}
impl Content {
    pub fn read(path: &Path) -> Result<Self> {
        if path.is_dir() {
            let mut files = directory(path, false)?;
            let marker = file_json(&files, MARKER)?;
            files.remove(MARKER);
            Self::from_files(files, &marker, false)
        } else {
            Self::archive(&read_file(path, &mut limits()?.bytes)?)
        }
    }
    pub fn archive(archive: &[u8]) -> Result<Self> {
        let lim = limits()?;
        ensure!(
            archive.len() as u64 <= lim.bytes,
            "That system bundle is larger than this server accepts."
        );
        let mut files = CheckedZip::open(Cursor::new(archive), lim)
            .map_err(|error| {
                anyhow::anyhow!("That system bundle is not a readable zip archive. {error}")
            })?
            .into_files()?;
        for key in files.keys() {
            ensure!(
                allowed(key),
                "The bundle holds \"{key}\", which is not one of the files a system bundle may carry."
            );
        }
        let manifest = file_json(&files, MANIFEST)?;
        files.remove(MANIFEST);
        Self::from_files(files, &manifest, true)
    }
    pub fn repository(archive: &[u8]) -> Result<(Self, String)> {
        let limit = limits()?;
        let entries = devils_archives::read_tar_gz(
            archive,
            Limits {
                entries: 50_000,
                ..limit
            },
        )?;
        // Check every archive name before filtering out the author's other files.
        let root = entries
            .keys()
            .next()
            .and_then(|name| name.split_once('/'))
            .map(|(name, _)| format!("{name}/"))
            .filter(|prefix| entries.keys().all(|file| file.starts_with(prefix)))
            .unwrap_or_default();
        let mut files = Files::new();
        for (path, data) in entries {
            let name = &path[root.len()..];
            if name == MARKER || (name != MANIFEST && allowed(name)) {
                ensure!(
                    files.len() < limit.entries,
                    "That system has too many files."
                );
                files.insert(name.to_owned(), data);
            }
        }
        let marker = file_json(&files, MARKER)?;
        files.remove(MARKER);
        Ok((
            Self::from_files(files, &marker, false)?,
            root.trim_end_matches('/').to_owned(),
        ))
    }
    pub fn installed(paths: &Paths, db: &Connection, id: &str) -> Result<Self> {
        ensure!(!checked_name(id)?.contains('/'), "Invalid system id");
        let row = db
            .query_row(
                "SELECT manifest_json FROM systems WHERE id=? AND origin='installed'",
                [id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .context("No such installed system.")?;
        let content = directory(&paths.data(&format!("systems/{id}"))?, true)?;
        let system = file_json(&content, "system.json")?;
        ensure!(system["id"] == id, "System id mismatch");
        let release: Release = serde_json::from_str(&row).unwrap_or_default();
        let marker = release.header(&system, None)?;
        let mut bundle = Self::from_files(content, &marker, false)?;
        let sources = bundle.system["sourceDocuments"]
            .as_array()
            .context("Missing documents")?;
        bundle.rules.retain(|file, _| {
            sources
                .iter()
                .any(|d| d["markdownFile"] == *file || d["correctionsFile"] == *file)
        });
        bundle
            .tables
            .retain(|file, _| sources.iter().any(|d| d["tablesFile"] == *file));
        Ok(bundle)
    }
    fn from_files(mut files: Files, header: &Value, bundle: bool) -> Result<Self> {
        let release = metadata::parse(header, bundle)?;
        let mut checker = Registry::default();
        let system = checker.validate("checkDefinition", &file_json(&files, "system.json")?)?;
        let id = text(&system, "id")?;
        ensure!(
            header["systemId"] == id,
            "System id in metadata does not match system.json."
        );
        let items = file_json(&files, "items.json")?;
        let traits = file_json(&files, "traits.json")?;
        ensure!(items["system"] == id, "Mismatched items.json system.");
        ensure!(traits["system"] == id, "Mismatched traits.json system.");
        let modules = system["composition"]["modules"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| m["id"].as_str())
            .collect::<HashSet<_>>();
        for list in items["lists"]
            .as_object()
            .context("Missing item lists")?
            .values()
        {
            for item in list.as_array().context("Invalid item list")? {
                if let Some(requires) = item.get("requires") {
                    ensure!(
                        requires.as_array().is_some_and(|v| v
                            .iter()
                            .all(|id| id.as_str().is_some_and(|s| modules.contains(s)))),
                        "The item {} names an unknown module dependency.",
                        item["id"]
                    );
                }
            }
        }
        let mut rules = BTreeMap::new();
        let mut tables = BTreeMap::new();
        for (key, bytes) in &files {
            if let Some(name) = key.strip_prefix("rules/") {
                rules.insert(name.to_owned(), String::from_utf8_lossy(bytes).into_owned());
            }
            if let Some(name) = key.strip_prefix("tables/") {
                tables.insert(name.to_owned(), String::from_utf8_lossy(bytes).into_owned());
            }
        }
        for source in system["sourceDocuments"]
            .as_array()
            .context("Missing documents")?
        {
            let name = leaf(source, "markdownFile")?;
            ensure!(
                rules.get(name).is_some_and(|v| !v.is_empty()),
                "Missing rules/{name}."
            );
            if !source["tablesFile"].is_null() {
                let name = leaf(source, "tablesFile")?;
                ensure!(
                    tables.get(name).is_some_and(|v| !v.is_empty()),
                    "Missing tables/{name}."
                );
            }
        }
        let mut sounds = Files::new();
        let mut ids = HashSet::new();
        for sound in system["sounds"].as_array().into_iter().flatten() {
            ids.insert(text(sound, "id")?);
            let name = leaf(sound, "file")?;
            if sounds.contains_key(name) {
                continue;
            }
            let bytes = files
                .remove(&format!("sounds/{name}"))
                .with_context(|| format!("Missing sounds/{name}."))?;
            ensure!(
                supported_audio(name, &bytes),
                "sounds/{name} is not a supported audio file."
            );
            sounds.insert(name.to_owned(), bytes);
        }
        ensure!(
            !files.keys().any(|s| s.starts_with("sounds/")),
            "The system contains an undeclared sound."
        );
        for section in system["characterSheet"]["sections"]
            .as_array()
            .context("Invalid sheet")?
        {
            for field in section["fields"].as_array().context("Invalid fields")? {
                let meter = &field["meter"];
                if let Some(check) = meter.get("check") {
                    ensure!(
                        field["kind"] == "number" && meter["presentation"] == "cylinder",
                        "The check needs a numeric cylinder meter."
                    );
                    for field in ["successSound", "failureSound"] {
                        ensure!(ids.contains(text(check, field)?), "Unknown sound.");
                    }
                }
                if let Some(spin) = meter["spinSound"].as_str() {
                    ensure!(ids.contains(spin), "Unknown spin sound.");
                }
            }
        }
        Ok(Self {
            system,
            items,
            traits,
            rules,
            tables,
            sounds,
            release,
            manifest: header.clone(),
            checker,
        })
    }
    pub fn id(&self) -> Result<&str> {
        text(&self.system, "id")
    }
    pub fn check(&mut self, operation: &str, data: &Value) -> Result<Value> {
        self.checker.validate(operation, data)
    }
    fn document(&self) -> Value {
        json!({"system":self.system,"items":self.items,"traits":self.traits,"rules":self.rules,"tables":self.tables})
    }
    pub fn validate(&mut self) -> Result<()> {
        for source in self.system["sourceDocuments"]
            .as_array()
            .context("Missing documents")?
        {
            if let Some(file) = source["tablesFile"].as_str() {
                stored_tables(
                    self.tables
                        .get(file)
                        .context("Missing table file")?
                        .as_bytes(),
                )?;
            }
        }
        self.check("checkReferences", &self.document())?;
        Ok(())
    }
    pub fn rename(mut self, id: &str, name: Option<&str>) -> Result<Self> {
        let input = json!({"content":self.document(),"id":id,"name":name});
        let mut renamed = self.check("renameSystem", &input)?;
        self.system = renamed["system"].take();
        self.items = renamed["items"].take();
        self.traits = renamed["traits"].take();
        self.rules = serde_json::from_value(renamed["rules"].take())?;
        self.tables = serde_json::from_value(renamed["tables"].take())?;
        self.validate()?;
        Ok(self)
    }
    pub fn report(&self) -> Result<()> {
        let sheet = &self.system["characterSheet"];
        println!("{} ({}) — valid", text(&self.system, "name")?, self.id()?);
        let mut seen = HashSet::new();
        let licenses = self.system["sourceDocuments"]
            .as_array()
            .context("Missing books")?
            .iter()
            .filter_map(|s| s["license"].as_str())
            .filter(|s| seen.insert(*s))
            .collect::<Vec<_>>();
        let len = |s: &Value| s.as_array().map_or(0, Vec::len);
        println!("  licence      {}", licenses.join(", "));
        println!(
            "  sheet        {} sections, {} lists",
            len(&sheet["sections"]),
            len(&sheet["lists"])
        );
        println!(
            "  content      {} modules over {} documents",
            len(&self.system["contentModules"]),
            len(&self.system["sourceDocuments"])
        );
        println!(
            "  rules        {}",
            self.rules.keys().cloned().collect::<Vec<_>>().join(", ")
        );
        println!(
            "  tables       {}",
            self.tables.keys().cloned().collect::<Vec<_>>().join(", ")
        );
        println!(
            "  catalogues   {} items, {} traits",
            self.items["lists"]
                .as_object()
                .context("Missing lists")?
                .values()
                .map(len)
                .sum::<usize>(),
            len(&self.traits["traits"])
        );
        Ok(())
    }
    fn files(&self, stamp: Option<&str>, normalize: bool) -> Result<Files> {
        let mut files = Files::new();
        let header = self.release.header(&self.system, stamp)?;
        let marker = if stamp.is_some() { MANIFEST } else { MARKER };
        for (name, value) in [
            (marker, &header),
            ("system.json", &self.system),
            ("items.json", &self.items),
            ("traits.json", &self.traits),
        ] {
            files.insert(name.into(), pretty(value)?);
        }
        for (folder, texts) in [("rules", &self.rules), ("tables", &self.tables)] {
            for (name, content) in texts {
                let key = checked_name(&format!("{folder}/{name}"))?;
                ensure!(allowed(&key), "Invalid system file");
                files.insert(
                    key,
                    if normalize {
                        content.replace("\r\n", "\n").into_bytes()
                    } else {
                        content.as_bytes().to_vec()
                    },
                );
            }
        }
        for (name, data) in &self.sounds {
            files.insert(checked_name(&format!("sounds/{name}"))?, data.clone());
        }
        Ok(files)
    }
    pub fn installation_files(&self) -> Result<Files> {
        let mut files = self.files(None, false)?;
        files.remove(MARKER);
        Ok(files)
    }
    pub fn bundle(&self) -> Result<Vec<u8>> {
        let (stamp, normalize) = metadata::timestamp()?;
        devils_archives::write_bytes(&self.files(Some(&stamp), normalize)?)
    }
    pub fn export(&self, out: &Path) -> Result<()> {
        let files = self.files(None, false)?;
        fs::create_dir_all(out)?;
        let paths = Paths::new(out)?;
        let targets = files
            .keys()
            .map(|key| paths.data(key))
            .collect::<Result<Vec<PathBuf>>>()?;
        for folder in DIRECTORIES {
            let path = paths.data(folder)?;
            if folder != "sounds" || !self.sounds.is_empty() {
                fs::create_dir_all(&path)?;
            }
            if !path.exists() {
                continue;
            }
            for entry in fs::read_dir(path)? {
                let entry = entry?;
                let key = format!("{folder}/{}", entry.file_name().to_string_lossy());
                if entry.file_type()?.is_file() && !files.contains_key(&key) {
                    println!("  Left in place: {key}");
                }
            }
        }
        for ((name, data), target) in files.iter().zip(targets) {
            write(&target, data, false)?;
            println!("  {name}");
        }
        Ok(())
    }
}
