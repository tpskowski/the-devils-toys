//! Interpret remark's ordered syntax records in Rust. Attribute syntax is
//! never included in a search result, even for unknown or broken mentions.
use super::*;
use anyhow::Context;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Default, Deserialize)]
pub struct Syntax {
    nodes: Vec<Directive>,
    values: Vec<String>,
}
#[derive(Deserialize)]
struct Directive {
    #[serde(rename = "type")]
    node: String,
    name: String,
    attributes: HashMap<String, Value>,
    children: Vec<String>,
    start: usize,
    end: usize,
    from: usize,
    to: usize,
}

impl Syntax {
    fn label(&self, d: &Directive) -> Result<String> {
        Ok(self
            .values
            .get(d.from..d.to)
            .context("Invalid Wiki directive text range")?
            .concat())
    }

    /// In a live Wiki, pages have slugs and other entities have IDs. An
    /// archive pass may request just one portable or installed attribute.
    pub fn spans(&self, attribute: Option<&str>) -> Result<Vec<Span>> {
        let mut result = vec![];
        for d in &self.nodes {
            if d.node != "textDirective"
                || d.attributes.len() != 1
                || !matches!(
                    d.name.as_str(),
                    "pc" | "npc" | "follower" | "asset" | "item" | "page"
                )
                || d.children.is_empty()
                || d.children.iter().any(|s| s != "text")
            {
                continue;
            }
            let attr = attribute.unwrap_or(if d.name == "page" { "slug" } else { "id" });
            let Some(target) = d
                .attributes
                .get(attr)
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty())
            else {
                continue;
            };
            let label = self.label(d)?;
            if !label.is_empty() {
                result.push(Span {
                    kind: d.name.clone(),
                    target: target.to_owned(),
                    label,
                    start: d.start,
                    end: d.end,
                });
            }
        }
        Ok(result)
    }
    pub fn searchable(&self, source: &str) -> Result<String> {
        if self.nodes.is_empty() {
            return Ok(source.to_owned());
        }
        let mut edits = vec![];
        let mut end = 0;
        for d in &self.nodes {
            // A leaf/container directive owns the text of its children.
            if d.start < end {
                continue;
            }
            edits.push((d.start, d.end, self.label(d)?));
            end = d.end;
        }
        replace_ranges(source, edits.iter().map(|(a, b, s)| (*a, *b, s.as_str())))
    }
}
/// Keep offsets in UTF-16 until we have recovered the exact source,
/// including escaped brackets and entities in the label.
pub fn fragments(source: &str, spans: &[Span]) -> Result<Vec<String>> {
    if spans.is_empty() {
        return Ok(vec![]);
    }
    let original = source.encode_utf16().collect::<Vec<_>>();
    spans
        .iter()
        .map(|s| {
            Ok(String::from_utf16(
                original
                    .get(s.start..s.end)
                    .context("Invalid directive boundaries")?,
            )?)
        })
        .collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn inner_mentions_and_search_without_attributes() {
        let s = ":unknown[:npc[fox]{id=7}]{extra=hidden}";
        let syntax:Syntax=serde_json::from_value(json!({"nodes":[
            {"type":"textDirective","name":"unknown","attributes":{"extra":"hidden"},"children":["textDirective"],"start":0,"end":s.len(),"from":0,"to":1},
            {"type":"textDirective","name":"npc","attributes":{"id":"7"},"children":["text"],"start":9,"end":24,"from":0,"to":1}
        ],"values":["fox"]})).unwrap();
        assert_eq!(syntax.searchable(s).unwrap(), "fox");
        let spans = syntax.spans(None).unwrap();
        assert_eq!(fragments(s, &spans).unwrap(), [":npc[fox]{id=7}"]);
        assert!(syntax.spans(Some("path")).unwrap().is_empty());
    }
}
