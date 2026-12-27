use anyhow::{Context, Result, ensure};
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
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
