//! Portable file names and byte-preserving Wiki edits. The editor's remark
//! parser reports UTF-16 offsets, so never slice Rust strings at those values.
mod syntax;
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
pub use syntax::{Syntax, fragments};

pub fn slug(title: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let name = title
        .nfkd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .collect::<String>()
        .to_lowercase();
    let mut root = name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    root.truncate(80);
    if root.is_empty() { "page".into() } else { root }
}
pub fn safe_name(name: &str) -> bool {
    if name.is_empty()
        || name.ends_with(['.', ' '])
        || name.chars().any(|c| {
            matches!(
                c,
                '\0'..='\x1f' | '\x7f' | '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
            )
        })
    {
        return false;
    }
    let stem = name.split('.').next().unwrap_or_default().to_uppercase();
    !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !matches!(
            stem.as_bytes(),
            [b'C', b'O', b'M', b'1'..=b'9'] | [b'L', b'P', b'T', b'1'..=b'9']
        )
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Span {
    pub kind: String,
    pub target: String,
    pub label: String,
    pub start: usize,
    pub end: usize,
}
pub fn replace<'a>(
    source: &str,
    edits: impl IntoIterator<Item = (&'a Span, &'a str)>,
) -> Result<String> {
    replace_ranges(
        source,
        edits.into_iter().map(|(span, v)| (span.start, span.end, v)),
    )
}

fn replace_ranges<'a>(
    source: &str,
    edits: impl IntoIterator<Item = (usize, usize, &'a str)>,
) -> Result<String> {
    let original = source.encode_utf16().collect::<Vec<_>>();
    let mut text = Vec::with_capacity(original.len());
    let mut next = 0;
    for (start, end, label) in edits {
        ensure!(
            next <= start && start <= end && end <= original.len(),
            "Invalid Wiki directive position"
        );
        text.extend_from_slice(&original[next..start]);
        text.extend(label.encode_utf16());
        next = end;
    }
    text.extend_from_slice(&original[next..]);
    Ok(String::from_utf16(&text)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_and_labels() {
        assert_eq!(slug("  Éclair ! ⛰"), "eclair");
        assert_eq!(slug("あ"), "page");
        assert!(safe_name("a (b).md"));
        for bad in [
            "",
            "../",
            "prN.md",
            " COM1. ",
            "CON",
            "lpt9.info",
            "a\\b",
            "test:1",
            "final.",
        ] {
            assert!(!safe_name(bad))
        }
        let span = Span {
            kind: "pc".into(),
            label: "🏡".into(),
            target: "1".into(),
            start: 2,
            end: 5,
        };
        assert_eq!(
            replace("👑abc\r\n", [(&span, span.label.as_str())]).unwrap(),
            "👑🏡\r\n"
        );
        assert!(replace("abc", [(&span, "bad")]).is_err());
    }
}
