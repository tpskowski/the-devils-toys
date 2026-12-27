//! An asset keeps its saved profile until its owner explicitly changes it.
//! A disabled profile hides the row even from a reorder or a portrait lookup.
use super::*;
use devils_rules::book;
pub(super) fn parts(g: &Game, ctx: &mut Page) -> Result<()> {
    let mut parts = None;
    let mut add = |s: &mut Value| -> Result<()> {
        if s["partsList"].is_string() {
            if parts.is_none() {
                let md =
                    library::markdown(g, &ctx.def, &ctx.state["contentModuleIds"], ctx.gm, true)?;
                parts = Some(parse_parts(&md));
            }
            s["parts"] = parts.clone().context("Missing parts")?;
        }
        Ok(())
    };
    let mut starship = None;
    for asset in ctx.page["groupAssets"]
        .as_array_mut()
        .context("Missing assets")?
    {
        add(&mut asset["sheet"])?;
        if let Some(profiles) = asset.get_mut("profiles").and_then(Value::as_array_mut) {
            for profile in profiles {
                add(&mut profile["sheet"])?;
            }
        }
        if asset["kind"] == "starship" {
            starship = Some(asset["sheet"].clone())
        }
    }
    let fields = ctx.page.as_object_mut().context("Missing page")?;
    if let Some(s) = starship {
        fields.insert("starshipSheet".into(), s);
    } else {
        fields.remove("starshipSheet");
    }
    Ok(())
}
fn parse_parts(md: &str) -> Value {
    static BULKY: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"(?i-u:\bbulky\b)").unwrap());
    let lines = md.lines().collect::<Vec<_>>();
    Value::Array(book::prices(book::section(&lines,"STARSHIP PARTS")).into_iter().filter_map(|row|{
        let (name,spec,detail)=book::split_cell(row.cell);
        if name.is_empty(){return None}
        let label=if spec.is_empty(){name.clone()}else{format!("{name} ({spec})")};
        Some(json!({"category":row.category,"name":name,"spec":spec,"detail":detail,"cost":row.cost,"bulky":BULKY.is_match(&spec),"label":label}))
    }).collect())
}
pub(super) fn profile<'a>(asset: &'a Value, sheet: &Value) -> Result<&'a Value> {
    let invalid = || bad("Choose an enabled rules profile for this asset.");
    let profiles = list(&asset["profiles"]);
    if profiles.is_empty() {
        if sheet.get("$profile").is_some() {
            return Err(invalid());
        }
        return Ok(&asset["sheet"]);
    }
    let id = sheet
        .get("$profile")
        .filter(|v| !v.is_null())
        .unwrap_or(&asset["defaultProfile"]);
    Ok(&profiles
        .iter()
        .find(|v| v["id"] == *id)
        .ok_or_else(invalid)?["sheet"])
}
pub(super) fn initial(asset: &Value, mut values: Value) -> Result<Value> {
    if !list(&asset["profiles"]).is_empty()
        && values.get("$profile").is_none()
        && asset["defaultProfile"].is_string()
    {
        values["$profile"] = asset["defaultProfile"].clone()
    }
    let profile = profile(asset, &values)?;
    for field in list(&profile["sections"])
        .iter()
        .flat_map(|s| list(&s["fields"]))
    {
        let key = text(&field["key"]);
        if values.get(key).is_none()
            && let Some(v) = field.get("defaultValue")
        {
            values[key] = v.clone()
        }
    }
    if values.to_string().encode_utf16().count() > 100_000 {
        // The original endpoint returns the serialized issue for a sheet whose
        // declared defaults put it over the limit after input validation.
        return Err(bad(serde_json::to_string_pretty(
            &json!([{"code":"custom","message":"That sheet is too large.","path":[]}]),
        )?));
    }
    Ok(values)
}
