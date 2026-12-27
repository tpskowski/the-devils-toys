//! Small scanners for the Markdown markers recognized by the editor. These
//! avoid shipping a general regular expression engine to browsers. In
//! particular, an annotated row ends at an ASCII word boundary, just as in JS.
use super::SIDES;

pub(super) fn space(c: char) -> bool {
    c == '\u{feff}' || c != '\u{85}' && c.is_whitespace()
}
fn start(s: &str) -> &str {
    s.trim_start_matches(space)
}
pub(super) fn trim(s: &str) -> &str {
    s.trim_matches(space)
}
fn keyword<'a>(s: &'a str, k: &str) -> Option<&'a str> {
    s.get(..k.len())?
        .eq_ignore_ascii_case(k)
        .then(|| start(&s[k.len()..]))
}
fn number(s: &str) -> Option<(i64, &str)> {
    let mut n = 0;
    let mut size = 0;
    for digit in s.bytes().take(3).take_while(u8::is_ascii_digit) {
        n = n * 10 + (digit - b'0') as i64;
        size += 1;
    }
    (size > 0).then_some((n, &s[size..]))
}
fn word(s: &str) -> bool {
    s.as_bytes()
        .first()
        .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

pub fn row_range(label: &str, annotated: bool) -> Option<(i64, i64)> {
    let (low, rest) = number(trim(label))?;
    if rest.is_empty() {
        return Some((low, low));
    }
    let tail = start(rest);
    let range = tail
        .strip_prefix(['-', '–', '—'])
        .and_then(|s| number(start(s)));
    // A full match always wins over an annotated prefix. Only the first
    // number may be followed by whitespace before a modifier.
    let (high, end) = range.unwrap_or((low, tail));
    let closed = |high| (low.min(high), low.max(high));
    match end {
        "" => return Some(closed(high)),
        "+" => return Some((low, 1000)),
        "-" => return Some((-1000, low)),
        _ if !annotated => return None,
        _ => {}
    }
    // A failed second number or sign can still leave a valid prefix.
    for (n, s, after_digit) in range
        .map(|(n, s)| (n, s, true))
        .into_iter()
        .chain([(low, tail, tail.len() == rest.len()), (low, rest, true)])
    {
        if let Some(stripped) = s.strip_prefix(['+', '-'])
            && word(stripped)
        {
            return Some(if s.starts_with('+') {
                (low, 1000)
            } else {
                (-1000, low)
            });
        }
        if word(s) != after_digit {
            return Some(closed(n));
        }
    }
    None
}

pub(super) fn heading(line: &str) -> Option<(usize, &str)> {
    let level = line.bytes().take(7).take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let rest = &line[level..];
    if !rest.starts_with(space) {
        return None;
    }
    let text = trim(rest);
    // The source expression requires a nonempty capture before trimming.
    if text.is_empty() && !rest.chars().skip(1).any(|c| !line_break(c)) {
        return None;
    }
    (!text.contains(line_break)).then_some((level, text))
}
pub(super) fn line_break(c: char) -> bool {
    matches!(c, '\r' | '\n' | '\u{2028}' | '\u{2029}')
}
pub(super) fn tags(line: &str) -> Option<&str> {
    let body = trim(line).strip_prefix("<!--")?.strip_suffix("-->")?;
    let labels = keyword(start(body), "tags:")?;
    (!labels.contains('>')).then_some(trim(labels))
}

// The returned offset is the identifier's byte position relative to the
// opening '<'. A tag's spacing and capitalization are never rewritten.
pub(super) fn link(comment: &str) -> Option<(usize, &str, usize)> {
    let item = keyword(start(comment.strip_prefix("<!--")?), "next-table:")?;
    let offset = comment.len() - item.len();
    if !item.as_bytes().first()?.is_ascii_alphanumeric() {
        return None;
    }
    let end = item
        .bytes()
        .take_while(|b| b.is_ascii_alphanumeric() || *b == b'-')
        .count();
    // Without a separating space the final two hyphens close the comment.
    let end = if item[end..].starts_with('>') && item[..end].ends_with("--") {
        end - 2
    } else {
        end
    };
    let tail = start(&item[end..]).strip_prefix("-->")?;
    Some((offset, &item[..end], comment.len() - tail.len()))
}

fn valid_side(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 3
        && !s.starts_with('0')
        && s.bytes().all(|c| c.is_ascii_digit())
        && s.parse::<i64>().is_ok_and(|side| SIDES.contains(&side))
}
pub(super) fn dice(s: &str) -> Option<String> {
    let mut compact = s.chars().filter(|&c| !space(c)).collect::<String>();
    compact.make_ascii_lowercase();
    let (n, side) = compact.split_once('d')?;
    (n.len() <= 2 && n.bytes().all(|b| b.is_ascii_digit()) && valid_side(side)).then_some(compact)
}
pub(super) fn marker(s: &str) -> Option<String> {
    s.split('(').skip(1).find_map(|part| {
        let side = keyword(start(part), "d")?.split_once(')')?.0;
        let side = trim(side);
        valid_side(side).then(|| format!("d{side}"))
    })
}

pub(super) fn key(name: &str) -> String {
    let mut key = String::with_capacity(name.len());
    let mut dash = false;
    for byte in name.to_lowercase().bytes() {
        if byte.is_ascii_alphanumeric() {
            if dash {
                key.push('-');
            }
            key.push(byte as char);
            dash = false;
        } else if !key.is_empty() {
            dash = true;
        }
    }
    if key.is_empty() { "table".into() } else { key }
}
