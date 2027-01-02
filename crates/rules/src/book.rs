//! Reading source headings, priced rows and rulebook gear in author order.
//! Keep written damage and range labels, even when no single roll can express them.
mod matcher;
use anyhow::{Context, Result};
use matcher::Pattern;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::LazyLock};

pub fn slug(value: &str) -> String {
    static OTHER: LazyLock<Regex> = LazyLock::new(|| Regex::new("[^a-z0-9]+").unwrap());
    OTHER
        .replace_all(&value.to_lowercase(), "-")
        .trim_matches('-')
        .to_owned()
}
pub fn heading(line: &str) -> Option<(usize, &str)> {
    let title = line.trim_start_matches('#');
    let n = line.len() - title.len();
    (n > 0 && title.starts_with(char::is_whitespace) && !title.trim().is_empty())
        .then(|| (n, title.trim()))
}
/// Select a set of headings with their descendants, or hide those subtrees.
/// A heading at the previous owner's level (or higher) always resets it.
pub fn sections(markdown: &str, headings: &[String], include: bool) -> String {
    let keys: HashSet<_> = headings.iter().map(|s| s.trim().to_lowercase()).collect();
    let mut level = 0;
    markdown
        .split('\n')
        .filter(|line| {
            if let Some((depth, label)) = heading(line)
                && depth <= 6
            {
                if depth <= level {
                    level = 0;
                }
                if level == 0 && keys.contains(&label.to_lowercase()) {
                    level = depth;
                }
            }
            (level != 0) == include
        })
        .collect::<Vec<_>>()
        .join("\n")
}
pub fn section<'a>(lines: &'a [&'a str], name: &str) -> &'a [&'a str] {
    let key = name.to_lowercase();
    for (i, line) in lines.iter().enumerate() {
        if let Some((n, title)) = heading(line)
            && title.to_lowercase() == key
        {
            let rest = &lines[i + 1..];
            let end = rest
                .iter()
                .position(|s| heading(s).is_some_and(|h| h.0 <= n))
                .unwrap_or(rest.len());
            return &rest[..end];
        }
    }
    &[]
}
fn plain(s: &str) -> String {
    s.replace("**", "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn cells(line: &str) -> Option<Vec<&str>> {
    let s = line.trim().strip_prefix('|')?;
    Some(
        s.strip_suffix('|')
            .unwrap_or(s)
            .split('|')
            .map(str::trim)
            .collect(),
    )
}
pub struct Price<'a> {
    pub category: String,
    pub cell: &'a str,
    pub cost: String,
}
pub fn prices<'a>(lines: &'a [&'a str]) -> Vec<Price<'a>> {
    static DIVIDER: LazyLock<Regex> = LazyLock::new(|| Regex::new("^:?-{2,}:?$").unwrap());
    let mut items = Vec::new();
    let mut i = 0;
    while i + 1 < lines.len() {
        let header = cells(lines[i]);
        i += 1;
        let Some(header) =
            header.filter(|c| c.len() >= 2 && plain(c[1]).eq_ignore_ascii_case("cost"))
        else {
            continue;
        };
        if !cells(lines[i]).is_some_and(|v| v.iter().all(|s| DIVIDER.is_match(s))) {
            continue;
        }
        let category = plain(header[0]);
        i += 1;
        while let Some(row) = lines.get(i).and_then(|s| cells(s)) {
            for pair in row.chunks(2).take(header.len() / 2) {
                items.push(Price {
                    category: category.clone(),
                    cell: pair[0],
                    cost: plain(pair.get(1).copied().unwrap_or_default()),
                });
            }
            i += 1;
        }
    }
    items
}

pub fn split_label(text: &str) -> (&str, &str, &str) {
    let text = text.trim();
    let Some(open) = text.find('(') else {
        return (text, "", "");
    };
    let mut depth = 1;
    for (index, c) in text[open + 1..].char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    let end = open + index + 1;
                    return (
                        text[..open].trim(),
                        text[open + 1..end].trim(),
                        text[end + 1..].trim(),
                    );
                }
            }
            _ => {}
        }
    }
    (text, "", "")
}
pub fn split_cell(cell: &str) -> (String, String, String) {
    let (head, tail) = cell
        .trim_start()
        .strip_prefix("**")
        .and_then(|s| s.split_once("**"))
        .filter(|(s, _)| !s.is_empty())
        .unwrap_or((cell, ""));
    let head = plain(head);
    let (name, spec, trailing) = split_label(&head);
    let detail = format!("{trailing} {}", plain(tail));
    let detail = detail.trim();
    (
        name.strip_suffix(':').unwrap_or(name).into(),
        spec.into(),
        detail.strip_prefix(':').unwrap_or(detail).trim().into(),
    )
}
pub fn slot_types(spec: &str) -> Vec<String> {
    static SOCKET: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(?:[0-9]+\s+)?(.+?)\s+Sockets?(?:\s*,|$)").unwrap());
    static SPLIT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\s*(?:&|\band\b)\s*").unwrap());
    SOCKET
        .captures(spec)
        .map(|m| {
            SPLIT
                .split(&m[1])
                .map(slug)
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}
const DICE: &str = r"[0-9]*[dD][0-9]+(?:\s*\+\s*[0-9]*[dD][0-9]+)*";
pub fn damage(spec: &str) -> Option<&str> {
    static DIE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(&format!(r"(?-u:\b){DICE}(?-u:\b)")).unwrap());
    static COUNT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^(?:uses?|usage|charges?|rounds?|hours?|days?|minutes?|turns?|feet|foot|ft|metres?|meters?|slots?|inventory|temporary|light|people|person)(?-u:\b)").unwrap()
    });
    DIE.find_iter(spec)
        .find(|m| {
            !COUNT.is_match(
                spec[m.end()..].trim_start_matches(|c: char| c.is_whitespace() || c == ','),
            )
        })
        .map(|m| m.as_str())
}
pub fn traits(spec: &str) -> Vec<&str> {
    static PREFIX: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(
            r"(?i)^\s*{DICE}(?:\s+or\s+{DICE})*(?:\s+(?:damage|dmg))?\s*"
        ))
        .unwrap()
    });
    spec.split(',')
        .map(|term| term[PREFIX.find(term).map_or(0, |m| m.end())..].trim())
        .filter(|s| !s.is_empty())
        .collect()
}
pub fn damage_expression(damage: &str, highest: bool) -> Option<String> {
    let mut first = None;
    let mut count = 0u32;
    for term in damage.trim().split('+') {
        let (pool, faces) = term.trim().split_once(['d', 'D'])?;
        if !pool
            .bytes()
            .chain(faces.bytes())
            .all(|c| c.is_ascii_digit())
        {
            return None;
        }
        let sides = faces.parse::<u32>().ok()?;
        if !matches!(sides, 4 | 6 | 8 | 10 | 12 | 20 | 44 | 66 | 100)
            || *first.get_or_insert(sides) != sides
        {
            return None;
        }
        count = count.checked_add(if pool.is_empty() {
            1
        } else {
            pool.parse().ok()?
        })?;
    }
    if !(1..=20).contains(&count) {
        return None;
    }
    let suffix = if highest && damage.contains('+') {
        "kh1"
    } else {
        ""
    };
    Some(format!("{count}d{}{suffix}", first?))
}
pub const MELEE_RANGE: &str = "Melee";
pub const UNKNOWN_RANGE: &str = "unknown";

