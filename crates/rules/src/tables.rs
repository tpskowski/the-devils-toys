pub mod csv;
mod read;
use anyhow::{Context, Result, ensure};
pub use read::{SIDES, cells, parse, row_range, sides_pattern};
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub label: String,
    #[serde(default)]
    pub min: i64,
    #[serde(default)]
    pub max: i64,
    pub cells: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_table_id: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Heading {
    pub line: usize,
    pub level: usize,
    pub text: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub heading: Option<Heading>,
    #[serde(default)]
    pub heading_path: Vec<String>,
    pub tags_line: Option<usize>,
    pub table_start: usize,
    pub table_end: usize,
    pub die_column: String,
    pub dice: String,
    pub sole_table: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub markdown_file: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Table {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub section: String,
    #[serde(default)]
    pub category: String,
    pub dice: String,
    pub columns: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub rows: Vec<Row>,
    #[serde(alias = "origin", skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub classification: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires: Option<Vec<String>>,
}
pub fn pipe_row(values: &[String]) -> String {
    format!(
        "| {} |",
        values
            .iter()
            .map(|value| value.trim().replace('|', r"\|"))
            .collect::<Vec<_>>()
            .join(" | ")
    )
}
impl Table {
    fn tags_line(&self) -> Option<String> {
        (!self.tags.is_empty()).then(|| format!("<!-- tags: {} -->", self.tags.join(", ")))
    }
    pub fn lines(&self) -> Vec<String> {
        let die = self
            .source
            .as_ref()
            .filter(|s| s.dice == self.dice)
            .map_or(&self.dice, |s| &s.die_column);
        let mut header = vec![die.clone()];
        header.extend(self.columns.iter().cloned());
        let mut result = vec![
            pipe_row(&header),
            pipe_row(&vec!["---".to_owned(); header.len()]),
        ];
        for row in &self.rows {
            let mut values = vec![row.label.clone()];
            values.extend(row.cells.iter().take(self.columns.len()).cloned());
            values.resize(header.len(), String::new());
            if let Some(next) = &row.next_table_id
                && !next.is_empty()
                && values.len() > 1
            {
                let end = values.last_mut().unwrap();
                if !end.is_empty() {
                    end.push(' ')
                }
                end.push_str(&format!("<!-- next-table: {next} -->"));
            }
            result.push(pipe_row(&values));
        }
        result
    }
    pub fn serialize(&self, level: usize) -> Vec<String> {
        let mut parts = vec![
            format!("{} {}", "#".repeat(level), self.name),
            String::new(),
        ];
        if let Some(tags) = self.tags_line() {
            parts.push(tags)
        }
        parts.extend(self.lines());
        parts.push(String::new());
        parts
    }
    pub fn append(&self, markdown: &str, level: usize) -> String {
        let text = markdown.trim_end();
        format!(
            "{text}{}{}",
            if text.is_empty() { "" } else { "\n\n" },
            self.serialize(level).join("\n")
        )
    }
    /// Edit only the table's source range. In particular, preserve notes between
    /// its heading and first pipe and every byte of other tables.
    pub fn splice(&self, markdown: &str) -> Result<String> {
        let source = self.source.as_ref().with_context(|| {
            format!("Table \"{}\" was not parsed from this document.", self.name)
        })?;
        let mut lines = markdown.split('\n').map(str::to_owned).collect::<Vec<_>>();
        ensure!(
            source.table_start <= source.table_end && source.table_end < lines.len(),
            "Invalid source range"
        );
        lines.splice(source.table_start..=source.table_end, self.lines());
        match (source.tags_line, self.tags_line()) {
            (Some(index), comment) => {
                ensure!(index < source.table_start, "Invalid comment range");
                lines.splice(index..=index, comment);
            }
            (None, Some(line)) => lines.insert(source.table_start, line),
            _ => {}
        }
        if let Some(h) = &source.heading
            && source.sole_table
            && self.name != h.text
        {
            ensure!(
                h.line < source.table_start && h.line < lines.len() && h.level <= 6,
                "Invalid heading"
            );
            lines[h.line] = format!("{} {}", "#".repeat(h.level), self.name);
        }
        Ok(lines.join("\n"))
    }
}
pub fn serialize_set(tables: &[Table], title: Option<&str>) -> String {
    let mut lines = Vec::new();
    if let Some(name) = title.filter(|s| !s.is_empty()) {
        lines.extend([format!("# {name}"), String::new()]);
    }
    let mut group = "";
    for table in tables {
        if !table.category.is_empty() && table.category != table.name && table.category != group {
            group = &table.category;
            lines.extend([format!("## {group}"), String::new()]);
        }
        lines.extend(table.serialize(if group.is_empty() { 2 } else { 3 }));
    }
    format!("{}\n", lines.join("\n").trim_end_matches('\n'))
}
pub fn retarget(markdown: &str, from: &str, to: &str) -> String {
    static LINK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(<!--\s*next-table:\s*)([a-z0-9][a-z0-9-]*)(\s*-->)").unwrap()
    });
    LINK.replace_all(markdown, |m: &Captures<'_>| {
        if m[2].eq_ignore_ascii_case(from) {
            format!("{}{to}{}", &m[1], &m[3])
        } else {
            m[0].to_string()
        }
    })
    .into_owned()
}

