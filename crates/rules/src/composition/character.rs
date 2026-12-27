use super::*;

pub fn entries(system: &Value, world: &Value) -> Value {
    let enabled = array(&world["moduleIds"]);
    let mut choices = json!({});
    for catalogue in array(&system["entryCatalogues"]) {
        choices[text(&catalogue["fieldKey"])] = json!(
            array(&catalogue["options"])
                .iter()
                .filter(
                    |o| array(&o["requires"]).iter().all(|k| enabled.contains(k))
                        && o.get("providers")
                            .is_none_or(|list| array(list).iter().any(|k| enabled.contains(k)))
                )
                .collect::<Vec<_>>()
        );
    }
    choices
}
pub fn new_context(system: &Value, world: &Value, profile: Option<&str>) -> Result<Value> {
    if system["composition"].is_null() {
        return Ok(Value::Null);
    }
    let base = id(&world["base"]);
    let name = profile.unwrap_or(base);
    let p = array(&system["composition"]["bases"])
        .iter()
        .find(|v| id(v) == name)
        .context("Unknown character rules profile.")?;
    let mechanics = if name != base {
        &p["mechanics"]
    } else {
        &world["mechanics"]
    };
    Ok(
        json!({"profile":name,"modules":[],"resolutions":overlay(mechanics,&world["characterResolutions"])}),
    )
}
pub fn inferred(system: &Value, sheet: &Value) -> Value {
    let d = &system["composition"];
    if d.is_null() {
        return Value::Null;
    }
    let bases = array(&d["bases"]);
    let keys = bases
        .iter()
        .map(|profile| {
            sheets::fields(
                profile
                    .get("characterSheet")
                    .unwrap_or(&system["characterSheet"]),
            )
            .map(|f| text(&f["key"]))
            .collect::<HashSet<_>>()
        })
        .collect::<Vec<_>>();
    let mut best = 0;
    let mut matched = None;
    for (i, p) in bases.iter().enumerate() {
        let populated = |k: &&str| !sheet[*k].is_null() && sheet[*k] != "";
        let score = if let Some(signature) = p.get("characterSignature") {
            strings(signature).filter(populated).count()
        } else {
            keys[i]
                .iter()
                .copied()
                .filter(|k| {
                    keys.iter()
                        .enumerate()
                        .all(|(j, set)| j == i || !set.contains(k))
                })
                .filter(populated)
                .count()
        };
        if score > best {
            best = score;
            matched = Some(p)
        } else if score == best {
            matched = None
        }
    }
    let Some(profile) = matched.or_else(|| bases.iter().find(|p| p["id"] == d["defaultBase"]))
    else {
        return Value::Null;
    };
    json!({"profile":profile["id"],"modules":[],"resolutions":record(&profile["mechanics"])})
}

