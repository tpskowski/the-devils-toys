//! Interpreter for the bounded, declarative spell operations. Only named
//! registers and the four allowed state fields can be written by a step.
use super::*;
use std::collections::HashMap;
mod legacy;
pub struct Effect<'a> {
    pub score: i64,
    pub option: usize,
    pub text: &'a str,
    pub rank: i64,
    pub sheet: &'a Value,
    pub state: &'a Value,
    pub target: i64,
    pub expression: &'a str,
}
struct Actions<'a> {
    lines: Vec<String>,
    next: Value,
    values: HashMap<String, i64>,
    draw: &'a mut dyn FnMut(&str) -> Result<i64>,
}
impl Actions<'_> {
    fn save_line(&mut self, face: i64, bonus: i64, dc: i64) -> Result<bool> {
        let total = face
            .checked_add(bonus)
            .context("Invalid effect modifier.")?;
        let passed = total >= dc;
        self.lines.push(format!(
            "{total} vs DC {dc} · {}",
            if passed { "Pass" } else { "Fail" }
        ));
        Ok(passed)
    }
    fn roll(&mut self, label: &str, count: i64, sides: i64, bonus: i64) -> Result<i64> {
        self.draw_line(label, &check::formula(&format!("{count}d{sides}"), bonus))
    }
    fn draw_line(&mut self, label: &str, formula: &str) -> Result<i64> {
        let value = (self.draw)(formula)?;
        self.lines.push(format!("{label} ({formula}) = {value}"));
        Ok(value)
    }
    fn entry(&mut self, raw: &str, index: i64) {
        self.lines
            .push(fumble(raw, index).unwrap_or_else(|| format!("See effect {index} in the rules.")))
    }
    fn put(&mut self, k: &str, result: i64) {
        self.values.insert(k.to_owned(), result);
        match k {
            "rifts" | "condition" | "burst" => self.next[k] = json!(result),
            "dispelled" => self.next[k] = json!(result != 0),
            _ => {}
        }
    }
    fn get(&self, k: &str) -> i64 {
        self.values.get(k).copied().unwrap_or_default()
    }
    fn number(&self, v: &Value) -> i64 {
        match v.as_str() {
            Some(k) => self.get(k),
            None => n(v),
        }
    }
    fn step(&mut self, input: &Effect, v: &Value) -> Result<()> {
        static FIELD: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"\{([a-zA-Z0-9_]+)\}").unwrap());
        if let Some(w) = v.get("when") {
            let Some(&current) = self.values.get(text(&w[0])) else {
                return Ok(());
            };
            let low = n(&w[2]);
            let ok = match text(&w[1]) {
                "eq" => current == low,
                "ge" => current >= low,
                _ => current >= low && current <= n(&w[3]),
            };
            if !ok {
                return Ok(());
            }
        }
        let value = self
            .number(&v["value"])
            .checked_add(self.number(&v["add"]))
            .and_then(|x| x.checked_mul(integer(&v["multiply"]).unwrap_or(1)))
            .and_then(|x| x.checked_div_euclid(integer(&v["divide"]).unwrap_or(1)))
            .context("Invalid effect value.")?;
        let label = FIELD
            .replace_all(text(&v["label"]), |c: &regex::Captures<'_>| {
                self.get(&c[1]).to_string()
            })
            .into_owned();
        let result = match text(&v["op"]) {
            "text" => {
                self.lines.push(label);
                return Ok(());
            }
            "entry" => {
                let index = if v.get("value").is_some() {
                    value
                } else {
                    self.get("last")
                };
                self.entry(input.text, index);
                return Ok(());
            }
            "draw" => {
                self.draw_line(&label, input.expression)?;
                return Ok(());
            }
            "roll" => {
                let value = self.roll(
                    &label,
                    v.get("count").map_or(1, |v| self.number(v)),
                    n(&v["sides"]),
                    self.number(&v["bonus"]),
                )?;
                self.put("last", value);
                value
            }
            "chance" => {
                let percent = value.min(100);
                let result =
                    i64::from(self.roll(&format!("Chance {percent}%"), 1, 100, 0)? <= percent);
                self.put("passed", result);
                result
            }
            "save" => {
                let face = self.roll(&label, 1, n(&v["sides"]), 0)?;
                let pass = self.save_line(face, self.number(&v["bonus"]), value)?;
                self.put("passed", i64::from(pass));
                self.put("passedFace", if pass { face } else { 0 });
                i64::from(pass)
            }
            "set" => value,
            _ => bail!("Invalid spell effect."),
        };
        if let Some(name) = v["key"].as_str() {
            self.put(name, result)
        }
        Ok(())
    }
}
impl Effect<'_> {
    pub fn run(
        &self,
        magic: &Value,
        legacy: bool,
        mut draw: impl FnMut(&str) -> Result<i64>,
    ) -> Result<Value> {
        let mut op = Actions {
            lines: vec![],
            next: self
                .state
                .as_object()
                .cloned()
                .map(Value::Object)
                .unwrap_or_else(|| json!({})),
            values: HashMap::new(),
            draw: &mut draw,
        };
        op.put("rank", self.rank);
        op.put("target", self.target);
        for (source, fields) in [
            (
                self.sheet,
                &["fortitudeSave", "willSave", "intelligenceModifier"][..],
            ),
            (
                self.state,
                &["rifts", "burst", "condition", "dispelled"][..],
            ),
        ] {
            for &k in fields {
                let value = if source[k] == true { 1 } else { n(&source[k]) };
                op.values.insert(k.to_owned(), value);
            }
        }
        let action = &magic["actions"][self.score.to_string()][self.option];
        if legacy {
            op.legacy(self, text(&action["label"]))?
        } else {
            for step in list(&action["steps"]) {
                op.step(self, step)?
            }
        }
        let mut result = json!({"lines":op.lines,"next":op.next});
        for name in ["actionDie", "adjustment"] {
            if let Some(v) = op.values.get(name) {
                result[name] = json!(v)
            }
        }
        if let Some(v) = op.values.get("spellLost") {
            result["spellLost"] = json!(*v != 0)
        }
        Ok(result)
    }
}
