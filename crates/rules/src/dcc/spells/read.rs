//! Printed tables can contain narrative paragraphs, effects from a
//! continued page and role-specific targets in the same row.
use super::*;
pub fn result(raw: &str, score: i64) -> Option<Value> {
    static NORMALIZE: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
            (r"(?m)^([0-9]+(?:[-–—][0-9]+|\+)?):[ \t]+", "**$1** "),
            (
                r"(?m)^\*\*([0-9]+)-[0-9]+ and [0-9]+-([0-9]+)\*\*",
                "**$1-$2**",
            ),
            (r"(?m)^\| ([0-9]+(?:-[0-9]+|\+)?) \| (.+?) \|$", "**$1** $2"),
            (r"(?m)^\|  \| (.+?) \|$", "$1"),
            (
                r"(?im)^([0-9]+(?:-[0-9]+|\+)?) ([0-9]+ (?:round|turn|hour|day)|instantaneous)",
                "**$1** $2",
            ),
        ]
        .into_iter()
        .map(|(p, v)| (Regex::new(p).unwrap(), v))
        .collect()
    });
    static BAND: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?m)^\*\*([0-9]+)(?:[-–—]([0-9]+)|(\+))?\*\*[ \t]+").unwrap()
    });
    static STOP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^#{1,4} ").unwrap());
    let mut value = raw.to_owned();
    for (re, template) in NORMALIZE.iter() {
        if let std::borrow::Cow::Owned(next) = re.replace_all(&value, *template) {
            value = next
        }
    }
    let score = score.max(1);
    let mut rows = BAND.captures_iter(&value);
    let row = rows.find(|c| {
        let low = c[1].parse::<i64>().unwrap_or(i64::MAX);
        let high = c
            .get(2)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(low);
        low <= score && (c.get(3).is_some() || score <= high)
    })?;
    let title = row.get(0)?;
    let end = rows
        .next()
        .and_then(|c| c.get(0))
        .map_or(value.len(), |m| m.start());
    let body = &value[title.end()..end];
    let first = STOP.find(body).map_or(body.len(), |m| m.start());
    Some(json!({"band":title.as_str().replace('*',"").trim(),"text":body[..first].trim()}))
}
pub fn fumble(line: &str, score: i64) -> Option<String> {
    static TABLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\(([0-9]+)(?:[-–]([0-9]+)|( or less)|(\+))?\)\s*").unwrap());
    let mut rows = TABLE.captures_iter(line);
    let row = rows.find(|c| {
        let low = c[1].parse::<i64>().unwrap_or(i64::MAX);
        let high = c
            .get(2)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(low);
        (c.get(3).is_some() || low <= score) && (c.get(4).is_some() || score <= high)
    })?;
    let end = rows
        .next()
        .and_then(|c| c.get(0))
        .map_or(line.len(), |m| m.start());
    Some(
        line[row.get(0)?.end()..end]
            .trim()
            .trim_end_matches(['.', ',', ';'])
            .to_string(),
    )
}
pub fn mercurial(markdown: &str, score: i64) -> Option<String> {
    static START: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?im)^#### Table 5-2: Mercurial Magic\s*$").unwrap());
    static STOP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?im)^#### ([^\r\n]*)").unwrap());
    static HUNDRED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\*\*00\*\*").unwrap());
    let block = &markdown[START.find(markdown)?.end()..];
    let end = STOP
        .captures_iter(block)
        .find(|c| {
            !c[1]
                .to_lowercase()
                .starts_with("table 5-2: mercurial magic, continued")
        })
        .and_then(|c| c.get(0))
        .map_or(block.len(), |v| v.start());
    let table = HUNDRED.replace_all(&block[..end], "**100**");
    result(&table, score.clamp(1, 100)).map(|v| text(&v["text"]).to_owned())
}
pub fn disapproval(markdown: &str, score: i64) -> Option<String> {
    static START: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?im)^#### Table 5-7: Disapproval\s*$").unwrap());
    static PAGE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?im)^### Magic · page [0-9]+\s*$|^#### Table 5-7: Disapproval, continued\s*$")
            .unwrap()
    });
    let table = PAGE.replace_all(&markdown[START.find(markdown)?.end()..], "");
    result(&table, score).map(|v| text(&v["text"]).to_owned())
}
pub fn rules(d: &Value, legacy: &Value, md: &str, name: &str, note: &str, arcane: bool) -> Value {
    static PRINTED: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)Level:\s*([1-5])").unwrap());
    static RANK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^([1-5])(?:st|nd|rd|th)-level").unwrap());
    let settings = super::settings(d, legacy);
    let selected = key(name);
    let forms = settings["reverseForms"]
        .as_object()
        .into_iter()
        .flatten()
        .find(|(k, v)| key(k) == selected || truthy(v) && key(text(v)) == selected);
    let id = forms.map_or(selected, |(k, _)| key(k));
    let book = books(d, md);
    let find = |mode| {
        entries(
            md,
            text(&book[if mode { "arcane" } else { "divine" }]),
            None,
        )
        .into_iter()
        .find(|v| key(text(&v["name"])) == id)
    };
    let primary = find(arcane);
    let absent = primary.is_none();
    let entry = primary.or_else(|| find(!arcane));
    let printed = entry
        .as_ref()
        .and_then(|e| PRINTED.captures(text(&e["overview"])))
        .and_then(|c| c[1].parse::<usize>().ok());
    let rank = RANK
        .captures(note)
        .and_then(|c| c[1].parse::<usize>().ok())
        .or_else(|| {
            if !arcane {
                return None;
            }
            list(&d["arcaneSpells"])
                .iter()
                .position(|v| list(v).iter().any(|n| key(text(n)) == id))
                .map(|i| i + 1)
        })
        .or(printed)
        .unwrap_or(1);
    let borrowed = arcane && absent && entry.is_some();
    let penalty = if borrowed && printed.is_some_and(|v| v != rank) {
        n(&settings["borrowedPenalty"])
    } else {
        0
    };
    let mut result = json!({"key":id,"rank":rank,"borrowed":borrowed,"minimum":n(&settings["minimumBurn"][&id]),"borrowedPenalty":penalty});
    if let Some((k, v)) = forms {
        result["forms"] = json!([k, v])
    }
    if let Some(v) = entry {
        result["entry"] = v
    }
    result
}
