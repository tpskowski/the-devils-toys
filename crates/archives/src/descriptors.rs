//! Streaming writers put the CRC and sizes after the compressed bytes
//! (general purpose bit 3). The seekable zip reader trusts the directory,
//! so check those extra copies before accepting a streamed archive too.
use anyhow::{Context, Result, ensure};
use std::io::{Read, Seek, SeekFrom};
use zip::ZipArchive;

struct Descriptor {
    start: u64,
    crc: u32,
    packed: u64,
    size: u64,
}

impl Descriptor {
    fn matches(&self, bytes: &[u8]) -> bool {
        let Some(sizes) = bytes.strip_prefix(&self.crc.to_le_bytes()) else {
            return false;
        };
        // ZIP64 writers can choose 64-bit widths even for small entries.
        if let (Ok(packed), Ok(size)) = (u32::try_from(self.packed), u32::try_from(self.size))
            && sizes
                .strip_prefix(&packed.to_le_bytes())
                .is_some_and(|v| v.starts_with(&size.to_le_bytes()))
        {
            return true;
        }
        sizes
            .strip_prefix(&self.packed.to_le_bytes())
            .is_some_and(|v| v.starts_with(&self.size.to_le_bytes()))
    }

    fn check(&self, input: &mut (impl Read + Seek), boundary: u64) -> Result<()> {
        // At most a signature, a CRC and two 64-bit sizes. Never read
        // through the next local header or into the central directory.
        let mut buffer = [0; 24];
        let available = boundary
            .checked_sub(self.start)
            .context("Overlapping ZIP entries")?;
        let bytes = &mut buffer[..available.min(24) as usize];
        input.seek(SeekFrom::Start(self.start))?;
        input.read_exact(bytes)?;
        // The signature is optional and can itself be a valid CRC.
        ensure!(
            self.matches(bytes)
                || bytes
                    .strip_prefix(b"PK\x07\x08")
                    .is_some_and(|body| self.matches(body)),
            "ZIP data descriptor disagrees with the directory"
        );
        Ok(())
    }
}

pub(super) fn check(input: &mut (impl Read + Seek), count: usize) -> Result<()> {
    let mut zip = ZipArchive::new(&mut *input)?;
    ensure!(zip.len() == count, "Repeated or missing ZIP entry");
    let directory = zip.central_directory_start();
    let mut entries = Vec::with_capacity(count);
    for i in 0..count {
        let file = zip.by_index_raw(i)?;
        let descriptor = if file.flags().is_using_data_descriptor() {
            Some(Descriptor {
                start: file
                    .data_start()
                    .and_then(|v| v.checked_add(file.compressed_size()))
                    .context("Invalid ZIP descriptor offset")?,
                crc: file.crc32(),
                packed: file.compressed_size(),
                size: file.size(),
            })
        } else {
            None
        };
        entries.push((file.header_start(), descriptor));
    }
    drop(zip);
    entries.sort_unstable_by_key(|e| e.0);
    let mut boundary = directory;
    for (at, descriptor) in entries.into_iter().rev() {
        if let Some(descriptor) = descriptor {
            descriptor.check(input, boundary)?;
        }
        boundary = at;
    }
    input.rewind()?;
    Ok(())
}
