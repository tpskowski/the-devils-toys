//! Streaming I/O shared by the host and the authoring commands.
//!
//! An archive has two trust boundaries. We inspect *all* names and headers
//! before writing anything. We then measure the actual output of each decoder
//! instead of allocating buffers from the declared sizes.
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Cursor, Read, Seek, SeekFrom, Write};
use std::path::Path;
use zip::{CompressionMethod, ZipArchive, ZipWriter, write::SimpleFileOptions};

mod descriptors;
mod timestamps;
pub mod wire;

const CHUNK: usize = 256 * 1024;

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub bytes: u64,
    pub entries: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub compressed_size: u64,
    pub uncompressed_size: u64,
    pub header_offset: u64,
    pub method: u16,
}

/// Use the same path rules on every operating system. ZIP producers on
/// Windows sometimes use backslashes. Never use the unnormalized name for I/O.
pub fn checked_name(raw: &str) -> Result<String> {
    let name = raw.replace('\\', "/");
    let path = name.strip_suffix('/').unwrap_or(&name);
    ensure!(
        !path.is_empty()
            && !path.contains([':', '\0'])
            && path.split('/').all(|c| !c.is_empty()
                && c != ".."
                && c != "."
                && !c.ends_with([' ', '.'])
                && !c.chars().any(char::is_control)),
        "The archive holds an invalid entry or one that would write outside it: {raw:?}."
    );
    for part in path.split('/') {
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        ensure!(
            !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                && !(matches!(stem.get(..3), Some("COM" | "LPT"))
                    && stem.len() == 4
                    && stem.as_bytes()[3].is_ascii_digit()),
            "Reserved archive name: {raw:?}."
        );
    }
    Ok(name)
}

