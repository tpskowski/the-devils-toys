//! Time-Out trade. Recompute the order inside the transaction using current
//! labels, stock, cash and Ride revisions. Sale prices are tracked in thirds.
use super::*;
use rules::equipment;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
const PERSONAL: &str = "ride.purchase-price";
const SHARED: &str = "core.ride-purchase-price";
fn price(v: &Value) -> Option<i64> {
    v.as_i64().filter(|n| (1..=3).contains(n))
}
fn ride_fields(h: &Hero) -> Vec<String> {
    fields(h.definition())
        .map(|v| text(&v["key"]))
        .filter(|k| k.starts_with("ride."))
        .map(str::to_owned)
        .collect()
}
fn has_ride(h: &Hero, keys: &[String]) -> bool {
    keys.iter().any(|k| {
        let v = &h.sheet[k];
        *v == true
            || !text(v).trim().is_empty()
            || v.as_f64().is_some_and(|n| k == "ride.speed" || n > 0.)
    })
}
pub(super) fn can_buy(h: &Hero) -> bool {
    let keys = ride_fields(h);
    keys.iter().any(|k| k == "ride.name")
        && keys.iter().any(|k| k == "ride.speed")
        && !has_ride(h, &keys)
}
pub(super) fn personal(h: &Hero, shop: &Value) -> Option<Value> {
    let keys = ride_fields(h);
    if !has_ride(h, &keys) {
        return None;
    }
    rides::armor(&h.sheet, "ride.")?;
    let name = text(&h.sheet["ride.name"]).trim();
    let name = if name.is_empty() {
        format!("{}’s Ride", text(&h.row["name"]))
    } else {
        name.to_owned()
    };
    let original = price(&h.sheet[PERSONAL]);
    let record = keys
        .iter()
        .map(|k| json!([k, h.sheet[k]]))
        .collect::<Vec<_>>();
    let basis = json!([h.id(), record, original]).to_string();
    let quote = format!("{:x}", Sha256::digest(basis.as_bytes()));
    let priced = &shop["personalRidePrices"][h.id().to_string()];
    let mut out = json!({"heroId":h.id(),"name":name,"quote":quote});
    if let Some(p) = original {
        out["originalPrice"] = json!(p)
    }
    if let Some(p) = original.or_else(|| {
        if priced["quote"] == quote {
            price(&priced["price"])
        } else {
            None
        }
    }) {
        out["valueThirds"] = json!(p * 3)
    }
    Some(out)
}
pub(super) fn shared(g: &Game) -> Result<Vec<Value>> {
    Ok(rides::available(g)?
        .into_iter()
        .map(|r| {
            let mut data = json!({"id":r.id(),"name":r.name(),"row":r.row});
            if let Some(value) = price(&r.sheet[SHARED]) {
                data["originalPrice"] = json!(value)
            }
            data
        })
        .collect())
}
pub(super) fn authorized(g: &Game, shop: &Value) -> Result<Vec<Value>> {
    if shop["acceptsResale"] != true || !shop["rideResale"].is_object() {
        return Ok(vec![]);
    }
    Ok(shared(g)?.into_iter().filter_map(|r|{
 let cost=price(&shop["rideResale"][r["id"].to_string()])?;
 Some(json!({"row":r["row"],"id":r["id"],"name":r["name"],"revision":r["row"]["revision"],"valueThirds":price(&r["originalPrice"]).unwrap_or(cost)*3}))
 }).collect())
}
fn ride_def(world: &World) -> Result<Option<Value>> {
    let page = devils_rules::composition::group::page(&world.def, &world.state)?;
    Ok(devils_rules::composition::group::assets(&page)
        .into_iter()
        .find(|a| a["kind"] == "ride"))
}
pub(super) fn catalogue(g: &Game, world: &World) -> Result<Vec<Value>> {
    let items = items::overlay(g, &world.def, &world.state)?;
    let items = list(&items["inventory"]);
    let prefix = format!("{}/core/gear/", text(&world.def["id"]));
    let mut stock = vec![];
    for item in items {
        let Some(cost) = text(&item["cost"])
            .trim()
            .strip_suffix('$')
            .map(str::trim_end)
            .filter(|s| matches!(*s, "1" | "2" | "3"))
        else {
            continue;
        };
        if !text(&item["id"]).starts_with(&prefix) {
            continue;
        }
        let mut offer = api::select(item, &["id", "name", "label"]);
        offer["kind"] = json!("gear");
        offer["price"] = json!(cost.parse::<i64>()?);
        if item["weapon"] == true {
            offer["weapon"] = api::select(item, &["weapon", "damage", "traits", "range"])
        }
        stock.push(offer)
    }
    let pistol = format!("{prefix}pistol");
    if let Some(item) = items
        .iter()
        .find(|v| v["id"] == pistol && v["weapon"] == true)
    {
        let mut traits = vec![];
        for t in list(&item["traits"]).iter().chain([&json!("Jam")]) {
            if !traits.contains(t) {
                traits.push(t.clone())
            }
        }
        let mut weapon = api::select(item, &["weapon", "damage", "range"]);
        weapon["traits"] = Value::Array(traits);
        let spec = [text(&item["spec"]), "Jam"]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", ");
        stock.push(json!({"id":"two-bit:pistols","name":"Two-bit pistols (3)","kind":"gear","price":1,"copies":3,"label":format!("Two-bit pistol ({spec})"),"weapon":weapon}));
    }
    if let Some(d) = ride_def(world)? {
        let profiles = list(&d["profiles"]);
        if profiles.is_empty() || profiles.iter().any(|p| p["id"] == "core") {
            for (kind, label) in [("bike", "Motorbike"), ("car", "Car"), ("nautical", "Boat")] {
                for used in [false, true] {
                    let name = if used {
                        format!("Two-bit {}", label.to_lowercase())
                    } else {
                        label.to_owned()
                    };
                    stock.push(json!({"id":format!("ride:{kind}:{}",if used{"used"}else{"common"}),"name":name,"kind":"ride","price":if used{1}else{3},"ride":{"type":kind,"used":used}}))
                }
            }
        }
    }
    Ok(stock)
}
pub(super) fn offers(catalogue: &[Value], shop: &Value) -> Vec<Value> {
    let stock = shop["stock"].as_array();
    catalogue
        .iter()
        .filter(|v| stock.is_none_or(|s| s.contains(&v["id"])))
        .chain(list(&shop["custom"]))
        .map(|v| {
            let mut offer = v.clone();
            if shop["pricing"] == "black-market" {
                offer["price"] = json!((n(&v["price"]) - 1).max(1))
            }
            offer
        })
        .collect()
}
fn balance(h: &Hero, b: &Value) -> Result<i64> {
    h.count("cash", 5)
        .filter(|v| b["expectedCash"] == *v)
        .ok_or_else(|| conflict("Cash changed. Review the Hero’s balance."))
}
fn copies(v: &Value) -> i64 {
    v["copies"].as_i64().unwrap_or(1)
}
fn thirds(v: &Value) -> i64 {
    n(&v["price"]) * 3 / copies(v)
}
pub(super) fn resale(h: &Hero, catalogue: &[Value], shop: &Value) -> Vec<Value> {
    if shop["acceptsResale"] != true {
        return vec![];
    }
    let prices = equipment::prices(&h.sheet);
    let gear = catalogue
        .iter()
        .chain(list(&shop["custom"]))
        .filter(|v| v["kind"] == "gear")
        .collect::<Vec<_>>();
    let mut entries = vec![];
    for key in ["inventory", "storage"] {
        for (i, v) in list(&h.sheet[key])
            .iter()
            .take(equipment::slots(h.definition(), key))
            .enumerate()
        {
            let name = text(v).trim();
            if name.is_empty() {
                continue;
            }
            let paid = &prices[key][i.to_string()];
            let value = paid["valueThirds"]
                .as_i64()
                .filter(|p| paid["label"] == *v && (1..=9).contains(p))
                .or_else(|| {
                    let folded = name.to_lowercase();
                    gear.iter()
                        .find(|o| o["label"] == *v)
                        .or_else(|| {
                            gear.iter()
                                .find(|o| text(&o["name"]).to_lowercase() == folded)
                        })
                        .map(|o| thirds(o))
                });
            if let Some(value) = value {
                entries.push(json!({"list":key,"index":i,"label":v,"valueThirds":value}))
            }
        }
    }
    entries
}
pub(super) fn sell(
    g: &Game,
    world: &World,
    h: &mut Hero,
    shop: &mut Value,
    b: &Value,
    files: &mut crate::uploads::Batch,
) -> Result<String> {
    if shop["acceptsResale"] != true {
        return Err(conflict("This seller is not buying gear."));
    }
    let cash = balance(h, b)?;
    let available = resale(h, &catalogue(g, world)?, shop);
    let mut seen = HashSet::new();
    let mut items = vec![];
    let mut names = vec![];
    let mut sum = 0;
    for slot in list(&b["slots"]) {
        let key = text(&slot["list"]);
        let i = n(&slot["index"]) as usize;
        let item = available
            .iter()
            .find(|o| o["list"] == key && o["index"] == i && o["label"] == slot["label"])
            .filter(|_| seen.insert((key, i)))
            .ok_or_else(|| conflict("Review the gear slots in this sale."))?;
        items.push((key, i));
        names.push(text(&item["label"]).to_owned());
        sum += n(&item["valueThirds"]);
    }
    let offers = if list(&b["rides"]).is_empty() {
        vec![]
    } else {
        authorized(g, shop)?
    };
    let mut ids = HashSet::new();
    let mut rides = vec![];
    for selected in list(&b["rides"]) {
        let ride = offers
            .iter()
            .find(|r| r["id"] == selected["id"] && r["revision"] == selected["revision"])
            .filter(|r| ids.insert(n(&r["id"])))
            .ok_or_else(|| conflict("Review the shared Rides authorized for this sale."))?;
        names.push(text(&ride["name"]).to_owned());
        sum += n(&ride["valueThirds"]);
        rides.push(ride);
    }
    if let Some(chosen) = b.get("personalRide") {
        let ride = personal(h, shop)
            .filter(|v| {
                v["heroId"] == chosen["heroId"]
                    && v["quote"] == chosen["quote"]
                    && v["valueThirds"].is_number()
            })
            .ok_or_else(|| conflict("Review the Hero’s personal Ride and its original price."))?;
        sum += n(&ride["valueThirds"]);
        names.push(text(&ride["name"]).to_owned());
    }
    let payout = sum / 9;
    if b["expectedPayout"] != payout {
        return Err(conflict(
            "The resale price changed. Review the current payout.",
        ));
    }
    if cash + payout > 5 {
        return Err(conflict("This sale would exceed the Hero’s Cash limit."));
    }
    for (key, index) in items {
        equipment::remove(&mut h.sheet, key, index)
    }
    for ride in rides {
        let id = n(&ride["id"]);
        if g.db.execute(
            "DELETE FROM group_assets WHERE id=? AND room_id=? AND revision=?",
            [id, g.room(), n(&ride["revision"])],
        )? == 0
        {
            return Err(conflict("A shared Ride changed before the sale."));
        }
        if let Some(m) = shop["rideResale"].as_object_mut() {
            m.remove(&id.to_string());
        }
        if let Some(p) = ride["row"]["portrait_stored_name"].as_str() {
            files.remove(p)?
        }
    }
    if b.get("personalRide").is_some() {
        let fields = ride_fields(h);
        let values = h.sheet.as_object_mut().context("Invalid sheet")?;
        for k in fields {
            values.remove(&k);
        }
        values.remove(PERSONAL);
        if let Some(m) = shop
            .get_mut("personalRidePrices")
            .and_then(Value::as_object_mut)
        {
            m.remove(&h.id().to_string());
        }
    }
    h.sheet["cash"] = json!(cash + payout);
    h.save(g)?;
    Ok(format!(
        "{} · Sold {} · Gained {payout} Cash",
        text(&shop["seller"]),
        names.join(", ")
    ))
}
pub(super) fn buy(
    g: &Game,
    world: &World,
    h: &mut Hero,
    shop: &Value,
    b: &Value,
) -> Result<String> {
    let cash = balance(h, b)?;
    let available = offers(&catalogue(g, world)?, shop);
    let order = list(&b["itemIds"])
        .iter()
        .map(|id| {
            available
                .iter()
                .find(|v| v["id"] == *id)
                .ok_or_else(|| conflict("An item in the order is no longer on offer."))
        })
        .collect::<Result<Vec<_>>>()?;
    let total = order.iter().map(|v| n(&v["price"])).sum::<i64>();
    if b["expectedTotal"] != total {
        return Err(conflict(
            "The order price changed. Review its current total.",
        ));
    }
    if total > cash {
        return Err(conflict("This order costs more Cash than the Hero has."));
    }
    let personal = b["personalRide"] == true;
    let rides = order
        .iter()
        .filter(|v| v["ride"].is_object())
        .collect::<Vec<_>>();
    if personal && (rides.len() != 1 || !can_buy(h)) {
        return Err(conflict(
            "Choose one Ride and an empty personal Ride sheet.",
        ));
    }
    let mut gear = vec![];
    for item in order.iter().filter(|v| v["kind"] == "gear") {
        let mut v = api::select(item, &["weapon"]);
        v["label"] = item.get("label").unwrap_or(&item["name"]).clone();
        v["valueThirds"] = json!(thirds(item));
        gear.extend(std::iter::repeat_n(v, copies(item) as usize));
    }
    equipment::stow(
        &h.rules["sheetDefinition"],
        &mut h.sheet,
        text(&b["destination"]),
        &gear,
    )
    .map_err(|e| conflict(e.to_string()))?;
    for item in rides {
        let kind = text(&item["ride"]["type"]);
        let used = item["ride"]["used"] == true;
        let speed = i64::from(!used);
        let lost = if used { n(&shop["usedArmorLost"]) } else { 0 };
        if personal {
            h.sheet["ride.name"] = item["name"].clone();
            h.sheet[format!("ride.type.{kind}")] = json!(true);
            h.sheet["ride.speed"] = json!(speed);
            h.sheet["ride.armor-capacity"] = json!(3);
            h.sheet["ride.armor-lost"] = json!(lost);
            h.sheet[PERSONAL] = item["price"].clone();
        } else {
            let def = ride_def(world)?
                .ok_or_else(|| conflict("This room no longer has a shared Ride sheet."))?;
            let mut record = json!({});
            if !list(&def["profiles"]).is_empty() {
                record["$profile"] = json!("core")
            }
            record[format!("type.{kind}")] = json!(true);
            record["speed"] = json!(speed);
            record[SHARED] = item["price"].clone();
            record["armor-capacity"] = json!(3);
            record["armor-lost"] = json!(lost);
            let sheet = group::initial_asset(&def, record)?;
            g.db.execute("INSERT INTO group_assets(room_id,kind,name,sort_order,sheet_json) VALUES(?1,'ride',?2,(SELECT COALESCE(MAX(sort_order),-1)+1 FROM group_assets WHERE room_id=?1),?3)",params![g.room(),text(&item["name"]),sheet.to_string()])?;
        }
    }
    h.sheet["cash"] = json!(cash - total);
    h.save(g)?;
    let names = order.iter().map(|v| text(&v["name"])).collect::<Vec<_>>();
    Ok(format!(
        "{} · {} · {total} Cash",
        text(&shop["seller"]),
        names.join(", ")
    ))
}