fn dice_parts(dice: &str) -> Option<(i64, i64)> {
    let (a, b) = dice.split_once('d')?;
    if b.is_empty() || !a.bytes().chain(b.bytes()).all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((
        if a.is_empty() { 1 } else { a.parse().ok()? },
        b.parse().ok()?,
    ))
}
pub fn dice_min(dice: &str) -> i64 {
    if matches!(dice, "d44" | "d66") {
        11
    } else {
        dice_parts(dice).map_or(1, |d| d.0)
    }
}
pub fn dice_max(dice: &str) -> i64 {
    dice_parts(dice).map_or(0, |(a, b)| a.saturating_mul(b))
}
impl Table {
    pub fn unreachable(&self) -> usize {
        let max = dice_max(&self.dice);
        self.rows.iter().filter(|r| r.min > max).count()
    }
    pub fn row_for(&self, value: i64) -> Option<&Row> {
        self.rows
            .iter()
            .find(|row| (row.min..=row.max).contains(&value))
    }
    pub fn render_row(&self, row: Option<&Row>) -> String {
        let Some(row) = row else { return String::new() };
        let values = row
            .cells
            .iter()
            .enumerate()
            .map(|(i, s)| (i, s.trim()))
            .filter(|(_, s)| !matches!(*s, "" | "-" | "—"))
            .collect::<Vec<_>>();
        if let [(_, cell)] = values.as_slice() {
            return (*cell).to_owned();
        }
        values
            .into_iter()
            .map(|(i, s)| match self.columns.get(i) {
                Some(col) if !col.is_empty() => format!("{col}: {s}"),
                _ => s.to_owned(),
            })
            .collect::<Vec<_>>()
            .join(" · ")
    }
}
/// Iterative cycle detection keeps a long, untrusted chain off the stack.
pub fn link_problems(tables: &[Table]) -> Vec<String> {
    use std::collections::HashMap;
    let positions: HashMap<&str, usize> = tables
        .iter()
        .enumerate()
        .map(|(i, t)| (t.id.as_str(), i))
        .collect();
    let mut problems = Vec::new();
    let mut adjacency = vec![Vec::new(); tables.len()];
    let mut incoming = vec![0usize; tables.len()];
    for (index, table) in tables.iter().enumerate() {
        for row in &table.rows {
            if let Some(id) = row.next_table_id.as_ref().filter(|s| !s.is_empty()) {
                if let Some(&dest) = positions.get(id.as_str()) {
                    adjacency[index].push(dest);
                    incoming[dest] += 1;
                } else {
                    problems.push(format!(
                        "{}, row {}, links to a table that does not exist ({id}).",
                        table.name, row.label
                    ));
                }
            }
        }
    }
    let mut free = incoming
        .iter()
        .enumerate()
        .filter(|(_, n)| **n == 0)
        .map(|(i, _)| i)
        .collect::<Vec<_>>();
    let mut left = tables.len();
    while let Some(index) = free.pop() {
        left -= 1;
        for &other in &adjacency[index] {
            incoming[other] -= 1;
            if incoming[other] == 0 {
                free.push(other);
            }
        }
    }
    if left > 0 {
        problems.push("Follow-up table links cannot form a loop.".to_owned())
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edit_keeps_the_notes_and_the_rest_of_the_document() {
        let original = "# Lists\n\n## Weather\nPrivate note.\n<!-- tags: town, rain -->\n| d4 | Forecast |\n| --- | --- |\n| 1–2 | Clear \\| cold |\n| 3–4 | Snow |\n\n## Notes\nNever edit this.";
        let mut t = parse(original, &[]).pop().unwrap();
        assert_eq!(t.tags, ["town", "rain"]);
        assert_eq!(t.row_for(2).unwrap().cells, ["Clear | cold"]);
        assert_eq!(t.row_for(3).unwrap().cells, ["Snow"]);
        assert_eq!(t.splice(original).unwrap(), original);
        t.tags.remove(0);
        t.rows[0].cells[0] = "Rain".to_owned();
        assert_eq!(
            t.splice(original).unwrap(),
            original
                .replace("town, ", "")
                .replace("Clear \\| cold", "Rain")
        );
    }

    #[test]
    fn malformed_and_unreachable_rows_are_reported() {
        assert_eq!(cells("Not | a | table"), None);
        assert_eq!(row_range("1-3 more", false), None);
        assert_eq!(row_range("1-3 more", true), Some((1, 3)));
        let t = parse(
            "## Clues\n| d6 | Item |\n| --- | --- |\n| 1 | Note |\n| 7 | Map |\n",
            &[],
        )
        .pop()
        .unwrap();
        assert_eq!(t.unreachable(), 1);
        assert_eq!(t.row_for(2), None);
        assert_eq!(dice_min("d44"), 11);
        assert_eq!(dice_max("2d6"), 12);
    }
    #[test]
    fn links_reject_missing_and_cyclic_targets_without_recursion() {
        let mut t = parse(
            "## Hunt\n| d4 | Signal |\n| --- | --- |\n| 1 | Track <!-- next-table: missing --> |\n",
            &[],
        )
        .pop()
        .unwrap();
        assert!(link_problems(&[t.clone()])[0].contains("missing"));
        t.rows[0].next_table_id = Some(t.id.clone());
        assert!(link_problems(&[t])[0].contains("loop"));
    }
    #[test]
    fn csv_respects_quoting_crlf_and_reports_invalid_groups() {
        let imported = csv::from_csv(
            "table,dice,tags,roll,event\r\nTown,d6,day,1,\"sun, then \"\"rain\"\"\"\r\nTown,,,2-6,wind\r\nHill,d1,,1,x\r\n",
        );
        assert_eq!(imported.tables.len(), 1);
        assert_eq!(imported.problems.len(), 1);
        let table = &imported.tables[0];
        assert_eq!(table.rows[0].cells, ["sun, then \"rain\""]);
        assert_eq!(csv::from_csv(&csv::to_csv(table)).tables, imported.tables);
    }
    #[test]
    fn cell_round_trip_for_generated_documents() {
        for n in 1..=64 {
            let cells = (0..n)
                .map(|i| format!("cell{i} | 東京 | £"))
                .collect::<Vec<_>>();
            assert_eq!(super::cells(&pipe_row(&cells)).unwrap(), cells);
        }
    }
}
