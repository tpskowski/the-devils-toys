//! Compile only semantic selectors and approved asset references. Raw CSS
//! from a theme is never used directly by either client.
mod style;
use super::{bundle::valid_hash, *};
use devils_archives::wire;
use regex::Regex;
use serde::Deserialize;
use serde_json::Map;
use std::{collections::HashMap, sync::LazyLock};

#[derive(Deserialize)]
struct Grammar {
    revision: i64,
    preview: String,
    blank: String,
    hooks: HashMap<String, String>,
    states: HashMap<String, String>,
    paints: HashSet<String>,
    fonts: HashSet<String>,
    functions: HashSet<String>,
    variables: HashSet<String>,
    colors: Vec<String>,
}
static GRAMMAR: LazyLock<Grammar> = LazyLock::new(|| {
    serde_json::from_slice(include_bytes!(concat!(env!("OUT_DIR"), "/THEME_GRAMMAR")))
        .expect("compiled theme grammar")
});
pub fn revision() -> i64 {
    GRAMMAR.revision
}

type Css = Map<String, Value>;
fn append(css: &mut Css, group: &str, value: &str) {
    if let Value::String(current) = css
        .entry(group)
        .or_insert_with(|| Value::String(String::new()))
    {
        current.push_str(value);
    }
}
fn hook(name: &str) -> Result<&'static str> {
    GRAMMAR
        .hooks
        .get(name)
        .map(String::as_str)
        .with_context(|| format!("Unknown data-ui hook: {name}"))
}

struct Assets<'a> {
    files: HashMap<&'a str, &'a Value>,
    families: HashMap<String, String>,
}
impl Assets<'_> {
    fn url(asset: &Value) -> Result<String> {
        let hash = asset["hash"]
            .as_str()
            .filter(|s| valid_hash(s))
            .context("Invalid asset hash.")?;
        Ok(format!("/api/theme-assets/{hash}"))
    }
    fn image(&self, k: &str, cursor: bool) -> Result<String> {
        let a = self
            .files
            .get(k)
            .filter(|a| {
                a["width"].as_u64().unwrap_or(0) > 0 && a["height"].as_u64().unwrap_or(0) > 0
            })
            .with_context(|| format!("Undeclared image: {k}"))?;
        if cursor {
            ensure!(
                a["mime"] == "image/png"
                    && a["width"].as_u64() <= Some(64)
                    && a["height"].as_u64() <= Some(64),
                "Cursors must be PNG up to 64 × 64."
            );
        }
        Self::url(a)
    }
    fn fonts(&mut self, m: &Value, hash: &str) -> Result<String> {
        let mut out = String::new();
        for f in list(&m["fonts"]) {
            let path = text(&f["path"]);
            let a = self
                .files
                .get(path)
                .filter(|a| text(&a["mime"]).starts_with("font/"))
                .with_context(|| format!("Undeclared font: {path}"))?;
            let family = text(&f["family"]);
            let name = format!("dt-{}-{family}", &hash[..20]);
            let url = Self::url(a)?;
            let style = f["style"].as_str().unwrap_or("normal");
            let weight = f["weight"].as_u64().unwrap_or(400);
            let fallback = f["fallback"].as_str().unwrap_or("system-ui");
            out.push_str(&format!("@font-face{{font-family:{name};src:url(\"{url}\");font-style:{style};font-weight:{weight};font-display:swap}}"));
            self.families
                .insert(family.into(), format!("{name},{fallback}"));
        }
        Ok(out)
    }
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn merge(m: &Value, variant: &Value, k: &str) -> Map<String, Value> {
    let mut values = m[k].as_object().cloned().unwrap_or_default();
    if let Some(extra) = variant[k].as_object() {
        values.extend(extra.clone());
    }
    values
}