#[derive(Default)]
pub(super) struct Options<'a> {
    catalogue: Vec<(&'a str, &'a Value)>,
    sources: Vec<(&'a str, &'a str)>,
    pub hidden: HashSet<&'a str>,
    pub combined: HashMap<&'a str, &'a Value>,
    pub extra: Vec<&'a Value>,
}
impl<'a> Options<'a> {
    fn read(d: &'a Value, sheet: &Value) -> Self {
        let mut out = Options::default();
        for m in array(&d["modules"]) {
            for o in array(&m["characterOptions"]) {
                out.catalogue.push((id(m), o));
                let k = text(&o["fieldKey"]);
                if out.source(k).is_none() {
                    out.sources.push((k, k))
                }
            }
        }
        for &(key, _) in &out.sources {
            // A combined field can hide another ambiguous legacy option.
            if let Ok(Some((_, o))) = out.selected(key, &sheet[key]) {
                if let Some(c) = o.get("combinesWith") {
                    out.combined.insert(key, c);
                    out.hidden.insert(text(&c["fieldKey"]));
                    out.hidden.extend(strings(&c["additionalFields"]));
                }
                if let Some(c) = o.get("additionalChoice") {
                    out.extra.push(c)
                }
            }
        }
        for c in &out.extra {
            let (k, src) = (text(&c["key"]), text(&c["fieldKey"]));
            if let Some(entry) = out.sources.iter_mut().find(|s| s.0 == k) {
                entry.1 = src
            } else {
                out.sources.push((k, src))
            }
        }
        out
    }
    pub fn source(&self, key: &str) -> Option<&str> {
        self.sources.iter().find(|v| v.0 == key).map(|v| v.1)
    }
    fn selected(&self, key: &str, v: &Value) -> Result<Option<(&'a str, &'a Value)>> {
        let Some(name) = v.as_str().filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let mut alias = None;
        let mut multiple = false;
        for &(m, c) in self.catalogue.iter().filter(|(_, c)| c["fieldKey"] == key) {
            if c["id"] == name {
                return Ok(Some((m, c)));
            }
            if array(&c["aliases"]).contains(v) {
                multiple |= alias.is_some();
                alias = Some((m, c))
            }
        }
        ensure!(!multiple, "{key} has an ambiguous legacy option: {name}.");
        Ok(alias)
    }
    pub fn choices(&self, source: &str, saved: &Value, world: &Value) -> Result<Value> {
        let options = array(&world["characterOptions"])
            .iter()
            .filter(|o| o["fieldKey"] == source)
            .collect::<Vec<_>>();
        let mut counts = HashMap::new();
        for o in &options {
            *counts.entry(text(&o["label"])).or_insert(0usize) += 1
        }
        let choice = |o: &Value, v: &Value| {
            let name = text(&o["label"]);
            let label = if !text(&o["sourceLabel"]).is_empty()
                && counts.get(name).copied().unwrap_or_default() > 1
            {
                format!("{name} ({})", text(&o["sourceLabel"]))
            } else {
                name.to_owned()
            };
            let mut c = json!({"value":v,"label":label});
            if !text(&o["rulesQuery"]).is_empty() {
                c["rulesQuery"] = o["rulesQuery"].clone()
            }
            c
        };
        let mut choices = options
            .iter()
            .map(|o| choice(o, &o["id"]))
            .collect::<Vec<_>>();
        if saved.is_string()
            && !choices.iter().any(|v| v["value"] == *saved)
            && let Some((_, prior)) = self.selected(source, saved)?
            && options.iter().any(|o| o["id"] == prior["id"])
        {
            choices.push(choice(prior, saved));
        }
        Ok(Value::Array(choices))
    }
}