fn options(stored: bool, size: u64) -> SimpleFileOptions {
    let opts = SimpleFileOptions::default()
        .unix_permissions(0o644)
        .last_modified_time(zip::DateTime::default())
        .large_file(size >= u32::MAX as u64);
    if stored {
        opts.compression_method(CompressionMethod::Stored)
    } else {
        opts.compression_method(CompressionMethod::Deflated)
            .compression_level(Some(6))
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Source {
    Text { text: String },
    Upload { upload: String, stored: bool },
}

pub type Plan = BTreeMap<String, Source>;

/// The caller creates a private job directory with a snapshot of immutable
/// uploads. A job description can only refer to individual files in it.
pub fn write_plan(plan: &Plan, uploads: &Path, output: &mut (impl Write + Seek)) -> Result<()> {
    let mut writer = ZipWriter::new(output);
    let mut buf = vec![0u8; CHUNK];
    for (name, src) in plan {
        let name = checked_name(name)?;
        ensure!(!name.ends_with('/'), "Expected a file name");
        match src {
            Source::Text { text } => {
                writer.start_file(name, options(false, text.len() as u64))?;
                writer.write_all(text.as_bytes())?;
            }
            Source::Upload { upload, stored } => {
                ensure!(!checked_name(upload)?.contains('/'), "Invalid upload name");
                let path = uploads.join(upload);
                write_file(&mut writer, &name, &path, *stored, &mut buf)?;
            }
        }
    }
    writer.finish()?.flush()?;
    Ok(())
}

fn write_file<W: Write + Seek>(
    out: &mut ZipWriter<W>,
    name: &str,
    path: &Path,
    stored: bool,
    buf: &mut [u8],
) -> Result<()> {
    ensure!(
        path.symlink_metadata()?.is_file(),
        "Expected a regular file for {name}"
    );
    let mut src = File::open(path)?;
    let len = src.metadata()?.len();
    out.start_file(name, options(stored, len))?;
    copy_exact(&mut src, out, len, buf).with_context(|| format!("Writing {name}"))?;
    Ok(())
}

pub fn store_media(name: &str) -> bool {
    matches!(
        name.rsplit('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "jpg" | "jpeg" | "webp" | "png" | "mp3" | "ogg" | "wav"
    )
}

pub fn write_directory(root: &Path, out: &mut (impl Write + Seek), limits: Limits) -> Result<()> {
    let mut zip = ZipWriter::new(out);
    let mut buf = vec![0; CHUNK];
    let mut remaining = limits.bytes;
    let mut count = 0;
    for file in walkdir::WalkDir::new(root)
        .follow_root_links(false)
        .sort_by_file_name()
    {
        let file = file?;
        if file.file_type().is_dir() || file.file_name() == ".gitkeep" {
            continue;
        }
        ensure!(
            file.file_type().is_file(),
            "Only regular files can be included"
        );
        count += 1;
        ensure!(count <= limits.entries, "Too many files");
        remaining = remaining
            .checked_sub(file.metadata()?.len())
            .context("Campaign exceeds the size limit")?;
        let name = checked_name(
            file.path()
                .strip_prefix(root)?
                .to_str()
                .context("Non-UTF8 filename")?,
        )?;
        write_file(&mut zip, &name, file.path(), store_media(&name), &mut buf)?;
    }
    zip.finish()?.flush()?;
    Ok(())
}

pub fn write_bytes(files: &BTreeMap<String, Vec<u8>>) -> Result<Vec<u8>> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, contents) in files {
        let name = checked_name(name)?;
        writer.start_file(&name, options(store_media(&name), contents.len() as u64))?;
        writer.write_all(contents)?;
    }
    Ok(writer.finish()?.into_inner())
}

pub fn pack_job(dir: &Path) -> Result<u64> {
    let plan: Plan = serde_json::from_reader(BufReader::new(File::open(dir.join("plan.json"))?))?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    write_plan(
        &plan,
        &dir.join("files"),
        &mut BufWriter::new(tmp.as_file_mut()),
    )?;
    let file = tmp.persist_noclobber(dir.join("campaign.zip"))?;
    Ok(file.metadata()?.len())
}

fn copy_exact(
    src: &mut impl Read,
    dst: &mut impl Write,
    expected: u64,
    buf: &mut [u8],
) -> Result<()> {
    let mut left = expected;
    loop {
        let n = src.read(buf)?;
        if n == 0 {
            break;
        }
        left = left
            .checked_sub(n as u64)
            .context("Archive entry exceeds its declared size or size limit")?;
        dst.write_all(&buf[..n])?;
    }
    ensure!(left == 0, "Archive entry is shorter than its declared size");
    Ok(())
}

// Bound directory allocation before handing the file to a general ZIP parser.
// Always read the 64-bit record when a legacy value is the sentinel.
fn inspect_directory(r: &mut (impl Read + Seek), limits: Limits) -> Result<(usize, bool)> {
    let len = r.seek(SeekFrom::End(0))?;
    ensure!(len >= 22, "Too small to be a zip archive");
    let n = len.min(22 + u16::MAX as u64);
    r.seek(SeekFrom::Start(len - n))?;
    let mut tail = vec![0; n as usize];
    r.read_exact(&mut tail)?;
    let at = (0..=tail.len() - 22)
        .rev()
        .find(|&i| {
            tail[i..i + 4] == *b"PK\x05\x06"
                && i + 22 + u16::from_le_bytes([tail[i + 20], tail[i + 21]]) as usize == tail.len()
        })
        .context("Archive has no end-of-central-directory record")?;
    let e = &tail[at..];
    let count = u16::from_le_bytes(e[10..12].try_into()?);
    let size = u32::from_le_bytes(e[12..16].try_into()?);
    let offset = u32::from_le_bytes(e[16..20].try_into()?);
    let (count, size, offset) = if count == u16::MAX || size == u32::MAX || offset == u32::MAX {
        let mut loc = [0; 20];
        r.seek(SeekFrom::Start(
            (len - n + at as u64)
                .checked_sub(20)
                .context("Missing ZIP64 locator")?,
        ))?;
        r.read_exact(&mut loc)?;
        ensure!(&loc[..4] == b"PK\x06\x07", "Missing ZIP64 locator");
        let mut rec = [0; 56];
        r.seek(SeekFrom::Start(u64::from_le_bytes(loc[8..16].try_into()?)))?;
        r.read_exact(&mut rec)?;
        ensure!(&rec[..4] == b"PK\x06\x06", "Missing ZIP64 directory");
        (
            u64::from_le_bytes(rec[32..40].try_into()?),
            u64::from_le_bytes(rec[40..48].try_into()?),
            u64::from_le_bytes(rec[48..56].try_into()?),
        )
    } else {
        (count as u64, size as u64, offset as u64)
    };
    ensure!(
        count <= limits.entries as u64,
        "The archive has too many files"
    );
    ensure!(
        size <= len && offset <= len - size && size <= 64 << 20,
        "Invalid or excessive ZIP directory"
    );
    r.seek(SeekFrom::Start(offset))?;
    let mut left = size;
    let mut streamed = false;
    for _ in 0..count {
        let mut h = [0; 46];
        r.read_exact(&mut h)?;
        ensure!(&h[..4] == b"PK\x01\x02", "Malformed ZIP directory");
        streamed |= h[8] & 8 != 0;
        // Check the high type bits even if a writer labels itself DOS.
        // A reader on a different platform may interpret them as Unix mode.
        ensure!(
            matches!(h[41] >> 4, 0 | 4 | 8) && h[8] & 1 == 0,
            "Archive links, special files and encryption are forbidden"
        );
        let extra: u64 = [28, 30, 32]
            .into_iter()
            .map(|i| u16::from_le_bytes([h[i], h[i + 1]]) as u64)
            .sum();
        left = left
            .checked_sub(46 + extra)
            .context("Truncated ZIP directory")?;
        r.seek(SeekFrom::Current(extra as i64))?;
    }
    ensure!(left == 0, "ZIP directory count does not match its entries");
    r.rewind()?;
    Ok((count as usize, streamed))
}

pub struct CheckedZip<R> {
    reader: ZipArchive<timestamps::Source<R>>,
    files: Vec<(usize, Entry)>,
    pub size: u64,
}

impl<R: Read + Seek> CheckedZip<R> {
    pub fn open(mut source: R, limits: Limits) -> Result<Self> {
        let (count, streamed) = inspect_directory(&mut source, limits)?;
        if streamed {
            descriptors::check(&mut source, count)?;
        }
        let reader = timestamps::open(source, count)?;
        let mut files = Vec::new();
        let mut names = HashSet::new();
        let mut size = 0u64;
        for idx in 0..count {
            let file = reader.by_index_data(idx)?;
            let name = checked_name(std::str::from_utf8(file.name_raw())?)?;
            ensure!(names.insert(name.clone()), "Repeated archive entry: {name}");
            ensure!(
                !file.is_symlink()
                    && !file.encrypted()
                    && file
                        .unix_mode()
                        .is_none_or(|mode| matches!(mode & 0o170000, 0 | 0o040000 | 0o100000)),
                "Links, special files and encrypted files are not supported"
            );
            if file.is_dir() {
                ensure!(file.size() == 0, "Unexpected directory contents");
                continue;
            }
            let method = match file.compression() {
                CompressionMethod::Stored => 0,
                CompressionMethod::Deflated => 8,
                _ => bail!("Unsupported compression in {name}"),
            };
            size = size
                .checked_add(file.size())
                .context("Invalid archive length")?;
            ensure!(size <= limits.bytes, "Archive exceeds the size limit");
            files.push((
                idx,
                Entry {
                    name,
                    uncompressed_size: file.size(),
                    compressed_size: file.compressed_size(),
                    method,
                    header_offset: file.header_start(),
                },
            ));
        }
        Ok(Self {
            reader,
            files,
            size,
        })
    }

    /// Unnormalized names, including directories, for stricter per-format checks.
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.reader
            .file_names_raw()
            .map(|s| std::str::from_utf8(s).expect("entry names validated by CheckedZip::open"))
    }
    pub fn entries(&self) -> impl Iterator<Item = &Entry> {
        self.files.iter().map(|(_, entry)| entry)
    }

    fn unpack(&mut self, mut dest: impl FnMut(&str) -> Result<Box<dyn Write>>) -> Result<()> {
        let mut buf = vec![0; CHUNK];
        for (idx, entry) in &self.files {
            let mut file = self.reader.by_index(*idx)?;
            let mut target = dest(&entry.name)?;
            copy_exact(&mut file, &mut target, entry.uncompressed_size, &mut buf)?;
            target.flush()?;
        }
        Ok(())
    }

    /// Extract only into a new directory. The guard removes every partial file
    /// on failure and is disarmed only once the whole tree is ready.
    pub fn extract(&mut self, directory: &Path) -> Result<()> {
        ensure!(
            !directory.try_exists()?,
            "Extraction directory already exists"
        );
        let stage = tempfile::tempdir_in(directory.parent().context("Missing stage parent")?)?;
        self.unpack(|name| {
            let path = stage.path().join(name);
            fs::create_dir_all(path.parent().context("Invalid stage path")?)?;
            Ok(Box::new(File::create_new(path)?))
        })?;
        fs::rename(stage.path(), directory)?;
        Ok(())
    }

    pub fn into_files(mut self) -> Result<BTreeMap<String, Vec<u8>>> {
        let mut result = BTreeMap::new();
        let mut buf = vec![0; CHUNK];
        for (idx, entry) in &self.files {
            let mut file = self.reader.by_index(*idx)?;
            let mut body = Vec::new();
            copy_exact(&mut file, &mut body, entry.uncompressed_size, &mut buf)?;
            result.insert(entry.name.to_owned(), body);
        }
        Ok(result)
    }
}