/// Classification shared by catalogue seeding and character equipment.
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(optional_fields))]
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct ItemClassification {
    pub weapon: bool,
    /// Damage expression as printed in the book.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub damage: Option<String>,
    /// Other terms in the item's parenthetical.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bindings", ts(optional, type = "readonly string[]"))]
    pub traits: Option<Vec<String>>,
    /// Reach in the book's notation, Melee or unknown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<String>,
    /// Handwritten information about an individual weapon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

#[derive(Default)]
pub struct Reading {
    categories: HashSet<String>,
    melee: Vec<Pattern>,
    ranged: Vec<Pattern>,
}
impl Reading {
    pub fn new(input: &Value) -> Result<Self> {
        let patterns = |key: &str| {
            input["weaponRange"][key]
                .as_array()
                .into_iter()
                .flatten()
                .map(|pattern| {
                    Ok(Pattern::new(
                        pattern.as_str().context("Invalid weapon pattern")?,
                    ))
                })
                .collect::<Result<Vec<_>>>()
        };
        Ok(Self {
            categories: input["weaponCategories"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|s| s.as_str().map(str::to_lowercase))
                .collect(),
            melee: patterns("melee")?,
            ranged: patterns("ranged")?,
        })
    }
    pub fn range<'a>(&self, name: &str, traits: &[&'a str]) -> Result<&'a str> {
        let matches = |patterns: &[Pattern], value: &str| -> Result<bool> {
            for p in patterns {
                if p.matches(value)? {
                    return Ok(true);
                }
            }
            Ok(false)
        };
        if !name.is_empty() && matches(&self.melee, name)? {
            return Ok(MELEE_RANGE);
        }
        for value in traits {
            if matches(&self.melee, value)? {
                return Ok(MELEE_RANGE);
            }
            if matches(&self.ranged, value)? {
                return Ok(value);
            }
        }
        Ok(UNKNOWN_RANGE)
    }
    pub fn classify(&self, name: &str, category: &str, spec: &str, detail: &str) -> Result<Value> {
        Ok(json!(self.classification(name, category, spec, detail)?))
    }
    pub fn classification(
        &self,
        name: &str,
        category: &str,
        spec: &str,
        detail: &str,
    ) -> Result<ItemClassification> {
        static STATED: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(&format!(r"(?-u:\b)({DICE})\s+(?:damage|dmg)(?-u:\b)")).unwrap()
        });
        let by_category =
            !category.is_empty() && self.categories.contains(&category.to_lowercase());
        let in_spec = damage(spec);
        let damage = in_spec.or_else(|| STATED.captures(detail)?.get(1).map(|m| m.as_str()));
        if !by_category && damage.is_none() {
            return Ok(ItemClassification::default());
        }
        let traits = if by_category || in_spec.is_some() {
            traits(spec)
        } else {
            Vec::new()
        };
        let range = self.range(name, &traits)?.to_owned();
        Ok(ItemClassification {
            weapon: true,
            damage: damage.map(str::to_owned),
            range: Some(range),
            traits: (!traits.is_empty()).then(|| traits.into_iter().map(str::to_owned).collect()),
            notes: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_visibility_resets_only_on_a_peer() {
        let book = "# Book\nIntro\n## Hidden\n### Item\nSecret\n## Known\nShown";
        assert_eq!(
            sections(book, &["HIDDEN".into()], false),
            "# Book\nIntro\n## Known\nShown"
        );
        assert_eq!(
            sections(book, &["Hidden".into()], true),
            "## Hidden\n### Item\nSecret"
        );
    }
    #[test]
    fn prices_and_damage_keep_authored_details() {
        assert_eq!(
            split_cell("**Hull (2 legs (small)):** Worn."),
            ("Hull".into(), "2 legs (small)".into(), "Worn.".into())
        );
        assert_eq!(
            slot_types("Internal & Skin Sockets, plated"),
            ["internal", "skin"]
        );
        assert_eq!(damage("1d6 uses, D6+D6, bulky"), Some("D6+D6"));
        assert_eq!(damage_expression("D6+D6", true).as_deref(), Some("2d6kh1"));
        assert!(damage_expression("D6+D4", true).is_none());
        assert_eq!(
            Reading::default()
                .classify("Oil", "", "d6 hours", "")
                .unwrap(),
            json!({"weapon":false})
        );
    }
}