fn selected_entries<'a>(system: &'a Value, sheet: &Value) -> Result<Vec<&'a Value>> {
    let mut entries = vec![];
    for catalogue in array(&system["entryCatalogues"]) {
        let key = text(&catalogue["fieldKey"]);
        for field in array(&sheet[key]) {
            let Some(saved) = field.get("catalogueId") else {
                continue;
            };
            let option = array(&catalogue["options"])
                .iter()
                .find(|o| o["id"] == *saved)
                .with_context(|| format!("Unknown catalogue entry in {key}."))?;
            entries.push(option);
        }
    }
    Ok(entries)
}
/// Resolve the travelling character against its own profile and a room's
/// current books. Even a missing dependency contributes to rendering so
/// a GM can inspect the sheet and see what needs to be enabled.
pub fn resolve_sheet(system: &Value, world: &Value, sheet: &Value, input: &Value) -> Result<Value> {
    let mut entries = selected_entries(system, sheet)?;
    let d = &system["composition"];
    if d.is_null() {
        return Ok(
            json!({"sheetDefinition":system["characterSheet"],"requiredModules":[],"missingModules":[],"mechanics":{}}),
        );
    }
    let fallback;
    let context = if input.is_null() {
        fallback = inferred(system, sheet);
        &fallback
    } else {
        input
    };
    let profile = array(&d["bases"])
        .iter()
        .find(|b| b["id"] == context["profile"])
        .with_context(|| {
            format!(
                "Unknown character rules profile: {}.",
                text(&context["profile"])
            )
        })?;
    let by_id = index(d);
    let roots = profile
        .get("characterRequires")
        .unwrap_or(&profile["modules"]);
    let mut needs = required(
        &by_id,
        strings(roots).chain(strings(&context["modules"])),
        "character dependency",
    )?;
    for module in array(&d["modules"]) {
        let extra = &module["characterSheet"];
        if extra["protect"] == true
            && sheets::fields(extra).any(|f| {
                let v = &sheet[text(&f["key"])];
                match v {
                    Value::Array(list) => !list.is_empty(),
                    _ => !v.is_null() && v != false && v != "" && v.as_f64() != Some(0.),
                }
            })
        {
            needs.extend(required(&by_id, [id(module)], "character dependency")?);
        }
    }
    let options = Options::read(d, sheet);
    for &(key, source) in &options.sources {
        if options.hidden.contains(key) {
            continue;
        }
        let Some(saved) = sheet.get(key).filter(|v| *v != "") else {
            continue;
        };
        let (module, choice) = options
            .selected(source, saved)?
            .with_context(|| format!("{key} is not a declared character option."))?;
        needs.extend(required(
            &by_id,
            std::iter::once(module).chain(strings(&choice["requires"])),
            "character dependency",
        )?)
    }
    let mechanics = overlay(&profile["mechanics"], &context["resolutions"]);
    for e in &entries {
        needs.extend(required(
            &by_id,
            strings(&e["requires"]),
            "character dependency",
        )?);
        if let [only] = array(&e["providers"]) {
            needs.extend(required(&by_id, [text(only)], "character dependency")?)
        }
    }
    let mut changes = vec![];
    for (mechanic, variant) in pairs(&mechanics) {
        if let Some(change) = array(&d["mechanicVariants"])
            .iter()
            .find(|v| v["mechanic"] == *mechanic && v["variant"] == *variant)
        {
            needs.extend(required(
                &by_id,
                strings(&change["requires"]),
                "character dependency",
            )?);
            changes.push(change);
        } else if !array(&world["modules"])
            .iter()
            .flat_map(|m| array(&m["mechanics"]))
            .any(|v| v["id"] == *mechanic && v["variant"] == *variant)
        {
            bail!(
                "Unavailable character mechanic: {mechanic}/{}.",
                text(variant)
            )
        }
    }
    let enabled = strings(&world["moduleIds"]).collect::<HashSet<_>>();
    entries.sort_by(|a, b| id(a).encode_utf16().cmp(id(b).encode_utf16()));
    for e in entries {
        let providers = array(&e["providers"]);
        if providers.len() > 1 && !providers.iter().any(|v| needs.contains(text(v))) {
            let provider = providers
                .iter()
                .map(text)
                .find(|v| enabled.contains(v))
                .unwrap_or_else(|| text(&providers[0]));
            needs.extend(required(&by_id, [provider], "character dependency")?)
        }
    }
    let mut modules = array(&world["modules"])
        .iter()
        .filter(|m| m["characterSheet"]["scope"] != "character" || needs.contains(id(m)))
        .collect::<Vec<_>>();
    let required_ids = ordered(needs.iter().copied());
    for key in &required_ids {
        if !modules.iter().any(|m| id(m) == *key) {
            modules.push(by_id[key])
        }
    }
    let mut def = sheets::compose(
        profile
            .get("characterSheet")
            .unwrap_or(&system["characterSheet"]),
        &modules,
    )?;
    changes.sort_by(|a, b| compare(text(&a["mechanic"]), text(&b["mechanic"])));
    for change in changes {
        if let Some(patch) = change.get("characterSheet") {
            sheets::patch(&mut def, patch)?
        }
    }
    sheets::adjust(&mut def, &modules, sheet, &options, world)?;
    let protected = array(&world["modules"])
        .iter()
        .map(|m| &m["characterSheet"])
        .filter(|s| s["protect"] == true)
        .flat_map(sheets::fields)
        .map(|f| json!({"key": f["key"],"label":f["label"]}))
        .collect::<Vec<_>>();
    if !protected.is_empty() {
        def["protectedFields"] = Value::Array(protected);
    }
    let sorted = ordered(pairs(&mechanics).map(|(k, _)| k.as_str()))
        .into_iter()
        .map(|key| (key.to_owned(), mechanics[key].clone()))
        .collect::<Map<_, _>>();
    let missing = required_ids
        .iter()
        .copied()
        .filter(|key| !enabled.contains(key))
        .collect::<Vec<_>>();
    Ok(
        json!({"context":{"profile":profile["id"],"modules":ordered(strings(&context["modules"])),"resolutions":sorted},
        "sheetDefinition":def,"requiredModules":required_ids,"missingModules":missing,"mechanics":mechanics}),
    )
}
