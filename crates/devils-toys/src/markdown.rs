//! Use the editor grammar to decode spans and text leaves. Target rules,
//! search indexing, title normalization and edits are native.
use crate::{api, contract::space, registry::Registry};
use anyhow::{Context, Result};
use devils_rules::wiki::{self, Syntax};
use serde_json::{Value, json};

pub fn parse(registry: &Registry, md: &str) -> Result<Syntax> {
    if !md.contains(':') {
        return Ok(Syntax::default());
    }
    Ok(serde_json::from_value(registry.validate(
        "directiveSyntax",
        &Value::String(md.to_owned()),
    )?)?)
}

pub fn title(registry: &Registry, md: &Value) -> Result<String> {
    let headings: Vec<Vec<String>> =
        serde_json::from_value(registry.validate("headingSyntax", md)?)?;
    let Some(first) = headings.first() else {
        return Ok(String::new());
    };
    Ok(api::clip(
        &first
            .concat()
            .split(space)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" "),
        160,
    ))
}

pub fn probe(registry: &Registry, args: &Value) -> Result<Value> {
    let md = args[0].as_str().context("Missing Markdown")?;
    let tree = parse(registry, md)?;
    let mut output = json!({"live":tree.spans(None)?,"text":tree.searchable(md)?,"heading":title(registry,&args[0])?});
    for k in ["id", "path", "slug"] {
        let spans = tree.spans(Some(k))?;
        let raw = wiki::fragments(md, &spans)?;
        let mut records = serde_json::to_value(spans)?;
        for (entry, text) in records
            .as_array_mut()
            .context("Invalid Wiki records")?
            .iter_mut()
            .zip(raw)
        {
            entry["source"] = Value::String(text);
        }
        output[k] = records;
    }
    Ok(output)
}
