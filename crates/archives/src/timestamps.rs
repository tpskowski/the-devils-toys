//! Older table, system and campaign exports used fflate's default mtime.
//! It samples the clock separately for local and central headers. A change
//! of DOS clock tick (two seconds) can therefore make its own ZIP fail
//! strict validation. We never restore a file's mtime.
//!
//! Keep the ordinary path unchanged. On this specific error, validate a
//! read-only view in which only the four DOS clock bytes in each affected
//! central header match its local header. All of zip's structural checks
//! still run, including the checks *after* the timestamp comparison.
//! Neither local headers nor compressed payloads are rewritten.
use anyhow::{Context, Result, ensure};
use std::io::{self, Read, Seek, SeekFrom};
use zip::{DateTime, ZipArchive, result::ZipError};

pub(super) struct Source<R> {
    raw: R,
    times: Vec<(u64, [u8; 4])>,
}

impl<R: Seek> Seek for Source<R> {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        self.raw.seek(pos)
    }
}

impl<R: Read + Seek> Read for Source<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.times.is_empty() {
            return self.raw.read(buf);
        }
        let start = self.raw.stream_position()?;
        let n = self.raw.read(buf)?;
        let end = start + n as u64;
        let first = self.times.partition_point(|(at, _)| *at + 4 <= start);
        for &(at, stamp) in &self.times[first..] {
            if at >= end {
                break;
            }
            // Reads may split a header in the middle of either 16-bit field.
            for i in start.max(at)..end.min(at + 4) {
                buf[(i - start) as usize] = stamp[(i - at) as usize];
            }
        }
        Ok(n)
    }
}

fn stamp(r: &mut (impl Read + Seek), at: u64) -> io::Result<[u8; 4]> {
    let mut bytes = [0; 4];
    r.seek(SeekFrom::Start(at))?;
    r.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn valid(t: [u8; 4]) -> bool {
    DateTime::try_from_msdos(
        u16::from_le_bytes([t[2], t[3]]),
        u16::from_le_bytes([t[0], t[1]]),
    )
    .is_ok()
}

pub(super) fn open<R: Read + Seek>(raw: R, count: usize) -> Result<ZipArchive<Source<R>>> {
    let mut reader = ZipArchive::new(Source {
        raw,
        times: Vec::new(),
    })?;
    ensure!(count == reader.len(), "Repeated or missing ZIP entry");
    match reader.validate_header_consistency() {
        Ok(()) => return Ok(reader),
        Err(ZipError::InvalidArchive(reason))
            if reason
                .starts_with("header inconsistency detected: last modified time mismatch for ") => {
        }
        Err(error) => return Err(error.into()),
    }
    let directory = reader.central_directory_start();
    let mut offsets = Vec::with_capacity(count);
    for i in 0..count {
        let entry = reader.by_index_data(i)?;
        let local = entry.header_start();
        let central = entry.central_header_start();
        ensure!(
            local.checked_add(30).is_some_and(|end| end <= directory)
                && central >= directory
                && central.checked_add(46).is_some(),
            "Invalid ZIP header locations"
        );
        offsets.push((local + 10, central + 12));
    }
    let mut source = reader.into_inner();
    for &(local, central) in &offsets {
        let a = stamp(&mut source.raw, local)?;
        let b = stamp(&mut source.raw, central)?;
        if a != b {
            ensure!(valid(a) && valid(b), "Invalid ZIP modification time");
            source.times.push((central, a));
        }
    }
    ensure!(
        !source.times.is_empty(),
        "Inconsistent ZIP modification times"
    );
    source.times.sort_unstable_by_key(|f| f.0);
    source.rewind()?;
    let mut checked = ZipArchive::new(source).context("Cannot read original ZIP directory")?;
    ensure!(
        checked.len() == count && checked.central_directory_start() == directory,
        "ZIP directory changed"
    );
    for (i, (local, central)) in offsets.into_iter().enumerate() {
        let entry = checked.by_index_data(i)?;
        ensure!(
            entry.header_start() == local - 10 && entry.central_header_start() == central - 12,
            "ZIP header positions changed"
        );
    }
    checked.validate_header_consistency()?;
    Ok(checked)
}
