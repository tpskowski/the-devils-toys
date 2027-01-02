use super::*;
fn visible(v: &Value) -> Value {
    api::select(v, &["id", "name", "price", "kind"])
}
fn shopping_view(
    g: &Game,
    world: &World,
    shop: &Value,
    participants: &[&Hero],
    buyer: Option<&Hero>,
    director: bool,
) -> Result<Value> {
    let catalogue = shopping::catalogue(g, world)?;
    let resale = shop["acceptsResale"] == true;
    let mut out = json!({"offers":[]});
    if shop.is_object() {
        out["offers"] = Value::Array(
            shopping::offers(&catalogue, shop)
                .iter()
                .map(visible)
                .collect(),
        )
    }
    if let Some(h) = buyer {
        if let Some(c) = h.count("cash", 5) {
            out["cash"] = json!(c)
        }
        out["canBuyPersonalRide"] = json!(shopping::can_buy(h));
        if resale {
            out["resale"] = Value::Array(shopping::resale(h, &catalogue, shop));
            out["rideResale"] = Value::Array(
                shopping::authorized(g, shop)?
                    .iter()
                    .map(|a| api::select(a, &["id", "name", "revision", "valueThirds"]))
                    .collect(),
            );
            if let Some(ride) = shopping::personal(h, shop) {
                out["personalRide"] = ride
            }
        }
    }
    if director {
        out["catalogue"] = Value::Array(catalogue.iter().map(visible).collect());
        if resale {
            out["sharedRides"] = Value::Array(
                shopping::shared(g)?
                    .iter()
                    .map(|a| api::select(a, &["id", "name", "originalPrice"]))
                    .collect(),
            );
            out["personalRidesToPrice"] = Value::Array(
                participants
                    .iter()
                    .filter_map(|h| {
                        let ride = shopping::personal(h, shop)?;
                        if !ride["originalPrice"].is_null() {
                            return None;
                        }
                        let mut v = api::select(&ride, &["heroId", "name", "quote"]);
                        v["heroName"] = h.row["name"].clone();
                        if let Some(value) = ride["valueThirds"].as_i64() {
                            v["price"] = json!(value / 3)
                        }
                        Some(v)
                    })
                    .collect(),
            );
        }
    }
    Ok(out)
}
pub(in crate::game::core) fn healing(
    state: &Value,
    participants: &[&Hero],
    healer: i64,
) -> Vec<Value> {
    let mut out = vec![];
    for h in participants {
        for f in rules::conditions(h.definition()) {
            let k = text(&f["key"]);
            if let Some((attribute, difficulty)) = rolled(k)
                && h.sheet[k] == true
                && (healer != h.id() || k == "hurt")
                && blocked(state, h.id(), k).is_none()
            {
                out.push(json!({"id":h.id(),"name":h.row["name"],"condition":k,"label":f["label"],"attribute":attribute,"difficulty":difficulty,"modifier":if healer==h.id(){-1}else{0}}))
            }
        }
    }
    out
}
pub(in crate::game::core) fn repairs(g: &Game, participants: &[&Hero]) -> Result<Vec<Value>> {
    let mut out = vec![];
    for r in rides::available(g)?.into_iter().filter(|r| r.lost > 0) {
        out.push(json!({"kind":"shared","id":r.id(),"name":r.name(),"armorLost":r.lost}))
    }
    for h in participants {
        if fields(h.definition()).any(|f| f["key"] == "ride.armor-lost")
            && let Some((lost, _)) = rides::armor(&h.sheet, "ride.")
            && lost > 0
        {
            let name = h.sheet["ride.name"]
                .as_str()
                .filter(|v| !v.trim().is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("{}’s Ride", text(&h.row["name"])));
            out.push(json!({"kind":"personal","id":h.id(),"name":name,"armorLost":lost}))
        }
    }
    Ok(out)
}
pub(super) fn read(g: &mut Game, world: &World, director: bool) -> Result<Output> {
    let mut state = saved(g)?;
    let mut scene = state["scene"].take();
    if scene.is_null() {
        return Ok(Output::ok(json!({"scene":null,"healing":[]})));
    }
    let roster = ready(g, world)?;
    current(&mut scene, &roster);
    let participants = roster
        .iter()
        .filter(|h| in_scene(&scene, h.id()))
        .collect::<Vec<_>>();
    let hero = participants
        .iter()
        .copied()
        .find(|h| h.row["owner_account_id"] == g.user.id);
    let buyer = hero.filter(|h| can_act(&scene, h.id()));
    let heat = heat_status(g)?;
    let mut out = json!({"heatEnabled":g.feature(g.room(), devils_contracts::SystemRuleFeature::MissionHeat)?,"heatLocked":heat["locked"],"hasSupportingTreatment":false,"hasRideRepair":false,"hasHeroHealingRoll":false});
    if let Some(v) = heat.get("heat") {
        out["heat"] = v.clone()
    }
    if let Some(h) = hero {
        out["yourHeroId"] = json!(h.id())
    }
    if let Some(h) = buyer {
        out["hasSupportingTreatment"] = json!(!supporting::targets(g)?.is_empty());
        out["hasRideRepair"] = json!(!repairs(g, &participants)?.is_empty());
        if let Some(repairs) = scene["repairs"].as_array() {
            out["hasObjectRepairRoll"] = json!(
                repairs
                    .iter()
                    .any(|v| v["difficulty"].is_string() && v["repairedBy"].is_null())
            )
        }
        out["hasHeroHealingRoll"] = json!(!healing(&state, &participants, h.id()).is_empty());
        out["confide"] = Value::Array(
            rules::conditions(h.definition())
                .filter(|f| {
                    let k = text(&f["key"]);
                    needs_listener(k) && h.sheet[k] == true && blocked(&state, h.id(), k).is_none()
                })
                .cloned()
                .collect(),
        );
    } else {
        out["hasObjectRepairRoll"] = json!(false)
    }
    if director || scene["shop"].is_object() && buyer.is_some() {
        out["shopping"] = shopping_view(g, world, &scene["shop"], &participants, buyer, director)?
    }
    let mut recovery = vec![];
    for h in participants {
        let marked = rules::conditions(h.definition())
            .filter(|f| {
                let k = text(&f["key"]);
                h.sheet[k] == true
                    && rolled(k).is_none()
                    && !needs_listener(k)
                    && (!rest(k) || hero.is_some_and(|actor| actor.id() == h.id()))
                    && blocked(&state, h.id(), k).is_none()
            })
            .map(|f| api::select(f, &["key", "label"]))
            .collect::<Vec<_>>();
        if !marked.is_empty() {
            recovery.push(json!({"id":h.id(),"name":h.row["name"],"conditions":marked}))
        }
    }
    out["healing"] = Value::Array(recovery);
    out["scene"] = scene;
    Ok(Output::ok(out))
}
