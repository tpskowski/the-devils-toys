//! Validate a complete declaration before emitting any of it. Only the
//! installer can supply URLs, and those always name a checked asset hash.
use super::*;

fn pixel(v: &str) -> Option<f64> {
    if !pattern!(r"^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)px$").is_match(v) {
        return None;
    }
    v.strip_suffix("px")?.parse().ok()
}
fn font_valid(prop: &str, value: &str, name: &str) -> bool {
    match prop {
        "font-size" => {
            let max = if matches!(
                name,
                "display" | "heading" | "window-title" | "dice-result" | "countdown"
            ) {
                40.
            } else {
                20.
            };
            pattern!(r"^[0-9]+px$").is_match(value)
                && pixel(value).is_some_and(|n| (12.0..=max).contains(&n))
        }
        "letter-spacing" => pixel(value).is_some_and(|n| (0.0..=2.).contains(&n)),
        "line-height" => {
            pattern!(r"^1(?:\.[0-9]+)?$").is_match(value)
                && value.parse::<f64>().is_ok_and(|n| (1.1..=1.8).contains(&n))
        }
        _ => pattern!(
            r"^(normal|italic|bold|uppercase|lowercase|capitalize|none|tabular-nums|[1-9]00)$"
        )
        .is_match(value),
    }
}
fn shadow_valid(v: &str) -> bool {
    if v.split(',').count() > 12
        || (v.contains("var(") && !pattern!(r"^(?:[^()]|var\(--[a-zA-Z0-9_-]+\))*$").is_match(v))
    {
        return false;
    }
    v.split(|c| space(c) || c == ',').all(|item| {
        item.is_empty()
            || pattern!(
                r"^(inset|0|currentColor|transparent|#[0-9a-fA-F]{3,8}|var\(--[a-zA-Z0-9_-]+\))$"
            )
            .is_match(item)
            || pixel(item).is_some_and(|n| n.abs() <= 16.)
    })
}
fn border_valid(prop: &str, v: &str) -> bool {
    if prop == "border-image" && v.contains('/') {
        return false;
    }
    if prop == "border-image-width" {
        return pattern!(r"^(?:[1-9]|1[0-6])px$").is_match(v);
    }
    !prop.starts_with("border") || prop.starts_with("border-image") || prop=="border-radius" ||
        pattern!(r"[\s\u{feff}&&[^\u{85}]]+").split(v).all(|t|pattern!(r"^(none|solid|dotted|dashed|double|transparent|currentColor|0|[0-6]px|#[0-9a-fA-F]{3,8}|var\(--[a-zA-Z0-9_-]+\))$").is_match(t))
}
fn paint(
    prop: &str,
    raw: &str,
    assets: &Assets,
    constants: &HashSet<String>,
    reject: impl Fn() -> anyhow::Error,
) -> Result<(&'static str, String)> {
    let group = match prop {
        "text-shadow" | "box-shadow" => "effects",
        "background-blend-mode" => "graphics",
        _ if GRAMMAR.paints.contains(prop) => "base",
        _ => return Err(reject()),
    };
    ensure!(
        border_valid(prop, raw) && !raw.contains("DTASSET"),
        reject()
    );
    // Temporarily replace complete local URLs. No user-supplied quotes or
    // raw parentheses from a URL may survive the checks on the full value.
    let mut urls = vec![];
    let mut v = String::with_capacity(raw.len());
    let mut pos = 0;
    for m in pattern!(r#"url\("?([a-zA-Z0-9._/-]+)"?\)"#).captures_iter(raw) {
        ensure!(
            matches!(
                prop,
                "background" | "background-image" | "border-image" | "border-image-source"
            ),
            reject()
        );
        let found = m.get(0).unwrap();
        v.push_str(&raw[pos..found.start()]);
        v.push_str(&format!("DTASSET{}Z", urls.len()));
        urls.push(assets.image(&m[1], false)?);
        pos = found.end();
    }
    v.push_str(&raw[pos..]);
    ensure!(
        !v.is_empty()
            && v.chars()
                .all(|c| c.is_ascii_alphanumeric() || space(c) || "_.,%#()+/-".contains(c))
            && !v.contains("/*")
            && !v.contains("*/")
            && v.matches('(').count() <= 40
            && v.split(',').count() <= 64,
        reject()
    );
    for token in pattern!(r"([a-zA-Z0-9_-]*)\(").captures_iter(&v) {
        ensure!(GRAMMAR.functions.contains(&token[1]), reject());
    }
    for token in pattern!(r"--([a-zA-Z0-9_-]+)").captures_iter(&v) {
        ensure!(
            GRAMMAR.variables.contains(&token[1]) || constants.contains(&token[1]),
            reject()
        );
    }
    if group == "effects" {
        ensure!(shadow_valid(&v), reject());
    }
    if prop == "background" {
        ensure!(!pattern!(r"(?-u:\btext\b)").is_match(&v), reject());
    }
    if prop == "background-size" {
        ensure!(
            !pattern!(r"(?:^|[\s\u{feff}&&[^\u{85}]])0?\.[0-9]").is_match(&v),
            reject()
        );
    }
    for (index, url) in urls.iter().enumerate() {
        v = v.replace(&format!("DTASSET{index}Z"), &format!("url(\"{url}\")"));
    }
    Ok((group, v))
}
pub(super) fn compile(
    d: &Value,
    name: &str,
    assets: &Assets,
    constants: &mut HashSet<String>,
) -> Result<(&'static str, String)> {
    let prop = text(&d["prop"]);
    let v = text(&d["value"]);
    let reject = || {
        anyhow::anyhow!(
            "Unsupported {prop} at CSS line {}: {}",
            d["line"],
            api::clip(v, 100)
        )
    };
    ensure!(
        v.encode_utf16().count() <= 1500
            && prop.encode_utf16().count() <= 64
            && !pattern!(r"[\x00-\x08\\;{}<>!@]").is_match(v),
        reject()
    );
    if pattern!(r"^--theme-[a-z][a-z0-9-]{0,40}$").is_match(prop) {
        ensure!(
            name == "application" && pattern!(r"^#[0-9a-fA-F]{3,8}$").is_match(v),
            reject()
        );
        constants.insert(prop[2..].into());
    } else if matches!(prop, "stroke" | "fill" | "stroke-width") {
        ensure!(matches!(name, "icon" | "meter-art"), reject());
        if prop == "stroke-width" {
            ensure!(pattern!(r"^[1-3]px$").is_match(v), reject());
        } else {
            ensure!(
                pattern!(r"^(currentColor|#[a-fA-F0-9]{6})$").is_match(v)
                    || GRAMMAR.colors.iter().any(|s| v == format!("var(--{s})")),
                reject()
            );
        }
    } else if prop == "cursor" {
        let m=pattern!(r#"^url\("?([a-zA-Z0-9._/-]+)"?\)[\s\u{feff}&&[^\u{85}]]+([0-9]{1,2})[\s\u{feff}&&[^\u{85}]]+([0-9]{1,2}),[\s\u{feff}&&[^\u{85}]]*(pointer|default|auto)$"#).captures(v).ok_or_else(reject)?;
        let url = assets.image(&m[1], true)?;
        return Ok((
            "cursors",
            format!("url(\"{url}\") {} {}, {}", &m[2], &m[3], &m[4]),
        ));
    } else if GRAMMAR.fonts.contains(prop) {
        if prop == "font-family" {
            return Ok(("fonts", assets.families.get(v).cloned().ok_or_else(reject)?));
        }
        ensure!(font_valid(prop, v, name), reject());
        return Ok(("fonts", v.into()));
    } else if prop == "transition" {
        ensure!(pattern!(r"^(color|background-color|border-color|box-shadow) (?:1[0-9][0-9]|2[0-9][0-9]|300)ms ease$").is_match(v),reject());
        return Ok(("motion", v.into()));
    } else {
        return paint(prop, v, assets, constants, reject);
    }
    Ok(("base", v.into()))
}
