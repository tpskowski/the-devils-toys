use super::*;
use crate::author::write;
use anyhow::{Context, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use bundle::{ENTRIES, EXPANDED, LIMIT, PER_FILE, Package};
use clap::Subcommand;
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Subcommand)]
pub enum Commands {
    /// Validate a theme directory or .devilstheme.zip.
    Validate { input: PathBuf },
    /// Validate and package an authoring directory.
    Bundle {
        input: PathBuf,
        #[arg(long)]
        out: Option<PathBuf>,
    },
    /// Build a standalone HTML preview beside the source.
    Preview {
        input: PathBuf,
        #[arg(long)]
        variant: Option<String>,
        #[arg(long)]
        out: Option<PathBuf>,
    },
    /// Publish or verify both generated JSON schemas.
    Schema {
        #[arg(long, default_value = "schema")]
        out: PathBuf,
        #[arg(long)]
        check: bool,
    },
}
fn bounded(path: &Path, limit: u64) -> Result<Vec<u8>> {
    ensure!(
        !path.is_symlink() && path.is_file(),
        "No links or special files: {}",
        path.display()
    );
    let mut data = Vec::new();
    fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut data)?;
    ensure!(
        data.len() as u64 <= limit,
        "Theme exceeds file or size limits."
    );
    Ok(data)
}
fn visit(
    root: &Path,
    dir: &Path,
    files: &mut BTreeMap<String, Vec<u8>>,
    total: &mut u64,
) -> Result<()> {
    for item in fs::read_dir(dir)? {
        let item = item?;
        if item.file_name() == ".git" {
            continue;
        }
        let path = item.path();
        let name = path
            .strip_prefix(root)?
            .to_str()
            .context("Non-UTF8 filename")?
            .replace(std::path::MAIN_SEPARATOR, "/");
        ensure!(bundle::valid_path(&name), "Invalid theme path: {name}");
        if item.file_type()?.is_dir() {
            visit(root, &path, files, total)?;
            continue;
        }
        ensure!(files.len() < ENTRIES, "Theme exceeds file or size limits.");
        let data = bounded(&path, PER_FILE)?;
        *total += data.len() as u64;
        ensure!(*total <= EXPANDED, "Theme exceeds file or size limits.");
        files.insert(name, data);
    }
    Ok(())
}
fn build(path: &Path) -> Result<Vec<u8>> {
    ensure!(!path.is_symlink(), "Theme paths cannot be symlinks.");
    if path.is_file() {
        return bounded(path, LIMIT);
    }
    let mut files = BTreeMap::new();
    visit(path, path, &mut files, &mut 0)?;
    devils_archives::write_bytes(&files)
}
fn destination(input: &Path, out: &Option<PathBuf>, suffix: &str) -> Result<PathBuf> {
    let mut path = input.as_os_str().to_os_string();
    path.push(suffix);
    let path = out.clone().unwrap_or_else(|| PathBuf::from(path));
    ensure!(
        path.to_string_lossy()
            .ends_with(suffix.trim_start_matches(".preview"))
            && !(path.exists() && path.canonicalize()? == input.canonicalize()?),
        "Choose a separate {suffix} output."
    );
    Ok(path)
}
impl Commands {
    pub fn run(self) -> Result<()> {
        let input = match &self {
            Self::Schema { out, check } => {
                for (filename, bytes) in [
                    (
                        "theme.schema.json",
                        include_bytes!(concat!(
                            env!("CARGO_MANIFEST_DIR"),
                            "/../../schema/theme.schema.json"
                        ))
                        .as_slice(),
                    ),
                    (
                        "theme-listing.schema.json",
                        include_bytes!(concat!(
                            env!("CARGO_MANIFEST_DIR"),
                            "/../../schema/theme-listing.schema.json"
                        ))
                        .as_slice(),
                    ),
                ] {
                    write(&out.join(filename), bytes, *check)?;
                }
                return Ok(());
            }
            Self::Validate { input } | Self::Bundle { input, .. } | Self::Preview { input, .. } => {
                input
            }
        };
        let bytes = build(input)?;
        let mut registry = Registry::default();
        let package = Package::read(&bytes, &mut registry)?;
        let theme = &package.theme;
        println!(
            "{} {} SHA-256 {}",
            theme["name"].as_str().unwrap_or_default(),
            theme["design"]["version"].as_str().unwrap_or_default(),
            bundle::digest(&bytes)
        );
        match &self {
            Self::Bundle { out, .. } => {
                let dest = destination(input, out, ".devilstheme.zip")?;
                write(&dest, &bytes, false)?;
                println!("{}", dest.display());
            }
            Self::Preview { out, variant, .. } => {
                let dest = destination(input, out, ".preview.html")?;
                let mut html = compiler::preview(theme, variant.as_deref())?;
                for asset in package.assets {
                    let url = format!("/api/theme-assets/{}", asset.hash);
                    let count = html.matches(&url).count();
                    if count > 0 {
                        let payload = format!(
                            "data:{};base64,{}",
                            asset.mime,
                            STANDARD.encode(&asset.data)
                        );
                        ensure!(
                            html.len()
                                .saturating_add(count.saturating_mul(payload.len()))
                                <= 40 << 20,
                            "Inline preview exceeds 40 MiB."
                        );
                        html = html.replace(&url, &payload);
                    }
                }
                write(&dest, html.as_bytes(), false)?;
                println!("{}", dest.display());
            }
            _ => {}
        }
        Ok(())
    }
}
