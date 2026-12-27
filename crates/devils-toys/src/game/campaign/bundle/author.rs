//! Offline author tools. Diagnose each file using the same schemas as the
//! live importer. Collect independent errors before the full dry read. No
//! database, uploads, network, or executable content from the system folder.
use super::*;
use clap::{Args, Subcommand};
use devils_archives::{checked_name, write_directory};
use std::{
    fs,
    io::BufWriter,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;
mod files;
mod references;
mod system;
use system::System;

#[derive(Subcommand)]
pub enum Commands {
    /// Check a campaign source directory without modifying it.
    Check {
        #[command(flatten)]
        source: Input,
        /// Print the importer kit's machine-readable diagnostics.
        #[arg(long)]
        json: bool,
    },
    /// Validate and write a stable .devilcampaign.zip.
    Build {
        #[command(flatten)]
        source: Input,
        /// Destination directory. Keep it outside the campaign.
        #[arg(long, default_value = "dist")]
        out: PathBuf,
    },
}
#[derive(Args)]
pub struct Input {
    /// Directory containing manifest.json or a manifest-free map pack.
    directory: PathBuf,
    /// Check PC, NPC, group, equipment and initiative fields against this system.
    #[arg(long)]
    system: Option<PathBuf>,
}

#[derive(serde::Serialize, Default)]
struct Report {
    problems: Vec<String>,
    notes: Vec<String>,
    #[serde(skip)]
    stem: Option<String>,
}
impl Report {
    fn fail(&mut self, path: &str, error: impl std::fmt::Display) {
        self.problems.push(format!("{path}: {error}"));
    }
    fn note(&mut self, path: &str, message: impl std::fmt::Display) {
        self.notes.push(format!("{path}: {message}"));
    }
    fn valid(&self) -> bool {
        self.problems.is_empty()
    }
    fn inspect(&mut self, input: &Input) -> Result<Source> {
        let dir = &input.directory;
        ensure!(
            dir.symlink_metadata().is_ok_and(|m| m.is_dir()),
            "Expected a campaign directory."
        );
        let dir = dir.canonicalize()?;
        let system = input.system.as_deref().map(System::read).transpose()?;
        let mut source = Source {
            dir,
            index: Inventory::default(),
        };
        let caps = Caps::author();
        self.scan(&mut source, &caps, "")?;
        if source.index.entries.is_empty() && self.valid() {
            self.fail("campaign", "No files to package.")
        }
        self.documents(&source, system.as_ref())?;
        if self.valid() {
            // The live reader owns final cross-file rules, fallbacks and the
            // version boundary. Do not ship a file it would reject.
            if let Err(e) =
                source.campaign(&format!("{}.devilcampaign.zip", self.name(&source.dir)?))
            {
                self.fail("campaign", e)
            }
        }
        Ok(source)
    }
    fn name<'a>(&'a self, dir: &'a Path) -> Result<&'a str> {
        let name = self
            .stem
            .as_deref()
            .or_else(|| dir.file_name()?.to_str())
            .context("No campaign file name")?;
        ensure!(
            checked_name(name)? == name && !name.contains('/'),
            "Unsafe campaign name."
        );
        Ok(name)
    }
    fn package(&self, source: Source, out: &Path) -> Result<()> {
        let caps = Caps::author();
        let name = self.name(&source.dir)?;
        // Refuse an internal destination before creating any subdirectories.
        let target = std::path::absolute(out)?;
        let parent = target
            .ancestors()
            .find(|a| a.exists())
            .context("No output directory")?;
        ensure!(
            !parent.canonicalize()?.starts_with(&source.dir),
            "The output folder must be outside the campaign."
        );
        fs::create_dir_all(&target)?;
        let dir = target.canonicalize()?;
        ensure!(
            !dir.starts_with(&source.dir),
            "The output folder must be outside the campaign."
        );
        let path = dir.join(format!("{name}.devilcampaign.zip"));
        let mut file = NamedTempFile::new_in(&dir)?;
        write_directory(
            &source.dir,
            &mut BufWriter::new(file.as_file_mut()),
            caps.archive,
        )?;
        file.as_file().sync_all()?;
        let bytes = file.as_file().metadata()?.len();
        ensure!(
            bytes <= caps.archive.bytes,
            "The ZIP exceeds the default server upload limit."
        );
        // Compare the names and lengths in the result with the validated
        // inventory before replacing an earlier good build.
        let zip = devils_archives::open_file(file.path(), caps.archive)?;
        let entries = zip.entries().collect::<Vec<_>>();
        ensure!(
            entries.len() == source.index.entries.len()
                && entries
                    .iter()
                    .all(|e| source.index.entries.get(&e.name) == Some(&e.uncompressed_size)),
            "The campaign changed during packaging. Run the check again."
        );
        drop(zip);
        file.persist(&path)?;
        crate::receipts::sync(&dir)?;
        println!(
            "{} — {} files, {} bytes",
            path.display(),
            source.index.entries.len(),
            bytes
        );
        Ok(())
    }
}
impl Commands {
    pub fn run(self) -> Result<bool> {
        let (source, json, out) = match self {
            Self::Check { source, json } => (source, json, None),
            Self::Build { source, out } => (source, false, Some(out)),
        };
        let mut report = Report::default();
        let bundle = report
            .inspect(&source)
            .map_err(|e| report.fail("campaign", format!("{e:#}")))
            .ok();
        if json {
            println!("{}", serde_json::to_string(&report)?);
            return Ok(report.valid());
        }
        for line in &report.notes {
            println!("note  {line}")
        }
        for line in &report.problems {
            eprintln!("WRONG {line}")
        }
        if !report.valid() {
            eprintln!(
                "Campaign check failed with {} problem(s).",
                report.problems.len()
            );
            return Ok(false);
        }
        if let Some(out) = out {
            report.package(bundle.context("Missing checked source")?, &out)?;
        } else {
            println!("{} is shaped like a campaign.", source.directory.display());
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn author_rejects_all_bad_references_and_preserves_previous_zip() -> Result<()> {
        let root = tempfile::tempdir()?;
        let dir = root.path().join("sample");
        let out = root.path().join("dist");
        let input = Input {
            directory: dir.clone(),
            system: None,
        };
        fs::create_dir_all(dir.join("wiki/places"))?;
        fs::create_dir(dir.join("playlists"))?;
        fs::write(dir.join("wiki/places/map.md"), "Hello")?;
        let mut report = Report::default();
        let source = report.inspect(&input)?;
        assert!(report.valid());
        assert_eq!(report.notes.len(), 1);
        report.package(source, &out)?;
        let path = out.join("sample.devilcampaign.zip");
        let first = fs::read(&path)?;
        fs::write(
            dir.join("room.json"),
            r#"{"groupState":{"$director.secret":"test"}}"#,
        )?;
        fs::write(
            dir.join("wiki/index.json"),
            r#"{"files":[{"file":"places/map.md","map":"maps/missing.png"}]}"#,
        )?;
        fs::write(
            dir.join("playlists/one.json"),
            r#"{"name":"Ocean","tracks":["audio/no.mp3"]}"#,
        )?;
        let mut report = Report::default();
        report.inspect(&input)?;
        for field in ["named system", "maps/missing.png", "audio/no.mp3"] {
            assert!(report.problems.iter().any(|msg| msg.contains(field)));
        }
        assert!(!Commands::Build { source: input, out }.run()?);
        assert_eq!(fs::read(path)?, first);
        Ok(())
    }
}
