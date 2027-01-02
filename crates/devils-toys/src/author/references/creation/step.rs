//! Collect each step's effects once. The order here determines the
//! diagnostic seen by the author of a book with several broken references.
use super::*;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Write {
    Number,
    Line,
    Lines,
    Flag,
    Result,
    Entries,
}
impl Write {
    fn joined(join: &Value) -> Self {
        if text(&join["separator"]).contains(['\n', '\r']) {
            Self::Lines
        } else {
            Self::Line
        }
    }
    fn description(self) -> &'static str {
        match self {
            Self::Number => "a number",
            Self::Line => "a line of text",
            Self::Lines => "text with line breaks in it",
            Self::Flag => "a yes or a no",
            Self::Result => "a rolled table result",
            Self::Entries => "reviewed results",
        }
    }
    fn fits(self, field: &str) -> bool {
        match self {
            Self::Number => matches!(field, "number" | "text" | "textarea"),
            Self::Line => matches!(field, "text" | "textarea"),
            Self::Lines => field == "textarea",
            Self::Flag => field == "checkbox",
            Self::Result => matches!(field, "text" | "textarea" | "vices"),
            Self::Entries => field == "entries",
        }
    }
}
pub(super) struct Step<'a> {
    pub raw: &'a Value,
    pub name: &'a str,
    pub writes: Vec<(&'a str, Write)>,
    pub reads: Vec<&'a str>,
    pub lists: Vec<&'a str>,
    pub dice: Vec<&'a str>,
    pub sources: Vec<&'a str>,
    pub rolls: bool,
}
impl<'a> Step<'a> {
    pub fn new(s: &'a Value) -> Result<Self> {
        use Write::*;
        let mut step = Self {
            raw: s,
            name: id(s),
            writes: vec![],
            reads: vec![],
            lists: vec![],
            dice: vec![],
            sources: vec![],
            rolls: false,
        };
        match kind(s) {
            "roll-scores" => {
                for score in list(&s["scores"]) {
                    step.writes.push((text(&score["currentKey"]), Number));
                    if let Some(k) = score["maximumKey"].as_str() {
                        step.writes.push((k, Number));
                    }
                    step.dice.push(text(&score["dice"]));
                }
                step.rolls = step.dice.len() == 1;
            }
            "roll-table" => {
                step.lists.extend(s["editable"]["stowInto"].as_str());
                for entry in list(&s["tables"]) {
                    if let Some(k) = entry["field"].as_str() {
                        step.writes.push((k, Result));
                    }
                    step.lists.extend(entry["stowInto"].as_str());
                    step.sources.extend(entry["fromStep"].as_str());
                }
                step.rolls = list(&s["tables"]).len() == 1;
                step.join(&s["joinInto"]);
                step.entries();
            }
            "packet" => {
                if let Some(k) = s["into"]["field"].as_str() {
                    step.writes.push((k, Line));
                }
                step.join(&s["into"]["joinInto"]);
                step.dice.extend(s["dice"].as_str());
                step.rolls = !step.dice.is_empty() || !list(&s["drawTables"]).is_empty();
                step.lists.extend(s["listKey"].as_str());
                step.sources.extend(
                    list(&s["reuse"])
                        .iter()
                        .filter_map(|v| v["fromStep"].as_str()),
                );
            }
            "grant" => {
                step.lists.extend(s["listKey"].as_str());
                if let Some(choices) = s.get("entryChoices") {
                    step.reads.push(text(&choices["requires"]["field"]));
                    step.reads.extend(choices["marking"]["field"].as_str());
                } else {
                    step.reads.extend(s["loadouts"]["field"].as_str());
                }
                step.grants(s);
                if let Some(loadouts) = s.get("loadouts") {
                    step.dice.push(text(&loadouts["dice"]));
                    for (_, g) in pairs(&loadouts["groups"]) {
                        step.grants(g);
                        for set in list(&g["sets"]) {
                            step.lists.extend(keys(&set["lists"]));
                        }
                    }
                }
                step.join(&s["describeInto"]);
                step.entries();
            }
            "derive" => {
                if let Some(sel) = s.get("selection") {
                    step.reads
                        .extend([text(&sel["countField"]), text(&sel["groupField"])]);
                }
                for derive in list(&s["derive"]) {
                    step.writes.push((key(derive), Number));
                    let read = if derive["op"] == "equipment-armor" {
                        &mut step.lists
                    } else {
                        &mut step.reads
                    };
                    read.extend(strings(&derive["from"]));
                    step.reads
                        .extend(derive["offsetByChoice"]["field"].as_str());
                }
            }
            "set" => {
                for (k, v) in pairs(&s["values"]) {
                    step.writes.push((
                        k,
                        if v.is_boolean() {
                            Flag
                        } else if v.is_number() {
                            Number
                        } else {
                            Line
                        },
                    ));
                }
            }
            "text" => step.writes.push((
                text(&s["field"]),
                if s["multiline"] == true { Lines } else { Line },
            )),
            "save" => step.reads.push(key(s)),
            "rules" => {}
            other => anyhow::bail!(
                "Creation step \"{}\" is of kind \"{other}\", which this build has no way to perform. The kinds are roll-scores, roll-table, packet, grant, save, derive, set, text, rules.",
                step.name
            ),
        }
        Ok(step)
    }
    fn grants(&mut self, source: &'a Value) {
        for roll in list(&source["roll"]) {
            self.writes.push((text(&roll["field"]), Write::Number));
            self.dice.push(text(&roll["dice"]));
        }
    }
    fn join(&mut self, join: &'a Value) {
        if let Some(k) = join["field"].as_str() {
            self.writes.push((k, Write::joined(join)));
        }
    }
    fn entries(&mut self) {
        if let Some(k) = self.raw["entryInto"]["field"].as_str() {
            self.writes.push((k, Write::Entries));
        }
    }
    pub fn destinations(&self, fields: &HashMap<&str, &str>, entries: bool) -> Result<()> {
        let name = self.name;
        for &(k, shape) in &self.writes {
            if entries != (shape == Write::Entries) {
                continue;
            }
            let field = fields.get(k).copied();
            if entries {
                let target = field.map_or("no field at all".into(), |s| format!("a {s} field"));
                ensure!(
                    field.is_some_and(|f| shape.fits(f)),
                    "Creation step \"{name}\" files reviewed results into \"{k}\", which the sheet keeps as {target} rather than entries."
                );
            } else if k == NAME {
                ensure!(
                    shape.fits("text"),
                    "Creation step \"{name}\" writes {} to the character's own name, which is one line and nothing else.",
                    shape.description()
                );
            } else if let Some(field) = field
                && !shape.fits(field)
            {
                let target = if field == "entries" {
                    "entries — only an entryInto files one of those".into()
                } else {
                    format!("a {field} field")
                };
                anyhow::bail!(
                    "Creation step \"{name}\" writes {} to \"{k}\", which the sheet keeps as {target}.",
                    shape.description()
                );
            }
        }
        Ok(())
    }
}
