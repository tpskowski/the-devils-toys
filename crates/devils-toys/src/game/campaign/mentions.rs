//! The same remark grammar locates source spans as in the live Wiki editor.
//! Rewrite only the target attribute, never the escaped Markdown label.
use super::*;
use devils_rules::wiki::{Span, replace};

#[derive(serde::Deserialize)]
pub(super) struct Directive {
    #[serde(flatten)]
    pub span: Span,
    pub source: String,
}
fn quote(target: &str) -> String {
    if !target.is_empty()
        && !target.contains(['\t', '\n', '\r', ' ', '"', '\'', '<', '=', '>', '`', '}'])
    {
        return target.to_owned();
    }
    let (q, escaped) = if target.matches('"').count() <= target.matches('\'').count() {
        ('"', "&#x22;")
    } else {
        ('\'', "&#x27;")
    };
    let value = target.replace('&', "&amp;").replace(q, escaped);
    format!("{q}{value}{q}")
}
impl Directive {
    pub fn retarget(&self, key: &str, value: &str) -> Result<String> {
        let raw = &self.source;
        let mut escaped = false;
        for (i, c) in raw.char_indices().skip_while(|(_, c)| *c != '[') {
            if escaped {
                escaped = false;
                continue;
            }
            if c == '\\' {
                escaped = true;
                continue;
            }
            if c == ']' {
                if raw[i..].starts_with("]{") {
                    return Ok(format!("{}{key}={}}}", &raw[..i + 2], quote(value)));
                }
                break;
            }
        }
        anyhow::bail!("A campaign wiki directive could not be re-serialized.")
    }
}
pub(super) fn scan(g: &Game, markdown: &str, attribute: &str) -> Result<Vec<Directive>> {
    let spans = crate::markdown::parse(g.registry, markdown)?.spans(Some(attribute))?;
    let sources = devils_rules::wiki::fragments(markdown, &spans)?;
    Ok(spans
        .into_iter()
        .zip(sources)
        .map(|(span, source)| Directive { span, source })
        .collect())
}
pub(super) fn rewrite(
    g: &Game,
    markdown: &str,
    attribute: &str,
    mut change: impl FnMut(&Directive) -> Result<String>,
) -> Result<String> {
    let hits = scan(g, markdown, attribute)?;
    let mut edits = hits
        .iter()
        .rev()
        .map(|v| Ok((&v.span, change(v)?)))
        .collect::<Result<Vec<_>>>()?;
    edits.reverse();
    replace(
        markdown,
        edits.iter().map(|(span, value)| (*span, value.as_str())),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoted_targets() {
        assert_eq!(quote("npcs/item.json"), "npcs/item.json");
        assert_eq!(quote("a \"b\" & c"), "'a \"b\" &amp; c'");
        assert_eq!(quote("a'b\"c"), "\"a'b&#x22;c\"");
        let d = Directive {
            span: Span {
                kind: "page".into(),
                target: "2".into(),
                label: "a]".into(),
                start: 0,
                end: 0,
            },
            source: r":page[a\]]{id=2}".to_owned(),
        };
        assert_eq!(
            d.retarget("path", "wiki/a & b").unwrap(),
            r#":page[a\]]{path="wiki/a &amp; b"}"#
        );
    }
}
