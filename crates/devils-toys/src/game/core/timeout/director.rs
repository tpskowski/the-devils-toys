use super::*;
fn shop_change(g: &Game, world: &World, scene: &mut Value, b: &Value) -> Result<()> {
    let op = text(&b["type"]);
    if op == "set-shop" {
        if b["shop"].is_null() {
            scene.as_object_mut().unwrap().remove("shop");
            return Ok(());
        }
        let mut next = b["shop"].clone();
        let stock = list(&next["stock"]);
        if !stock.is_empty() {
            let available = shopping::catalogue(g, world)?;
            if stock
                .iter()
                .any(|k| !available.iter().any(|v| v["id"] == *k))
            {
                return Err(conflict(
                    "Choose stock from the available Core gear and Rides.",
                ));
            }
        }
        let prior = &scene["shop"];
        next["custom"] = prior.get("custom").cloned().unwrap_or_else(|| json!([]));
        if next["acceptsResale"] == true && next["seller"] == prior["seller"] {
            for key in ["rideResale", "personalRidePrices"] {
                if let Some(v) = prior.get(key) {
                    next[key] = v.clone()
                }
            }
        }
        scene["shop"] = next;
    } else {
        let custom = scene["shop"]["custom"]
            .as_array_mut()
            .ok_or_else(|| conflict("Open access to a seller first."))?;
        if op == "add-shop-offer" {
            if custom.len() >= 20 {
                return Err(conflict("This seller has reached the custom offer limit."));
            }
            let mut entry = b["offer"].clone();
            entry["id"] = json!(uuid::Uuid::new_v4().to_string());
            custom.push(entry);
        } else {
            custom.retain(|v| v["id"] != b["id"])
        }
    }
    Ok(())
}
pub(super) fn apply(
    g: &Game,
    world: &World,
    scene: &mut Value,
    heroes: &[Hero],
    b: &Value,
    gm: bool,
) -> Result<()> {
    let op = text(&b["type"]);
    if !gm {
        return Err(reject(
            403,
            match op {
                "add-repair" | "remove-repair" => {
                    "Only the Director can list or withdraw object repairs."
                }
                "price-personal-ride" => {
                    "Only the Director can set an unrecorded original Ride price."
                }
                "authorize-ride-sale" | "withdraw-ride-sale" => {
                    "Only the Director can authorize sales of shared Rides."
                }
                _ => "Only the Director can set the seller’s availability and prices.",
            },
        ));
    }
    match op {
        "add-repair" | "remove-repair" => {
            let mut jobs = list(&scene["repairs"]).to_vec();
            if op == "add-repair" {
                let mut job = api::select(b, &["name", "difficulty"]);
                job["id"] = json!(uuid::Uuid::new_v4().to_string());
                jobs.push(job);
            } else {
                let i = jobs
                    .iter()
                    .position(|v| v["id"] == b["id"] && v["repairedBy"].is_null())
                    .ok_or_else(|| conflict("That object repair is no longer open."))?;
                jobs.remove(i);
            }
            scene["repairs"] = Value::Array(jobs)
        }
        "set-shop" | "add-shop-offer" | "remove-shop-offer" => shop_change(g, world, scene, b)?,
        _ if scene["shop"]["acceptsResale"] != true => {
            return Err(conflict(
                "Open access to a seller who buys used gear first.",
            ));
        }
        "price-personal-ride" => {
            let quote = &b["ride"];
            let ride = heroes
                .iter()
                .find(|h| quote["heroId"] == h.id() && in_scene(scene, h.id()))
                .and_then(|h| shopping::personal(h, &scene["shop"]))
                .filter(|v| v["quote"] == quote["quote"] && v["originalPrice"].is_null())
                .ok_or_else(|| {
                    conflict("Review the personal Ride before setting its original price.")
                })?;
            scene["shop"]["personalRidePrices"][ride["heroId"].to_string()] =
                json!({"quote":ride["quote"],"price":b["originalPrice"]});
        }
        "authorize-ride-sale" => {
            let ride = shopping::shared(g)?
                .into_iter()
                .find(|r| r["id"] == b["id"])
                .ok_or_else(|| conflict("This shared Ride is unavailable for resale."))?;
            let price = ride
                .get("originalPrice")
                .or_else(|| b.get("originalPrice"))
                .ok_or_else(|| conflict("Set the Ride’s original price in Cash."))?;
            scene["shop"]["rideResale"][b["id"].to_string()] = price.clone()
        }
        _ => {
            if let Some(ledger) = scene["shop"]
                .get_mut("rideResale")
                .and_then(Value::as_object_mut)
            {
                ledger.remove(&b["id"].to_string());
            }
        }
    }
    Ok(())
}
