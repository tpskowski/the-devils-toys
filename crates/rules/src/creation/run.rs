//! Step evaluator. A draw is supplied by the caller: live dice, prepared
//! physics results, or a fixed regression sequence. No request controls it.
use super::*;
use book::{Book, folded};
mod grant;
mod tables;

pub struct Draws<'a> {
    pub roll: &'a mut dyn FnMut(&str) -> Result<Value>,
    pub choose: &'a mut dyn FnMut(usize) -> Result<usize>,
}
pub struct Source<'a> {
    pub book: &'a Book<'a>,
    pub system: &'a Value,
    pub stock: &'a Value,
    pub vices: &'a [Value],
}
pub struct Step<'a> {
    pub source: &'a Source<'a>,
    pub step: &'a Value,
    pub records: &'a Value,
    pub totals: &'a Value,
    pub sheet: &'a Value,
    pub input: &'a Value,
}
#[derive(Default)]
struct Outcome {
    extra: serde_json::Map<String, Value>,
    set: serde_json::Map<String, Value>,
    add: serde_json::Map<String, Value>,
    rolled: Vec<Value>,
    join: Vec<Value>,
    stow: Vec<Value>,
}
impl Outcome {
    fn record(&mut self, label: &str, expr: &str, draws: &mut Draws) -> Result<i64> {
        let roll = (draws.roll)(expr)?;
        self.rolled.push(json!({"label":label,"expression":roll["expression"],"total":roll["total"],"detail":roll["detail"]}));
        roll["total"]
            .as_i64()
            .context("Missing creation roll total.")
    }
    fn finish(self, step: &Value) -> Value {
        let mut write = json!({});
        if !self.add.is_empty() {
            write["add"] = Value::Object(self.add)
        }
        if !self.set.is_empty() {
            write["set"] = Value::Object(self.set)
        }
        if !self.join.is_empty() {
            write["join"] = Value::Array(self.join)
        }
        if !self.stow.is_empty() {
            write["stow"] = Value::Array(self.stow)
        }
        if step["kind"] == "roll-table" {
            change::editable(step, &mut write)
        }
        let mut out =
            json!({"stepId":step["id"],"kind":step["kind"],"applied":write,"rolled":self.rolled});
        if let Some(v) = out.as_object_mut() {
            v.extend(self.extra)
        }
        out
    }
}
impl Step<'_> {
    pub fn perform(&self, draws: &mut Draws) -> Result<Value> {
        let mut out = Outcome::default();
        let s = self.step;
        match text(&s["kind"]) {
            "roll-scores" => self.scores(&mut out, draws)?,
            "grant" => self.grant(&mut out, draws)?,
            "roll-table" => self.table(&mut out, draws)?,
            "packet" => self.packet(&mut out, draws)?,
            "save" => {
                let dice = &self.source.system["dice"];
                let sides = dice["save"]["sides"]
                    .as_i64()
                    .context("This system does not define saving throws.")?;
                let k = text(&s["key"]);
                let target=number(&self.sheet[k]).filter(|v|v.fract()==0.&&*v>=1.&&*v<=sides as f64).with_context(||format!("This save is rolled against \"{k}\", which the sheet has no score in yet."))? as i64;
                let roll = out.record(text(&s["label"]), &format!("d{sides}"), draws)?;
                let result = crate::dice::save_with_sheet(
                    &json!(roll),
                    &json!(target),
                    "normal",
                    dice,
                    self.sheet,
                )?;
                out.rolled[0]["result"] = result["label"].clone();
                out.extra.insert("save".into(),json!({"type":s["type"],"roll":roll,"target":target,"passed":result["passed"],"label":result["label"],"matched":result["passed"]==(s["on"]=="success")}));
            }
            "derive" => {
                let selected = &self.records[text(&s["id"])]["selectedRatings"];
                for rule in list(&s["derive"]) {
                    if let Some(value) = ratings::selected(s, rule, self.sheet, selected) {
                        out.set.insert(text(&rule["key"]).into(), value);
                    }
                }
            }
            "set" => {
                for key in keys(&s["values"]) {
                    if s["defaults"] != true
                        || self.sheet.get(key).is_none()
                        || self.sheet[key] == ""
                    {
                        out.set.insert(key.into(), s["values"][key].clone());
                    }
                }
            }
            "rules" | "text" => {}
            _ => bail!("Unknown creation step."),
        }
        Ok(out.finish(s))
    }
    fn scores(&self, out: &mut Outcome, draws: &mut Draws) -> Result<()> {
        let step = self.step;
        let slots = list(&step["scores"]);
        let previous = &self.records[text(&step["id"])];
        let choice = self.input.get("choice");
        let score = |s: &Value, n: &Value| {
            let mut entry = json!({"label":s["label"],"currentKey":s["currentKey"]});
            if let Some(k) = s.get("maximumKey") {
                entry["maximumKey"] = k.clone()
            }
            entry["total"] = n.clone();
            entry
        };
        let sequential = step["sequential"] == true || step["sequential"].is_object();
        let mut scores = vec![];
        if sequential {
            let mut saved = list(&previous["scores"]).to_vec();
            out.rolled = list(&previous["rolled"]).to_vec();
            ensure!(
                saved.len() < slots.len(),
                "Every score has already been assigned."
            );
            if let Some(last) = out.rolled.last() {
                let dest = slots
                    .iter()
                    .find(|s| {
                        Some(&s["currentKey"]) == choice
                            && !saved.iter().any(|v| v["currentKey"] == s["currentKey"])
                    })
                    .context("Assign the pending roll to an unused score.")?;
                saved.push(score(dest, &last["total"]));
            } else {
                ensure!(
                    choice.is_none(),
                    "Roll the first score before assigning it."
                )
            }
            for slot in slots {
                if let Some(entry) = saved.iter().find(|v| v["currentKey"] == slot["currentKey"]) {
                    scores.push(entry.clone())
                }
            }
            if scores.len() < slots.len() {
                out.record(
                    &format!("Roll {}", scores.len() + 1),
                    text(&slots[scores.len()]["dice"]),
                    draws,
                )?;
            }
        } else {
            for slot in slots {
                let n = out.record(text(&slot["label"]), text(&slot["dice"]), draws)?;
                scores.push(score(slot, &json!(n)))
            }
        }
        if if sequential {
            scores.len() == slots.len()
        } else {
            step["rearrange"].is_null()
        } {
            let values = Value::Array(scores.iter().map(|v| v["total"].clone()).collect());
            if let Value::Object(fields) = scores::assignment(step, &values) {
                out.set = fields
            }
        }
        if slots.len() == 1 && scores.len() == 1 {
            out.extra.insert("total".into(), scores[0]["total"].clone());
        }
        out.extra.insert("scores".into(), Value::Array(scores));
        out.extra.insert("source".into(), json!("rolled"));
        Ok(())
    }
    fn candidates(&self, offers: Vec<Value>) -> Value {
        Value::Array(
            offers
                .into_iter()
                .map(|offer| {
                    let raw = text(&offer["text"]);
                    let preferred = offer["listKey"].as_str();
                    let matched = change::item(self.source.stock, raw, preferred);
                    let mut value = json!({"text":raw});
                    if let Some(desc) = offer["description"].as_str().filter(|s| !s.is_empty()) {
                        value["description"] = json!(desc)
                    }
                    if let Some(key) = preferred.or_else(|| matched.map(|(k, _)| k)) {
                        value["listKey"] = json!(key)
                    }
                    if let Some((_, item)) = matched {
                        value["itemId"] = item["id"].clone();
                        value["label"] = item["label"].clone()
                    }
                    value
                })
                .collect(),
        )
    }
}
