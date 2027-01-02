//! Compose the creation wizard from a room's enabled books. Never patch a
//! registered definition in place, as two rooms can use different books.
use super::*;
use crate::composition::sheets;
use std::{borrow::Cow, collections::HashMap};

fn training(steps: &mut [Value], book: &Value, modules: &HashMap<&str, &Value>) -> Result<()> {
    let id = text(&book["id"]);
    let extra = &book["characterSheet"]["specialties"];
    let group = text(&extra["group"]);
    let like = text(&extra["like"]);
    let step = steps
        .iter_mut()
        .find(|s| s["id"] == extra["step"])
        .filter(|s| s["kind"] == "derive" && s["selection"].is_object())
        .with_context(|| format!("Invalid training step in {id}."))?;
    let template = list(&step["derive"])
        .iter()
        .find(|v| v["key"] == like)
        .filter(|_| {
            step["selection"]["groups"][group]["specialties"]
                .get(like)
                .is_some()
        })
        .cloned()
        .with_context(|| format!("Unknown specialty template in {id}."))?;

    let mut providers = HashSet::new();
    let mut pending = vec![book];
    while let Some(next) = pending.pop() {
        if providers.insert(text(&next["id"])) {
            pending.extend(strings(&next["requires"]).filter_map(|key| modules.get(key).copied()));
        }
    }
    let derives = list(&step["derive"])
        .iter()
        .map(|item| text(&item["key"]))
        .collect::<HashSet<_>>();
    let ratings = &extra["ratings"];
    for key in keys(ratings) {
        ensure!(
            !derives.contains(key)
                && providers
                    .iter()
                    .filter_map(|p| modules.get(p))
                    .flat_map(|m| sheets::fields(&m["characterSheet"]))
                    .any(|f| f["key"] == key && f["kind"] == "number")
                && strings(&ratings[key]).all(|k| derives.contains(k)),
            "Invalid supplemental specialty {key} in {id}."
        );
    }
    for key in keys(ratings) {
        let mut item = template.clone();
        item["key"] = json!(key);
        step["derive"]
            .as_array_mut()
            .context("Missing derivations")?
            .push(item);
        step["selection"]["groups"][group]["specialties"][key] = ratings[key].clone();
    }
    for grant in steps
        .iter_mut()
        .filter(|s| s["kind"] == "grant" && s["entryChoices"].is_object())
    {
        let choices = &mut grant["entryChoices"];
        if choices["ratingStep"] == extra["step"] && choices["byRating"].get(like).is_some() {
            for key in keys(ratings) {
                choices["byRating"][key] = json!([]);
            }
        }
    }
    Ok(())
}

fn starting(steps: &mut [Value], field: &str, option: &Value) -> Result<()> {
    let id = text(&option["id"]);
    let choice = &option["startingChoice"];
    let grant = steps
        .iter_mut()
        .find(|s| s["id"] == choice["step"])
        .filter(|s| {
            s["kind"] == "grant"
                && s["entryChoices"].is_object()
                && s["entryInto"]["field"] == field
        })
        .with_context(|| format!("Invalid starting grant for {id}."))?;
    let rule = &mut grant["entryChoices"];
    let rating = choice["rating"].as_str().filter(|s| !s.is_empty());
    ensure!(
        rating.is_none_or(|key| rule["byRating"].get(key).is_some())
            && header(text(&option["text"])) == rule["entryText"]
            && !list(&rule["catalogue"])
                .iter()
                .any(|v| v["title"] == option["title"]),
        "Invalid starting choice {id}."
    );
    let titles = match rating {
        Some(key) => &mut rule["byRating"][key],
        None => &mut rule["common"],
    };
    let mut seen = HashSet::new();
    *titles = Value::Array(
        list(titles)
            .iter()
            .chain([&option["title"]])
            .filter(|v| seen.insert(text(v)))
            .cloned()
            .collect(),
    );
    let mut catalogue = list(&rule["catalogue"]).to_vec();
    catalogue.push(json!({"title":option["title"],"text":option["text"],"catalogueId":id}));
    rule["catalogue"] = Value::Array(catalogue);
    Ok(())
}
pub fn resolve<'a>(base: &'a Value, modules: &Value, catalogues: &Value) -> Result<Cow<'a, Value>> {
    let mut out = Cow::Borrowed(base);
    if !base.is_object() {
        return Ok(out);
    }
    let mut extensions = list(modules)
        .iter()
        .filter(|book| book["characterSheet"]["specialties"].is_object())
        .peekable();
    if extensions.peek().is_some() {
        let by_id = list(modules).iter().map(|m| (text(&m["id"]), m)).collect();
        for book in extensions {
            training(
                out.to_mut()["steps"]
                    .as_array_mut()
                    .context("Missing creation steps")?,
                book,
                &by_id,
            )?;
        }
    }
    for key in keys(catalogues) {
        for option in list(&catalogues[key])
            .iter()
            .filter(|item| item["startingChoice"].is_object())
        {
            starting(
                out.to_mut()["steps"]
                    .as_array_mut()
                    .context("Missing creation steps")?,
                key,
                option,
            )?;
        }
    }
    Ok(out)
}
pub fn labels(modules: &Value) -> Option<Value> {
    let requested = list(modules)
        .iter()
        .flat_map(|m| keys(&m["characterSheet"]["specialties"]["ratings"]))
        .collect::<HashSet<_>>();
    if requested.is_empty() {
        return None;
    }
    let mut out = json!({});
    for f in list(modules)
        .iter()
        .flat_map(|m| sheets::fields(&m["characterSheet"]))
    {
        let key = text(&f["key"]);
        if requested.contains(key) {
            out[key] = f["label"].clone();
        }
    }
    Some(out)
}
