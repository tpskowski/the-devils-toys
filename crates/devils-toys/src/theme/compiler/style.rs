//! PostCSS supplies syntax nodes. The renderer accepts only a semantic
//! selector, at most one media condition, and a bounded declaration list.
use super::*;
use crate::contract::space;
use anyhow::bail;

macro_rules! pattern {
    ($value:literal) => {{
        static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new($value).expect("CSS pattern"));
        &*RE
    }};
}
mod property;
pub(super) struct Compiler<'a> {
    pub registry: &'a Registry,
    pub assets: &'a Assets<'a>,
    pub sheets: &'a Value,
}
struct OutputStyles<'a> {
    css: Css,
    constants: &'a mut HashSet<String>,
    size: usize,
}
fn selector(input: &str) -> Result<(&str, String)> {
    let m=pattern!(r#"^\[data-ui="([a-z-]+)"\](?:\[data-(state|health|relation|combat|turn|level)="([a-z-]+)"\])?(?::(hover|active|focus-visible|focus-within|disabled|checked))?$"#)
        .captures(input).context("Use one semantic selector such as [data-ui=\"button\"]:hover")?;
    let name = m.get(1).context("Missing selector")?.as_str();
    let mut suffix = String::new();
    if let Some(k) = m.get(2) {
        let value = &m[3];
        if k.as_str() == "state" {
            suffix.push_str(
                GRAMMAR
                    .states
                    .get(value)
                    .with_context(|| format!("Unknown state: {value}"))?,
            );
        } else {
            suffix = format!("[data-{}=\"{value}\"]", k.as_str());
        }
    }
    if let Some(pseudo) = m.get(4) {
        suffix.push(':');
        suffix.push_str(pseudo.as_str());
    }
    Ok((name, format!("{}{suffix}", hook(name)?)))
}

impl Compiler<'_> {
    pub(super) fn compile(
        &self,
        m: &Value,
        css: Css,
        constants: &mut HashSet<String>,
    ) -> Result<Css> {
        let mut out = OutputStyles {
            css,
            constants,
            size: 0,
        };
        let mut sources = vec![];
        for file in list(&m["stylesheets"]) {
            let file = text(file);
            ensure!(file.ends_with(".css"), "Stylesheets must end in .css.");
            let raw = self
                .sheets
                .get(file)
                .filter(|v| v.is_string())
                .with_context(|| format!("Missing stylesheet: {file}"))?;
            sources.push(raw);
        }
        for source in sources {
            let css = text(source);
            ensure!(
                !css.contains('\\') && !css.contains("/*#") && !css.contains("/*@"),
                "CSS escapes and source maps are unsupported."
            );
            let parsed = self.registry.validate("cssSyntax", source)?;
            if let Some(reason) = parsed["error"].as_str() {
                bail!("{reason}");
            }
            self.rules(
                &mut out,
                parsed["nodes"]
                    .as_array()
                    .context("Missing stylesheet nodes")?,
                "",
            )?;
        }
        Ok(out.css)
    }
    fn rules(&self, out: &mut OutputStyles, nodes: &[Value], media: &str) -> Result<()> {
        for rule in nodes {
            let params = text(&rule["params"]);
            if rule["type"] == "atrule"
                && rule["name"] == "media"
                && media.is_empty()
                && rule["nodes"].is_array()
                && pattern!(r"^\((?:max|min)-width:[\s\u{feff}&&[^\u{85}]]*[0-9]{2,4}px\)$")
                    .is_match(params)
            {
                self.rules(out, list(&rule["nodes"]), params)?;
                continue;
            }
            ensure!(
                rule["type"] == "rule",
                "Only semantic rules and width media queries are supported. Use the manifest for fonts, motion and imports."
            );
            let (name, target) = selector(text(&rule["selector"]))?;
            let mut groups = Css::new();
            for d in list(&rule["nodes"]) {
                ensure!(
                    d["type"] == "decl" && d["important"] == false,
                    "Nested rules and !important are unsupported."
                );
                let (group, value) = property::compile(d, name, self.assets, out.constants)?;
                append(
                    &mut groups,
                    group,
                    &format!("{}:{value}!important;", text(&d["prop"])),
                );
            }
            for (group, body) in groups {
                let mut rule = format!("{target}{{{}}}", text(&body));
                if !media.is_empty() {
                    rule = format!("@media {media}{{{rule}}}");
                }
                out.size += rule.encode_utf16().count();
                ensure!(out.size <= 256 * 1024, "Theme styles exceed 256 KiB.");
                append(&mut out.css, &group, &rule);
            }
        }
        Ok(())
    }
}
