//! Inspect every name before extraction and repeat the check on disk after
//! a restart. No user-supplied reference becomes a path without membership.
use super::*;
use crate::config::Config;
use devils_archives::{Limits, checked_name};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

pub const FOLDERS: &[&str] = &[
    "maps",
    "scenes",
    "references",
    "audio",
    "playlists",
    "characters",
    "npcs",
    "encounters",
    "items",
    "hirelings",
    "assets",
    "obligations",
    "tables",
    "wiki",
];
pub const ROOT: &[&str] = &["manifest.json", "campaign.md", "room.json", "calendar.json"];
const MB: u64 = 1024 * 1024;
pub struct Caps {
    pub archive: Limits,
    image: u64,
    audio: u64,
    text: u64,
}
impl Caps {
    pub(super) fn author() -> Self {
        Self {
            archive: Limits {
                bytes: 2048 * MB,
                entries: 5000,
            },
            image: 60 * MB,
            audio: 50 * MB,
            text: 64 * MB,
        }
    }
    pub fn from(config: &Config) -> Self {
        let limit = |key: &str, default: u64| {
            config.settings[key]
                .as_str()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(default)
                .saturating_mul(MB)
        };
        Self {
            archive: Limits {
                bytes: config.campaign_limit,
                entries: config.entry_limit,
            },
            image: limit("DEVILS_TOYS_SCENE_IMAGE_LIMIT_MB", 60),
            audio: limit("DEVILS_TOYS_AUDIO_LIMIT_MB", 50),
            // Large media is streamed. Documents have to fit in memory for validation,
            // cross-references and the review UI. Account for them separately.
            text: limit("DEVILS_TOYS_CAMPAIGN_TEXT_LIMIT_MB", 64),
        }
    }
    fn check(&self, file: &str, size: u64) -> Result<()> {
        ensure!(checked_name(file)? == file, "Unsafe campaign path.");
        let Some((head, tail)) = file.split_once('/') else {
            ensure!(
                ROOT.contains(&file),
                "The campaign holds \"{file}\". A file outside a folder must be one of {}.",
                ROOT.join(", ")
            );
            return Ok(());
        };
        ensure!(
            FOLDERS.contains(&head),
            "The campaign holds a \"{head}\" folder, which is not one a campaign may carry. The folders are {}.",
            FOLDERS.join(", ")
        );
        if head == "wiki" {
            ensure!(
                tail.split('/').count() <= 5 && tail.split('/').all(devils_rules::wiki::safe_name),
                "The campaign's \"{file}\" has an unsafe or over-deep wiki path."
            );
        } else {
            ensure!(
                !tail.contains('/'),
                "The campaign's \"{file}\" is nested; a campaign's folders hold files directly."
            )
        }
        let extension = ext(file).to_ascii_lowercase();
        let image = matches!(extension.as_str(), ".png" | ".jpg" | ".jpeg" | ".webp");
        let (allowed, what) = match head {
            "maps" | "scenes" => (image, "an image"),
            "references" => (image || extension == ".md", "an image or Markdown"),
            "audio" => (extension == ".mp3", "an MP3"),
            "hirelings" | "assets" => (image || extension == ".json", "JSON or a portrait"),
            "wiki" => (extension == ".md", "Markdown"),
            _ => (extension == ".json", "JSON"),
        };
        ensure!(
            tail == "index.json" || allowed,
            "The campaign's \"{file}\" is not {what}, which is what \"{head}\" holds."
        );
        if head == "wiki" && extension == ".md" {
            ensure!(
                size <= 256 * 1024,
                "The campaign's \"{file}\" is larger than a Wiki page may be (256 KiB)."
            )
        }
        if image || extension == ".mp3" {
            let max = if image { self.image } else { self.audio };
            ensure!(
                size <= max,
                "The campaign's \"{file}\" is {} MB, and one file may be at most {} MB.",
                size.div_ceil(MB),
                max / MB
            )
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct Inventory {
    pub bytes: u64,
    text: u64,
    pub entries: BTreeMap<String, u64>,
}
impl Inventory {
    pub(super) fn add(&mut self, caps: &Caps, name: &str, len: u64) -> Result<()> {
        caps.check(name, len)?;
        ensure!(
            self.entries.len() < caps.archive.entries,
            "The campaign exceeds the file count limit of {}.",
            caps.archive.entries
        );
        ensure!(
            self.entries.insert(name.to_owned(), len).is_none(),
            "Repeated archive entry."
        );
        self.bytes = self
            .bytes
            .checked_add(len)
            .context("Campaign size overflow.")?;
        ensure!(
            self.bytes <= caps.archive.bytes,
            "The campaign exceeds the expanded size limit."
        );
        // Reference Markdown is a streamed upload, not parsed as a Wiki page.
        if name.ends_with(".json")
            || ext(name).eq_ignore_ascii_case(".json")
            || name.starts_with("wiki/")
            || name == "campaign.md"
        {
            self.text += len;
            ensure!(
                self.text <= caps.text,
                "Campaign JSON, overview and Wiki documents may be at most {} MB combined. Split the campaign into parts.",
                caps.text / MB
            );
        }
        Ok(())
    }
    pub fn extract(file: &Path, dir: &Path, caps: &Caps) -> Result<Self> {
        let mut zip = devils_archives::open_file(file, caps.archive)?;
        let mut inventory = Self::default();
        for entry in zip.entries() {
            inventory.add(caps, &entry.name, entry.uncompressed_size)?
        }
        ensure!(!inventory.entries.is_empty(), "The campaign is empty.");
        zip.extract(dir)?;
        Ok(inventory)
    }
    pub fn inspect(dir: &Path, caps: &Caps) -> Result<Self> {
        let mut out = Self::default();
        let mut stack = vec![(dir.to_owned(), String::new())];
        while let Some((folder, prefix)) = stack.pop() {
            for file in fs::read_dir(folder)? {
                let file = file?;
                let name = file
                    .file_name()
                    .into_string()
                    .map_err(|_| anyhow::anyhow!("Invalid file name."))?;
                let relative = format!("{prefix}{name}");
                let kind = file.file_type()?;
                if kind.is_dir() {
                    ensure!(
                        relative.split('/').count() <= 5,
                        "The campaign contains an over-deep folder."
                    );
                    stack.push((file.path(), format!("{relative}/")));
                } else {
                    ensure!(kind.is_file(), "Campaigns accept regular files only.");
                    out.add(caps, &relative, file.metadata()?.len())?
                }
            }
        }
        ensure!(!out.entries.is_empty(), "The campaign is empty.");
        Ok(out)
    }
}

pub struct Source {
    pub dir: PathBuf,
    pub index: Inventory,
}
impl Source {
    pub fn files(&self, folder: &str) -> Vec<&str> {
        let prefix = format!("{folder}/");
        let mut names = self
            .index
            .entries
            .keys()
            .filter_map(|key| key.strip_prefix(&prefix))
            .filter(|s| *s != "index.json")
            .collect::<Vec<_>>();
        if folder == "wiki" {
            names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()))
        } else {
            let col = api::collator();
            names.sort_by(|a, b| col.compare(a, b))
        }
        names
    }
    pub fn read(&self, key: &str) -> Result<String> {
        use std::io::Read;
        let len = self
            .index
            .entries
            .get(key)
            .context("Unknown campaign document.")?;
        let mut body = vec![];
        fs::File::open(self.dir.join(key))?
            .take(*len + 1)
            .read_to_end(&mut body)?;
        ensure!(
            body.len() as u64 == *len,
            "The staged campaign changed. Upload it again."
        );
        Ok(String::from_utf8_lossy(&body).into_owned())
    }
    pub fn has(&self, key: &str) -> bool {
        self.index.entries.contains_key(key)
    }
    pub fn json(&self, path: &str, kind: &str, what: &str) -> Result<Value> {
        let data = self.read(path)?;
        self.parse(path, kind, what, &data)
    }
    pub fn parse(&self, path: &str, kind: &str, what: &str, data: &str) -> Result<Value> {
        let value = serde_json::from_str(data).map_err(|_| {
            anyhow::anyhow!(
                "The campaign's {path} could not be read as JSON, so {what} cannot be checked."
            )
        })?;
        schema::parse(kind, value)
            .map_err(|err| anyhow::anyhow!("The campaign's {path} is not valid — {err}"))
    }
}
