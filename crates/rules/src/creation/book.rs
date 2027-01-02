//! Read compact tables from the installed catalogue and resolve the player's
//! visible packet headings. The rules payload never contains executable code.
use super::*;
use crate::tables::{self, Table};
use regex::Regex;
use std::sync::LazyLock;
pub fn folded(s: &str) -> String {
    s.trim().to_lowercase()
}
pub fn matches(table: &Table, section: &str) -> bool {
    let wanted = folded(section);
    folded(&table.category) == wanted || table.section.split('·').any(|v| folded(v) == wanted)
}
pub fn cell<'a>(table: &'a Table, total: i64, wanted: Option<&str>) -> Result<Option<&'a str>> {
    let index = if let Some(col) = wanted {
        table
            .columns
            .iter()
            .position(|k| folded(k) == folded(col))
            .with_context(|| format!("The \"{}\" table has no \"{col}\" column.", table.name))?
    } else {
        0
    };
    Ok(table
        .rows
        .iter()
        .rev()
        .filter(|v| total > 0 && total >= v.min && total <= v.max)
        .filter_map(|v| v.cells.get(index))
        .map(|v| v.trim())
        .find(|v| !v.is_empty()))
}
fn public_table(t: &Table) -> Value {
    json!({"name":t.name,"dice":t.dice,"columns":t.columns})
}
pub struct Heading<'a> {
    pub title: &'a str,
    depth: usize,
    start: usize,
}
pub fn headings(md: &str) -> Vec<Heading<'_>> {
    static RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(#{1,6})[ \t]+([^\r\n\x{2028}\x{2029}]+?)[ \t]*$").unwrap());
    md.split('\n')
        .enumerate()
        .filter_map(|(start, s)| {
            let v = RE.captures(s)?;
            Some(Heading {
                title: v.get(2)?.as_str().trim_matches('*').trim(),
                depth: v[1].len(),
                start,
            })
        })
        .collect()
}
fn inside<'a>(values: &'a [Heading<'a>], i: usize) -> &'a [Heading<'a>] {
    let depth = values[i].depth;
    let next = &values[i + 1..];
    &next[..next
        .iter()
        .position(|h| h.depth <= depth)
        .unwrap_or(next.len())]
}
/// Parent sections can skip heading levels. Use the shallowest level
/// beneath this parent in both the installer and the live packet builder.
pub fn packet_sections<'a>(
    headings: &'a [Heading<'a>],
    section: &str,
) -> Vec<(&'a Heading<'a>, &'a [Heading<'a>])> {
    let wanted = folded(section);
    let Some(i) = headings.iter().position(|h| folded(h.title) == wanted) else {
        return vec![];
    };
    let all = inside(headings, i);
    let Some(depth) = all.iter().map(|h| h.depth).min() else {
        return vec![];
    };
    all.iter()
        .enumerate()
        .filter(|(_, h)| h.depth == depth)
        .map(|(j, h)| (h, inside(all, j)))
        .collect()
}
pub fn owner<'a>(table: &'a Table, section: &str) -> Option<&'a str> {
    let mut path = table.section.split('·').map(str::trim);
    path.find(|v| folded(v) == folded(section))?;
    path.next()
}
pub fn options(md: &str, tables: &[&Table], step: &Value) -> Vec<Value> {
    static BULLET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*[-*]\s+(.+?)\s*$").unwrap());
    static PARA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{2,}").unwrap());
    let lines = md.split('\n').collect::<Vec<_>>();
    let headings = headings(md);
    let body = |h: &Heading| {
        let end = headings
            .iter()
            .find(|v| v.start > h.start)
            .map_or(lines.len(), |v| v.start);
        &lines[h.start + 1..end]
    };
    let owned = |under: &str, name: &str| {
        tables
            .iter()
            .filter(|t| owner(t, under).is_some_and(|n| folded(n) == folded(name)))
            .map(|t| public_table(t))
            .collect::<Vec<_>>()
    };
    let main = text(&step["under"]);
    let mut out = vec![];
    for section in std::iter::once(main).chain(strings(&step["additionalSections"])) {
        for (h, nested) in packet_sections(&headings, section) {
            let find = |k: &str| {
                step[k]
                    .as_str()
                    .and_then(|name| nested.iter().find(|v| folded(v.title) == folded(name)))
            };
            let mut option = json!({"name":h.title});
            if let Some(prose) = find("prose") {
                option["prose"] = json!(
                    PARA.replace_all(body(prose).join("\n").trim(), "\n\n")
                        .to_string()
                )
            }
            let gear = find("grantFrom")
                .into_iter()
                .flat_map(body)
                .filter_map(|s| BULLET.captures(s)?.get(1).map(|m| m.as_str()))
                .collect::<Vec<_>>();
            option["gear"] = json!(gear);
            option["tables"] = Value::Array(owned(section, h.title));
            out.push(option);
        }
    }
    let mut seen = out
        .iter()
        .map(|v| folded(text(&v["name"])))
        .collect::<HashSet<_>>();
    for t in tables {
        if let Some(name) = owner(t, main).filter(|s| !s.is_empty() && seen.insert(folded(s))) {
            out.push(json!({"name":name,"gear":[],"tables":owned(main,name)}));
        }
    }
    out
}
pub struct Book<'a> {
    pub tables: &'a [Table],
    pub markdown: String,
    pub visible: Vec<Table>,
}
impl<'a> Book<'a> {
    pub fn new(tables: &'a [Table], markdown: String) -> Self {
        let visible = tables::parse(&markdown, &[]);
        Self {
            tables,
            markdown,
            visible,
        }
    }
    pub fn in_section(&self, section: &str) -> Vec<&Table> {
        self.tables.iter().filter(|t| matches(t, section)).collect()
    }
    pub fn additional(&self, step: &Value) -> Vec<&Table> {
        strings(&step["additionalSections"])
            .flat_map(|s| self.visible.iter().filter(move |t| matches(t, s)))
            .collect()
    }
    pub fn packet(&self, step: &Value) -> Vec<&Table> {
        let mut tables = self.in_section(text(&step["under"]));
        tables.extend(self.additional(step));
        tables
    }
    pub fn draw(&self, step: &Value) -> Option<&Table> {
        strings(&step["drawTables"])
            .find_map(|s| self.visible.iter().find(|v| folded(&v.name) == folded(s)))
    }
    fn resolve_step(&self, step: &Value) -> Value {
        let mut out = json!({"step":step});
        match text(&step["kind"]) {
            "roll-table" => {
                let section = self.in_section(text(&step["section"]));
                let names = list(&step["tables"]).iter().flat_map(|v| {
                    v["table"]
                        .as_str()
                        .into_iter()
                        .chain(strings(&v["firstOf"]))
                });
                out["tables"] = Value::Array(
                    names
                        .filter_map(|name| {
                            section
                                .iter()
                                .rev()
                                .find(|t| folded(&t.name) == folded(name))
                        })
                        .map(|t| public_table(t))
                        .collect(),
                );
            }
            "packet" => {
                if let Some(table) = self.draw(step) {
                    out["step"]["dice"] = json!(table.dice)
                }
                out["options"] = Value::Array(options(&self.markdown, &self.packet(step), step));
            }
            "save" => {
                out["then"] = Value::Array(
                    list(&step["then"])
                        .iter()
                        .map(|n| self.resolve_step(n))
                        .collect(),
                )
            }
            _ => {}
        }
        out
    }
    pub fn definition(&self, d: &Value) -> Value {
        if !d.is_object() {
            return Value::Null;
        }
        let steps = list(&d["steps"])
            .iter()
            .filter(|v| v["automatic"] != true)
            .map(|s| self.resolve_step(s))
            .collect::<Vec<_>>();
        let mut suggestions = json!({});
        for record in &steps {
            let step = &record["step"];
            if step["kind"] != "roll-table"
                || step["editable"]["listSuggestions"] != true
                || list(&step["tables"]).len() != 1
            {
                continue;
            }
            let item = &step["tables"][0];
            let names = if item["fromPacket"].is_string() {
                let position = item["position"].as_u64().unwrap_or(1).saturating_sub(1) as usize;
                steps
                    .iter()
                    .find(|v| v["step"]["id"] == item["fromPacket"])
                    .into_iter()
                    .flat_map(|v| list(&v["options"]))
                    .filter_map(|o| o["tables"][position]["name"].as_str())
                    .collect::<Vec<_>>()
            } else {
                item["table"]
                    .as_str()
                    .into_iter()
                    .chain(strings(&item["firstOf"]))
                    .collect()
            };
            for name in names {
                let Some(table) = self
                    .visible
                    .iter()
                    .find(|t| folded(&t.name) == folded(name))
                else {
                    continue;
                };
                let index = item["column"].as_str().map_or(Some(0), |s| {
                    table.columns.iter().position(|v| folded(v) == folded(s))
                });
                let mut seen = HashSet::new();
                let unique = table
                    .rows
                    .iter()
                    .filter_map(|r| r.cells.get(index?).map(|s| s.trim()))
                    .filter(|s| !s.is_empty() && seen.insert(*s))
                    .collect::<Vec<_>>();
                suggestions[json!([step["id"], name]).to_string()] = json!(unique)
            }
        }
        let mut out = json!({"label":d["label"]});
        if nonempty(&suggestions) {
            out["suggestionTables"] = suggestions
        }
        if d["guidedFinish"] == true {
            out["guidedFinish"] = json!(true)
        }
        if d["rulesQuery"].as_str().is_some_and(|s| !s.is_empty()) {
            out["rulesQuery"] = d["rulesQuery"].clone()
        }
        out["steps"] = Value::Array(steps);
        out
    }
}
