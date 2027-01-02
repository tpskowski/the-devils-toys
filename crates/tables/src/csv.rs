use super::{
    Row, Table,
    read::{SIDES, compound, row_range, tags},
};
use serde::Serialize;
use std::collections::HashMap;

const FIXED: [&str; 4] = ["table", "dice", "tags", "roll"];

pub fn records(text: &str) -> Vec<Vec<String>> {
    let mut result = Vec::new();
    let mut row = Vec::<String>::new();
    let mut field = String::new();
    let mut quoted = false;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let source = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut input = source.chars().peekable();
    while let Some(c) = input.next() {
        match c {
            '"' if quoted && input.peek() == Some(&'"') => {
                input.next();
                field.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if field.is_empty() => quoted = true,
            ',' | '\n' if !quoted => {
                row.push(std::mem::take(&mut field));
                if c == '\n' {
                    if row.iter().any(|s| !super::scan::trim(s).is_empty()) {
                        result.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
            }
            _ => field.push(c),
        }
    }
    row.push(field);
    if row.iter().any(|s| !super::scan::trim(s).is_empty()) {
        result.push(row)
    }
    result
}
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(rename = "CsvProblem"))]
#[derive(Debug, Serialize)]
pub struct Problem {
    pub line: usize,
    pub message: String,
}
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(rename = "CsvImport"))]
#[derive(Debug, Serialize, Default)]
pub struct Import {
    pub tables: Vec<Table>,
    pub problems: Vec<Problem>,
}
impl Import {
    fn problem(&mut self, line: usize, message: impl Into<String>) {
        self.problems.push(Problem {
            line,
            message: message.into(),
        })
    }
}
fn infer(rows: &[Row]) -> Option<String> {
    if compound(rows, 6) {
        let highest = rows.iter().map(|r| r.max / 10).max()?;
        return Some(if highest <= 4 { "d44" } else { "d66" }.to_owned());
    }
    let high = rows.iter().map(|r| r.max).max()?;
    SIDES.contains(&high).then(|| format!("d{high}"))
}
fn cell(line: &[String], i: usize) -> &str {
    line.get(i).map_or("", |s| super::scan::trim(s))
}

pub fn from_csv(text: &str) -> Import {
    let data = records(text);
    let mut out = Import::default();
    let Some(header) = data.first() else {
        out.problem(1, "The file is empty.");
        return out;
    };
    for (i, key) in FIXED.iter().enumerate() {
        let heading = cell(header, i);
        if !heading.eq_ignore_ascii_case(key) {
            out.problem(
                1,
                format!(
                    "The first four columns must be {}. Column {} is \"{heading}\".",
                    FIXED.join(", "),
                    i + 1
                ),
            );
            return out;
        }
    }
    let columns = header[4..]
        .iter()
        .enumerate()
        .map(|(i, s)| {
            if super::scan::trim(s).is_empty() {
                format!("Column {}", i + 1)
            } else {
                super::scan::trim(s).to_owned()
            }
        })
        .collect::<Vec<_>>();
    if columns.is_empty() {
        out.problem(1, "Add at least one result column after \"roll\".");
        return out;
    }
    let mut groups: Vec<Table> = Vec::new();
    let mut positions = HashMap::<String, usize>::new();
    for (index, row) in data.iter().enumerate().skip(1) {
        let line = index + 1;
        let key = match cell(row, 0) {
            "" => groups.last().map_or("", |t| &t.name),
            s => s,
        };
        if key.is_empty() {
            out.problem(line, "This row has no table name and no table above it.");
            continue;
        }
        let pos = if let Some(pos) = positions.get(key) {
            *pos
        } else {
            let pos = groups.len();
            positions.insert(key.to_owned(), pos);
            groups.push(Table {
                id: String::new(),
                name: key.to_owned(),
                category: key.to_owned(),
                section: String::new(),
                dice: String::new(),
                tags: Vec::new(),
                columns: columns.clone(),
                rows: Vec::new(),
                source: None,
                classification: None,
                requires: None,
            });
            pos
        };
        let group = &mut groups[pos];
        if group.dice.is_empty() {
            group.dice = cell(row, 1)
                .split(super::scan::space)
                .collect::<String>()
                .to_lowercase();
        }
        if group.tags.is_empty() {
            group.tags = tags(cell(row, 2), &[',', ';']);
        }
        let label = cell(row, 3);
        let Some((min, max)) = row_range(label, true) else {
            out.problem(line, format!("\"{label}\" is not a die value or range."));
            continue;
        };
        let fields = (0..columns.len())
            .map(|i| cell(row, i + 4).to_owned())
            .collect();
        group.rows.push(Row {
            label: label.to_owned(),
            min,
            max,
            cells: fields,
            next_table_id: None,
        });
    }
    for mut group in groups {
        if group.rows.is_empty() {
            out.problem(1, format!("\"{}\" has no usable rows.", group.name));
            continue;
        }
        if group.dice.is_empty() {
            let Some(dice) = infer(&group.rows) else {
                out.problem(
                    1,
                    format!(
                        "\"{}\" needs a die; its rows do not say which one.",
                        group.name
                    ),
                );
                continue;
            };
            group.dice = dice;
        }
        if !SIDES.iter().any(|s| group.dice == format!("d{s}")) {
            out.problem(
                1,
                format!(
                    "\"{}\" asks for {}, which is not a die this can roll.",
                    group.name, group.dice
                ),
            );
            continue;
        }
        out.tables.push(group);
    }
    out
}
fn field(value: &str) -> String {
    if value.contains(['"', ',', '\n']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}
pub fn to_csv(table: &Table) -> String {
    let mut result = FIXED
        .iter()
        .copied()
        .chain(table.columns.iter().map(String::as_str))
        .map(field)
        .collect::<Vec<_>>()
        .join(",");
    result.push('\n');
    for (i, row) in table.rows.iter().enumerate() {
        let mut fields = if i == 0 {
            vec![
                field(&table.name),
                field(&table.dice),
                field(&table.tags.join(", ")),
            ]
        } else {
            vec![String::new(); 3]
        };
        fields.push(field(&row.label));
        fields.extend(
            (0..table.columns.len()).map(|n| field(row.cells.get(n).map_or("", String::as_str))),
        );
        result.push_str(&fields.join(","));
        result.push('\n');
    }
    result
}
