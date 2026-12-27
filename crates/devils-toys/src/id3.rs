//! ID3v1/1.1 fallback and v2.2–2.4 text frames. Skip pictures and audio
//! without allocating them. A malformed optional tag never rejects a song.
use anyhow::Result;
use serde::Serialize;
use std::{
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom},
    path::Path,
};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tags {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    track_no: Option<u16>,
}
fn number(bytes: &[u8], sync: bool) -> u64 {
    bytes.iter().fold(0, |n, &b| {
        if sync {
            (n << 7) | u64::from(b & 127)
        } else {
            (n << 8) | u64::from(b)
        }
    })
}
fn clean(text: String) -> Option<String> {
    let joined = text
        .split('\0')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" / ");
    let out = joined
        .trim_end()
        .strip_suffix('/')
        .unwrap_or(&joined)
        .trim();
    (!out.is_empty()).then(|| out.to_owned())
}
fn latin(bytes: &[u8]) -> Option<String> {
    clean(bytes.iter().copied().map(char::from).collect())
}
fn decode(frame: &[u8]) -> Option<String> {
    let (&kind, text) = frame.split_first()?;
    match kind {
        0 => latin(text),
        3 => clean(String::from_utf8_lossy(text).into_owned()),
        1 | 2 => {
            let (body, big) = match (kind, text) {
                (1, [255, 254, rest @ ..]) => (rest, false),
                (1, [254, 255, rest @ ..]) => (rest, true),
                _ => (text, kind == 2),
            };
            let chars = body
                .as_chunks::<2>()
                .0
                .iter()
                .map(|c| {
                    if big {
                        u16::from_be_bytes(*c)
                    } else {
                        u16::from_le_bytes(*c)
                    }
                })
                .collect::<Vec<_>>();
            clean(String::from_utf16_lossy(&chars))
        }
        _ => None,
    }
}
pub fn read(path: &Path) -> Result<Tags> {
    parse(BufReader::new(File::open(path)?))
}
fn parse(mut stream: impl Read + Seek) -> Result<Tags> {
    let mut result = Tags::default();
    let len = stream.seek(SeekFrom::End(0))?;
    if len >= 128 {
        stream.seek(SeekFrom::End(-128))?;
        let mut tag = [0; 128];
        stream.read_exact(&mut tag)?;
        if &tag[..3] == b"TAG" {
            result.title = latin(&tag[3..33]);
            result.artist = latin(&tag[33..63]);
            result.album = latin(&tag[63..93]);
            if tag[125] == 0 && tag[126] != 0 {
                result.track_no = Some(u16::from(tag[126]));
            }
        }
    }
    if len < 10 {
        return Ok(result);
    }
    stream.rewind()?;
    let mut header = [0; 10];
    stream.read_exact(&mut header)?;
    let version = header[3];
    if &header[..3] != b"ID3" || !(2..=4).contains(&version) {
        return Ok(result);
    }
    let limit = len.min(10 + number(&header[6..10], true));
    let mut index = 10;
    if version >= 3 && header[5] & 0x40 != 0 && limit >= 14 {
        let mut extended = [0; 4];
        stream.read_exact(&mut extended)?;
        index += number(&extended, version == 4) + if version == 3 { 4 } else { 0 };
    }
    let (id_size, size) = if version == 2 { (3, 6) } else { (4, 10) };
    while index + size as u64 <= limit {
        stream.seek(SeekFrom::Start(index))?;
        stream.read_exact(&mut header[..size])?;
        let id = &header[..id_size];
        if !id
            .iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        {
            break;
        }
        let frame = number(&header[id_size..2 * id_size], version == 4);
        index += size as u64 + frame;
        if frame == 0 || index > limit {
            break;
        }
        if frame > 1024 * 1024
            || !matches!(
                id,
                b"TIT2" | b"TT2" | b"TPE1" | b"TP1" | b"TALB" | b"TAL" | b"TRCK" | b"TRK"
            )
        {
            continue;
        }
        let mut buf = vec![0; frame as usize];
        stream.read_exact(&mut buf)?;
        if let Some(value) = decode(&buf) {
            match id {
                b"TIT2" | b"TT2" => result.title = Some(value),
                b"TPE1" | b"TP1" => result.artist = Some(value),
                b"TALB" | b"TAL" => result.album = Some(value),
                _ => {
                    if let Ok(n) = value
                        .chars()
                        .take(4)
                        .take_while(char::is_ascii_digit)
                        .collect::<String>()
                        .parse::<u16>()
                        && n > 0
                    {
                        result.track_no = Some(n);
                    }
                }
            }
        }
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_and_unicode() {
        let mut data = vec![0u8; 200];
        data[..10].copy_from_slice(b"ID3\x03\0\0\0\0\0\x11");
        data[10..20].copy_from_slice(b"TIT2\0\0\0\x07\0\0");
        data[20..27].copy_from_slice(&[1, 254, 255, 0, 65, 0, 66]);
        data[72..75].copy_from_slice(b"TAG");
        data[105..109].copy_from_slice(b"Band");
        data[198] = 2;
        let tags = parse(std::io::Cursor::new(data)).unwrap();
        assert_eq!(tags.title.as_deref(), Some("AB"));
        assert_eq!(tags.artist.as_deref(), Some("Band"));
        assert_eq!(tags.track_no, Some(2));
    }
}
