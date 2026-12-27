//! Markdown table reader. Source positions and heading paths are part of the
//! editor contract, including for compact, side-by-side roll columns.
use super::{Heading, Row, Source, Table};
use regex::Regex;
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

pub const SIDES: [i64; 16] = [100, 66, 44, 30, 24, 20, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3];
pub fn sides_pattern() -> String {
    SIDES
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join("|")
}
pub fn cells(line: &str) -> Option<Vec<String>> {
    let text = line.trim().strip_prefix('|')?;
    let mut chars = text.chars().peekable();
    let mut result = Vec::new();
    let mut value = String::new();
    let mut closed = true;
    while let Some(c) = chars.next() {
        match c {
            '\\' if chars.peek() == Some(&'|') => {
                chars.next();
                value.push('|');
                closed = false;
            }
            '|' => {
                result.push(value.trim().to_owned());
                value.clear();
                closed = true;
            }
            _ => {
                value.push(c);
                closed = false;
            }
        }
    }
    if !closed {
        result.push(value.trim().to_owned());
    }
    Some(result)
}
fn separator(line: &str) -> bool {
    cells(line).is_some_and(|fields| {
        !fields.is_empty()
            && fields.iter().all(|s| {
                let part = s.strip_prefix(':').unwrap_or(s);
                let part = part.strip_suffix(':').unwrap_or(part);
                part.len() >= 2 && part.bytes().all(|c| c == b'-')
            })
    })
}
pub fn row_range(label: &str, annotated: bool) -> Option<(i64, i64)> {
    static EXACT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([0-9]{1,3})\s*(?:[-–—]\s*([0-9]{1,3}))?([+-])?$").unwrap());
    static LEADING: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^([0-9]{1,3})\s*(?:[-–—]\s*([0-9]{1,3}))?([+-])?(?-u:\b)").unwrap()
    });
    let label = label.trim();
    let captures = EXACT.captures(label).or_else(|| {
        if annotated {
            LEADING.captures(label)
        } else {
            None
        }
    })?;
    let low = captures[1].parse::<i64>().ok()?;
    let high = captures
        .get(2)
        .and_then(|v| v.as_str().parse().ok())
        .unwrap_or(low);
    Some(match captures.get(3).map(|m| m.as_str()) {
        Some("-") => (-1000, low),
        Some("+") => (low, 1000),
        _ => (low.min(high), low.max(high)),
    })
}
fn row(label: &str, mut fields: Vec<String>, annotated: bool) -> Option<Row> {
    static NEXT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\s*<!--\s*next-table:\s*([a-z0-9][a-z0-9-]*)\s*-->\s*$").unwrap()
    });
    let (min, max) = row_range(label, annotated)?;
    let mut next_table_id = None;
    if let Some(last) = fields.last_mut()
        && let Some(link) = NEXT.captures(last)
    {
        next_table_id = Some(link[1].to_lowercase());
        *last = last[..link.get(0)?.start()].trim_end().to_owned();
    }
    Some(Row {
        label: label.to_owned(),
        min,
        max,
        cells: fields,
        next_table_id,
    })
}
fn plain(text: &str) -> &str {
    let text = text.trim();
    for mark in ["**", "__", "*", "_"] {
        if let Some(inner) = text.strip_prefix(mark).and_then(|s| s.strip_suffix(mark))
            && !inner.is_empty()
        {
            return inner.trim();
        }
    }
    text
}
fn key(name: &str) -> String {
    static GROUP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());
    let name = name.to_lowercase();
    let text = GROUP.replace_all(&name, "-");
    match text.trim_matches('-') {
        "" => "table".into(),
        s => s.to_owned(),
    }
}
fn is_die(label: &str) -> bool {
    matches!(
        label.to_lowercase().as_str(),
        "roll" | "die" | "dice" | "result of roll" | "d"
    )
}
fn stated(die: &str, headings: &[Heading]) -> Option<String> {
    static DIE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(r"(?i)^([0-9]{{1,2}})?d({})$", sides_pattern())).unwrap()
    });
    static NOTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(&format!(r"(?i)\(\s*d\s*({})\s*\)", sides_pattern())).unwrap());
    let compact = die.split_whitespace().collect::<String>();
    if DIE.is_match(&compact) {
        return Some(compact.to_lowercase());
    }
    if !is_die(die) {
        return None;
    }
    headings
        .iter()
        .rev()
        .find_map(|h| NOTE.captures(&h.text).map(|m| format!("d{}", &m[1])))
}
pub(super) fn compound(rows: &[Row], sides: i64) -> bool {
    rows.iter()
        .flat_map(|row| [row.min, row.max])
        .all(|n| (1..=sides).contains(&(n / 10)) && (1..=sides).contains(&(n % 10)))
}
fn inferred(die: &str, rows: &[Row]) -> Option<String> {
    if !is_die(die) || rows.is_empty() {
        return None;
    }
    for n in [4, 6] {
        if compound(rows, n) {
            return Some(format!("d{n}{n}"));
        }
    }
    let high = rows.iter().map(|r| r.max).max()?;
    (rows.iter().map(|r| r.min).min() == Some(1) && SIDES.contains(&high))
        .then(|| format!("d{high}"))
}
pub(super) fn tags(text: &str, separators: &[char]) -> Vec<String> {
    let mut seen = HashSet::new();
    text.split(separators)
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty() && seen.insert(s.clone()))
        .collect()
}
pub fn parse(markdown: &str, exclude: &[String]) -> Vec<Table> {
    static HEADING: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(#{1,6})\s+(.+?)\s*$").unwrap());
    static TAGS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^\s*<!--\s*tags:\s*([^>]*?)\s*-->\s*$").unwrap());
    let blocked: HashSet<String> = exclude.iter().map(|s| s.trim().to_lowercase()).collect();
    let lines: Vec<_> = markdown.split('\n').collect();
    let mut headings = Vec::<Heading>::new();
    let mut top = Vec::new();
    let mut tags_line = None;
    let mut labels = Vec::new();
    let mut raw = Vec::new();
    let mut counts = HashMap::<String, usize>::new();
    let mut index = 0;
    while index < lines.len() {
        let start = index;
        let line = lines[index];
        index += 1;
        if let Some(m) = HEADING.captures(line) {
            let level = m[1].len();
            let text = m[2].trim();
            if level == 1 && !text.is_empty() {
                top.push(plain(text).to_owned());
            }
            headings.retain(|h| h.level < level);
            headings.push(Heading {
                line: start,
                level,
                text: text.to_owned(),
            });
            tags_line = None;
            labels.clear();
            continue;
        }
        if let Some(m) = TAGS.captures(line) {
            tags_line = Some(start);
            labels = tags(&m[1], &[',']);
            continue;
        }
        let Some(header) = cells(line).filter(|h| h.len() >= 2) else {
            continue;
        };
        if !lines.get(index).is_some_and(|line| separator(line)) {
            continue;
        }
        let die = stated(&header[0], &headings);
        let pair_positions: Vec<usize> = (0..header.len() - 1)
            .filter(|pos| is_die(&header[*pos]))
            .collect();
        let compact = pair_positions.len() > 1
            && pair_positions
                .iter()
                .enumerate()
                .all(|(i, &pos)| pos == i * 2 && !header[pos + 1].is_empty());
        index += 1;
        let mut rows = Vec::new();
        while let Some(fields) = lines.get(index).and_then(|s| cells(s)) {
            index += 1;
            if compact {
                for &pos in &pair_positions {
                    if let Some(label) = fields.get(pos)
                        && let Some(value) = row(
                            label,
                            vec![fields.get(pos + 1).cloned().unwrap_or_default()],
                            die.is_some(),
                        )
                    {
                        rows.push(value)
                    }
                }
            } else if let Some(label) = fields.first()
                && let Some(value) = row(label, fields[1..].to_owned(), die.is_some())
            {
                rows.push(value)
            }
        }
        if compact {
            rows.sort_by_key(|r| (r.min, r.max));
        }
        let tags = std::mem::take(&mut labels);
        let tags_line = tags_line.take();
        let Some(dice) = die.or_else(|| inferred(&header[0], &rows)) else {
            continue;
        };
        let owner = headings.last().map_or("Table", |h| h.text.as_str());
        if rows.is_empty() || blocked.contains(&owner.to_lowercase()) {
            continue;
        }
        let path = headings.iter().map(|h| h.text.clone()).collect::<Vec<_>>();
        *counts.entry(path.join("/")).or_default() += 1;
        let source = Source {
            heading: headings.last().cloned(),
            heading_path: path,
            tags_line,
            table_start: start,
            table_end: index - 1,
            die_column: header[0].clone(),
            dice: dice.clone(),
            sole_table: true,
            markdown_file: None,
        };
        let columns = if compact {
            vec![header[1].clone()]
        } else {
            header[1..].to_vec()
        };
        raw.push((source, columns, rows, tags));
    }
    let mut used = HashSet::new();
    let mut next = HashMap::new();
    raw.into_iter()
        .map(|(mut source, columns, rows, tags)| {
            let shared = counts[&source.heading_path.join("/")] > 1;
            source.sole_table = !shared;
            let mut path = source
                .heading_path
                .iter()
                .map(|s| plain(s))
                .collect::<Vec<_>>();
            let owner = path.pop().unwrap_or("Table");
            let subject = &columns[0];
            let name = if shared && !subject.is_empty() && !subject.eq_ignore_ascii_case("result") {
                format!("{owner} — {}", plain(subject))
            } else {
                owner.to_owned()
            };
            let base = key(&path
                .iter()
                .copied()
                .chain([name.as_str()])
                .collect::<Vec<_>>()
                .join("-"));
            let mut id = base.clone();
            let suffix = next.entry(base.clone()).or_insert(2);
            while !used.insert(id.clone()) {
                id = format!("{base}-{suffix}");
                *suffix += 1;
            }
            if top.len() == 1 && path.first() == Some(&top[0].as_str()) {
                path.remove(0);
            }
            let category = path.first().copied().unwrap_or(owner).to_owned();
            Table {
                id,
                name,
                section: path.join(" · "),
                category,
                dice: source.dice.clone(),
                columns,
                tags,
                rows,
                source: Some(source),
                classification: None,
                requires: None,
            }
        })
        .collect()
}
