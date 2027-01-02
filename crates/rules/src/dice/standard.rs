//! Parse once, then obtain the requested logical dice from an injected
//! source. Paired digits stay in a single selector group.
use super::*;
use regex::Regex;
use std::sync::LazyLock;

#[derive(Debug, Clone)]
pub struct Expression {
    pub text: String,
    pub sides: i64,
    pub count: usize,
    pub selector: Option<(String, usize)>,
    pub modifier: i64,
    pub tens: bool,
}
pub fn parse(expression: &str) -> Result<Expression> {
    static DICE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(
            r"^([0-9]{{0,2}})d({})(?:(kh|kl|dh|dl)([0-9]{{0,2}}))?([+-][0-9]{{1,3}})?$",
            crate::tables::sides_pattern()
        ))
        .unwrap()
    });
    static TENS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([0-9]{0,2})d%10$").unwrap());
    let mut text: String = expression
        .chars()
        .filter(|&c| !c.is_whitespace() && c != '\u{feff}')
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if let Some(pos) = text.find("d%")
        && !text[pos + 2..].starts_with("10")
    {
        text.replace_range(pos..pos + 2, "d100")
    }
    if text.ends_with("d00") {
        text.replace_range(text.len() - 3.., "d%10")
    }
    let tens = TENS.is_match(&text);
    if tens {
        text = text.replace('%', "")
    }
    let m = DICE
        .captures(&text)
        .ok_or_else(|| anyhow::anyhow!("Use a dice expression like 2d6+1 or 2d20kl1."))?;
    let count = m[1].parse::<usize>().unwrap_or(1);
    ensure!((1..=20).contains(&count), "{COUNT}");
    let sides = m[2].parse::<i64>()?;
    let selector = m
        .get(3)
        .map(|s| (s.as_str().to_owned(), m[4].parse::<usize>().unwrap_or(1)));
    let modifier_text = m.get(5).map_or("", |v| v.as_str());
    let modifier = modifier_text.parse::<i64>().unwrap_or(0);
    let mut canonical = if tens {
        format!("{count}d%10")
    } else {
        format!("{count}d{sides}")
    };
    if let Some((name, n)) = &selector {
        ensure!(
            (1..=count).contains(n),
            "Keep or drop between 1 and the number of dice rolled."
        );
        ensure!(!name.starts_with('d') || count != *n, "{DROP}");
        canonical.push_str(&format!("{name}{n}"));
    }
    canonical.push_str(modifier_text);
    Ok(Expression {
        text: canonical,
        sides,
        count,
        selector,
        modifier,
        tens,
    })
}

pub(super) fn partition(
    rolls: &[i64],
    selector: &str,
    count: usize,
) -> (Vec<bool>, Vec<i64>, Vec<i64>) {
    let mut order = (0..rolls.len()).collect::<Vec<_>>();
    let mut selected = vec![selector.starts_with('d'); rolls.len()];
    // Stable sorting makes equal dice prefer the earlier physical index.
    // Match the deployed result-mode behavior. The parser hands us
    // "kl"/"dl", but an explicit free-roll mode includes the trailing 1.
    if selector.ends_with('l') {
        order.sort_by_key(|&i| rolls[i])
    } else {
        order.sort_by_key(|&i| std::cmp::Reverse(rolls[i]))
    }
    for i in order.into_iter().take(count) {
        selected[i] = !selected[i]
    }
    let (mut kept, mut dropped) = (vec![], vec![]);
    for (i, &v) in rolls.iter().enumerate() {
        if selected[i] {
            kept.push(v)
        } else {
            dropped.push(v)
        }
    }
    (selected, kept, dropped)
}
impl Expression {
    fn compound(&self) -> Option<i64> {
        match self.sides {
            44 => Some(4),
            66 => Some(6),
            _ => None,
        }
    }
    pub fn draws(&self) -> usize {
        self.count * if self.compound().is_some() { 2 } else { 1 }
    }
    pub fn roll(&self, mut draw: impl FnMut(i64) -> Result<i64>) -> Result<Value> {
        let mut rolls = Vec::with_capacity(self.count);
        let mut dice = Vec::new();
        let mut parts = Vec::new();
        for group in 0..self.count {
            let value = if let Some(sides) = self.compound() {
                let tens = draw(sides)? + 1;
                let units = draw(sides)? + 1;
                let value = tens * 10 + units;
                for (role, v) in [("tens", tens), ("units", units)] {
                    dice.push(json!({"group":group,"definition":format!("d{sides}"),"shape":sides,"face":v-1,"value":v,"role":role}));
                }
                parts.push(format!("[{tens}, {units}] → {value}"));
                value
            } else if self.tens || self.sides == 100 {
                let value = if self.tens {
                    draw(10)? * 10
                } else {
                    draw(100)? + 1
                };
                let tens = (value % 100) / 10;
                let units = value % 10;
                dice.push(json!({"group":group,"definition":"d%10","shape":10,"face":tens,"value":tens*10,"role":"tens","labels":[0,10,20,30,40,50,60,70,80,90]}));
                if !self.tens {
                    dice.push(json!({"group":group,"definition":"d%1","shape":10,"face":units,"value":units,"role":"units","labels":[0,1,2,3,4,5,6,7,8,9]}))
                }
                value
            } else {
                let sides = self.sides;
                let face = draw(sides)?;
                dice.push(json!({"group":group,"definition":format!("d{sides}"),"shape":sides,"face":face,"value":face+1}));
                face + 1
            };
            rolls.push(value)
        }
        let (kept_indexes, kept, dropped) = if let Some((selector, n)) = &self.selector {
            partition(&rolls, selector, *n)
        } else {
            (vec![true; self.count], rolls.clone(), vec![])
        };
        for die in &mut dice {
            die["kept"] = json!(kept_indexes[die["group"].as_u64().unwrap() as usize]);
        }
        let total = kept.iter().sum::<i64>() + self.modifier;
        let modifier = match self.modifier {
            0 => String::new(),
            m if m > 0 => format!(" + {m}"),
            m => format!(" − {}", -m),
        };
        let detail = if self.tens {
            format!(
                "[{}]",
                rolls
                    .iter()
                    .map(|v| format!("{v:02}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        } else if !dropped.is_empty() {
            let parts = if parts.is_empty() {
                String::new()
            } else {
                format!("{} · ", parts.join(", "))
            };
            format!("{parts}kept {kept:?} · dropped {dropped:?}{modifier}")
        } else if !parts.is_empty() {
            format!("{}{modifier}", parts.join(", "))
        } else {
            format!("{rolls:?}{modifier}")
        };
        Ok(
            json!({"expression":self.text,"total":total,"rolls":rolls,"keptRolls":kept,"droppedRolls":dropped,"modifier":self.modifier,"detail":detail,"dice":dice}),
        )
    }
}
