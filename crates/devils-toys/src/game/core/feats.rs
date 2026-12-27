use super::*;
use rules::hero::has;
const STATE: &str = "$director.core.hero-feats";
fn ledger(g: &Game, state: &Value) -> Result<Value> {
    stored(
        g,
        "featState",
        &state[STATE],
        json!({"sessionKeys":[],"contacts":[]}),
    )
}
fn cash(h: &Hero) -> Option<i64> {
    if !has(&h.sheet, "cash-flow") {
        return None;
    }
    h.count("cash", 5)
}
fn view(g: &Game, world: &World, gm: bool) -> Result<Output> {
    let (state, revision, _) = group::stored(g.db, g.room())?;
    let data = ledger(g, &state)?;
    let roster = ready(g, world)?;
    let hero = roster
        .iter()
        .find(|h| h.row["owner_account_id"] == g.user.id);
    let mut v = json!({"revision":revision});
    if let Some(s) = data.get("session") {
        v["session"] = s.clone()
    }
    if gm {
        v["cashFlow"] = Value::Array(
            roster
                .iter()
                .filter_map(|h| cash(h).map(|c| json!({"id":h.id(),"name":h.row["name"],"cash":c})))
                .collect(),
        )
    }
    if let Some(h) = hero
        && let Some(n) = h.count("adrenaline", 6)
    {
        v["yourHero"] = json!({"adrenaline":n,"alwaysPrepared":has(&h.sheet,"always-prepared"),"phoneCall":has(&h.sheet,"ill-make-a-phone-call")})
    }
    v["contacts"] = Value::Array(
        list(&data["contacts"])
            .iter()
            .filter(|e| gm || hero.is_some_and(|h| e["heroId"] == h.id()))
            .map(|e| api::select(e, &["id", "hero", "request"]))
            .collect(),
    );
    Ok(Output::ok(v))
}
fn start(
    g: &Game,
    world: &World,
    gm: bool,
    state: &mut Value,
    b: &Value,
    rows: &mut Vec<Value>,
) -> Result<String> {
    if !gm {
        return Err(reject(403, "The Director starts the session."));
    }
    let name = text(&b["name"]);
    let key = json!(
        name.to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    );
    let sessions = state["sessionKeys"]
        .as_array_mut()
        .context("Invalid session keys")?;
    if sessions.contains(&key) {
        return Err(conflict("This session has already started."));
    }
    let eligible = ready(g, world)?
        .into_iter()
        .filter_map(|h| cash(&h).map(|c| (h, c)))
        .collect::<Vec<_>>();
    let excluded = list(&b["excluded"]);
    if excluded
        .iter()
        .any(|v| !eligible.iter().any(|(h, _)| *v == h.id()))
    {
        return Err(conflict(
            "Review the current Cash Flow Heroes before starting.",
        ));
    }
    let mut grants = vec![];
    let mut notes = vec![];
    for (mut h, before) in eligible {
        if before == 5 || excluded.contains(&h.row["id"]) {
            continue;
        }
        h.sheet["cash"] = json!(before + 1);
        h.save(g)?;
        notes.push(format!("{} gained 1 Cash", text(&h.row["name"])));
        grants.push(json!({"hero":h.row["name"],"cash":1}));
        rows.push(h.row);
    }
    sessions.push(key);
    state["session"] = json!({"name":name,"grants":grants});
    let mut note = format!("{name} began.");
    if !notes.is_empty() {
        note.push_str(&format!(" Cash Flow: {}.", notes.join(", ")))
    }
    Ok(note)
}
fn prepare(g: &Game, world: &World, h: &mut Hero, label: &str) -> Result<()> {
    let items = items::overlay(g, &world.def, &world.state)?;
    let key = label.to_lowercase();
    let item = list(&items["inventory"]).iter().find(|i| {
        ["name", "label"]
            .into_iter()
            .any(|k| text(&i[k]).to_lowercase() == key)
    });
    let mut gear = json!({"label":label});
    if let Some(item) = item {
        gear["label"] = item["label"].clone();
        if item["weapon"] == true {
            gear["weapon"] = api::select(item, &["weapon", "damage", "range", "traits"])
        }
    }
    rules::equipment::stow(
        &h.rules["sheetDefinition"],
        &mut h.sheet,
        "inventory",
        &[gear],
    )
    .map_err(|e| conflict(e.to_string()))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let (world, gm) = page(g, "Core Feats are unavailable here.")?;
    if g.method() == "GET" {
        return view(g, &world, gm);
    }
    let b = input(g, "feats", "Choose a valid session or Feat action.")?;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let (mut group, rev, _) = group::stored(g.db, g.room())?;
    if b["revision"] != rev {
        return Err(conflict(
            "Party data changed. Review the Feat controls and try again.",
        ));
    }
    let mut state = ledger(g, &group)?;
    let mut affected = vec![];
    let note = if b["type"] == "start-session" {
        start(g, &world, gm, &mut state, &b, &mut affected)?
    } else {
        let gear = b["type"] == "prepare";
        let feat = if gear {
            "always-prepared"
        } else {
            "ill-make-a-phone-call"
        };
        let mut h = actor(g, &world)?
            .filter(|h| has(&h.sheet, feat))
            .ok_or_else(|| reject(403, "The active Hero needs this Feat."))?;
        let current = h
            .count("adrenaline", 6)
            .filter(|n| b["expectedAdrenaline"] == *n)
            .ok_or_else(|| conflict("Review the Hero’s Adrenaline before using this Feat."))?;
        let name = text(&h.row["name"]).to_owned();
        let note = if gear {
            let label = text(&b["detail"]);
            let action = if b["kind"] == "gear" {
                prepare(g, &world, &mut h, label)?;
                "retrieved"
            } else {
                "revealed information about"
            };
            format!(
                "{name} used Always Prepared (Quick Action), spent 1 Adrenaline, and {action} {label}."
            )
        } else {
            let contacts = state["contacts"]
                .as_array_mut()
                .context("Missing contacts")?;
            if contacts.len() >= 120 {
                return Err(conflict("Resolve pending contacts at the next Time-Out."));
            }
            contacts.push(json!({"id":uuid::Uuid::new_v4().to_string(),"heroId":h.id(),"hero":name,"request":b["request"]}));
            format!(
                "{name} used I’ll Make a Phone Call (Full Turn) and spent 1 Adrenaline. The contact is due at the next Time-Out."
            )
        };
        h.sheet["adrenaline"] = json!(current - 1);
        h.save(g)?;
        affected.push(h.row);
        note
    };
    group[STATE] = state;
    group::store(g.db, g.room(), &group)?;
    let m = chat::insert(g, "system", &note, None)?;
    tx.commit()?;
    for row in affected {
        characters::changed(g, &row)?
    }
    broadcast(g, &m);
    send(g, "group-updated");
    view(g, &world, gm)
}