pub fn open_file(path: &Path, limits: Limits) -> Result<CheckedZip<BufReader<File>>> {
    CheckedZip::open(BufReader::new(File::open(path)?), limits)
}

pub fn read_tar_gz(bytes: &[u8], limits: Limits) -> Result<BTreeMap<String, Vec<u8>>> {
    let decoder = flate2::read::MultiGzDecoder::new(bytes);
    let mut tar = tar::Archive::new(decoder.take(limits.bytes.saturating_add(1)));
    let mut result = BTreeMap::new();
    let mut buf = vec![0; CHUNK];
    for (idx, value) in tar.entries()?.enumerate() {
        ensure!(
            idx < limits.entries,
            "Too many entries in repository archive"
        );
        let mut entry = value?;
        let name = checked_name(entry.path()?.to_str().context("Invalid tar filename")?)?;
        if entry.header().entry_type().is_dir() {
            continue;
        }
        ensure!(
            entry.header().entry_type().is_file(),
            "Unsupported tar entry type"
        );
        let size = entry.size();
        ensure!(size <= limits.bytes, "Archive exceeds the size limit");
        let mut body = Vec::new();
        copy_exact(&mut entry, &mut body, size, &mut buf)?;
        ensure!(result.insert(name, body).is_none(), "Duplicate tar entry");
    }
    let mut remaining = tar.into_inner();
    io::copy(&mut remaining, &mut io::sink())?;
    ensure!(remaining.limit() > 0, "Archive exceeds the size limit");
    Ok(result)
}

pub fn digest(path: &Path) -> Result<String> {
    use sha2::{Digest, Sha256};
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    io::copy(&mut file, &mut hasher)?;
    Ok(format!("{:x}", hasher.finalize()))
}