fn effects(css: &mut Css, fx: &Value) -> Result<()> {
    let corners = match text(&fx["corners"]) {
        "cut" => "{border-radius:9px!important;corner-shape:bevel!important}",
        "round" => "{border-radius:10px!important}",
        _ => "",
    };
    if !corners.is_empty() {
        append(css, "effects", &format!("{}{corners}", hook("window")?));
    }
    if let Some(segments) = fx["segments"].as_f64() {
        let step = wire::compact(&json!(100. / segments));
        append(css,"effects",&format!("
      :is(.theme-progress,.combat-tracker-hp[data-health])::after {{
        content:''; display:block; pointer-events:none; height:5px;
        background:repeating-linear-gradient(90deg,transparent 0 calc({step}% - 2px),var(--rail) 0 {step}%),
          linear-gradient(to right,var(--friendly) var(--health-percent,0%),var(--rail) 0);
      }}"));
    }
    if let Some(pulse) = fx["pulse"].as_str() {
        append(
            css,
            "motion",
            &format!(
                "
      :is([data-health=critical],[data-state=warning],[data-state=critical]) {{
        --dt-glow:{pulse}; animation:dt-theme-pulse 3s ease-in-out infinite;
      }}"
            ),
        );
    }
    let lines = fx["scanlines"].as_f64().unwrap_or_default();
    let vignette = fx["vignette"].as_f64().unwrap_or_default();
    if lines != 0. || vignette != 0. {
        let header = ":is(.theme-example-window,.table-header,.tables-header)";
        let lines = wire::compact(&json!(lines));
        let vignette = wire::compact(&json!(vignette));
        append(
            css,
            "graphics",
            &format!(
                "
      {header}{{position:relative}}
      {header}::after {{
        content:''; position:absolute; inset:0; pointer-events:none; z-index:2;
        background:repeating-linear-gradient(0deg,rgb(0 0 0 / {lines}) 0 1px,transparent 1px 4px),
          radial-gradient(ellipse,transparent 55%,rgb(0 0 0 / {vignette}));
      }}"
            ),
        );
    }
    Ok(())
}
pub fn compile(registry: &Registry, source: &Value, hash: &str, notices: &Value) -> Result<Value> {
    let m = crate::contract::definition("theme", &source["manifest"])?;
    ensure!(valid_hash(hash), "Invalid theme hash.");
    bundle::check_api(&m)?;
    let mut assets = Assets {
        files: list(&source["assets"])
            .iter()
            .map(|a| (text(&a[0]), &a[1]))
            .collect(),
        families: HashMap::new(),
    };
    let faces = assets.fonts(&m, hash)?;
    let mut names = HashSet::new();
    let mut constants = HashSet::new();
    let mut looks = vec![];
    let styles = style::Compiler {
        registry,
        assets: &assets,
        sheets: &source["sheets"],
    };
    let base = styles.compile(&m, Css::new(), &mut constants)?;
    let default = json!({"id":"default","name":"Default"});
    for variant in std::iter::once(&default).chain(list(&m["variants"])) {
        ensure!(names.insert(text(&variant["id"])), "Duplicate variant id.");
        let mut css = styles.compile(variant, base.clone(), &mut constants.clone())?;
        for (role, family) in merge(&m, variant, "typography") {
            let family = text(&family);
            let name = assets
                .families
                .get(family)
                .with_context(|| format!("Unknown font family: {family}"))?;
            let target = if role == "application" {
                ":is(button,input,textarea,select,label,p,li,td,th,span,a,div,section,article)"
            } else {
                hook(&role)?
            };
            append(
                &mut css,
                "fonts",
                &format!("{target}{{font-family:{name}!important}}"),
            );
        }
        for (icon, file) in merge(&m, variant, "icons") {
            let target = hook(&format!("icon-{icon}"))?;
            let url = assets.image(text(&file), false)?;
            append(
                &mut css,
                "base",
                &format!(
                    "{target}{{background:center/contain no-repeat url(\"{url}\")!important;stroke:transparent!important}}"
                ),
            );
        }
        effects(&mut css, &Value::Object(merge(&m, variant, "effects")))?;
        let mut look = api::select(variant, &["id", "name", "scheme", "colors"]);
        look["css"] = Value::Object(css);
        looks.push(look);
    }
    let mut design = json!({"hash":hash});
    for k in [
        "version",
        "description",
        "author",
        "license",
        "homepage",
        "source",
        "copyright",
    ] {
        if let Some(v) = m.get(k) {
            design[k] = v.clone();
        }
    }
    design["notices"] = notices.clone();
    if let Some(path) = m["preview"].as_str() {
        design["preview"] = assets.image(path, false)?.into();
    }
    design["faces"] = faces.into();
    design["looks"] = Value::Array(looks);
    ensure!(
        wire::compact(&design).len() <= 768 * 1024,
        "Compiled theme exceeds 768 KiB."
    );
    Ok(design)
}
pub fn preview(theme: &Value, variant: Option<&str>) -> Result<String> {
    static SLOT: LazyLock<Regex> = LazyLock::new(|| Regex::new("@@([a-z0-9-]+)@@").unwrap());
    let room = &theme["room"];
    if room.is_null() {
        return Ok(GRAMMAR.blank.clone());
    }
    let design = &theme["design"];
    let looks = list(&design["looks"]);
    let look = looks
        .iter()
        .find(|l| l["id"].as_str() == variant)
        .or_else(|| looks.first())
        .context("Missing default theme variant")?;
    let mut valid = true;
    let html = SLOT.replace_all(&GRAMMAR.preview, |caps: &regex::Captures| {
        let k = &caps[1];
        let value = match k {
            "faces" => text(&design["faces"]),
            "scheme" => look["scheme"]
                .as_str()
                .unwrap_or_else(|| text(&room["scheme"])),
            _ => match k.strip_prefix("color-") {
                Some(key) => look["colors"][key]
                    .as_str()
                    .unwrap_or_else(|| text(&room["colors"][key])),
                None => text(&look["css"][k]),
            },
        };
        valid &= !value.contains('<');
        value.to_owned()
    });
    ensure!(valid, "Invalid preview style.");
    Ok(html.into_owned())
}

/// Compare a stored design with the editor compiler without invoking SQL.
pub(crate) fn probe(registry: &Registry, args: &Value) -> Result<Value> {
    let source = &args[0];
    let design = compile(registry, source, text(&args[1]), &args[2])?;
    let theme = json!({"room":source["manifest"]["room"],"design":design});
    let html = preview(&theme, args[3].as_str())?;
    Ok(json!({"design":design,"preview":html,"revision":revision()}))
}
