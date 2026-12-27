//! Deterministic rules used on the server, command line and in browser builds.
//! No SQLite handles, credentials, I/O or random draws live here.
pub mod tables;

use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

pub fn room_slug(name: &str) -> String {
    static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{M}+").unwrap());
    static WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]+").unwrap());
    let text = name.nfkd().collect::<String>().to_lowercase();
    let unmarked = MARKS.replace_all(&text, "");
    let slug = WORDS
        .find_iter(&unmarked)
        .map(|m| m.as_str())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() { "room".into() } else { slug }
}
#[cfg(test)]
mod tests {
    #[test]
    fn unicode_slugs() {
        assert_eq!(super::room_slug("  L'Île – 天空 ①!"), "l-ile-天空-1");
        assert_eq!(super::room_slug("🗡️"), "room");
    }
}
