use super::*;
pub(super) fn stop(s: &mut Value, i: usize, status: &str, note: &str) {
    s["rides"][i]["status"] = json!(status);
    let crew = list(&s["rides"][i]["heroes"]).to_vec();
    s["heroes"]
        .as_array_mut()
        .unwrap()
        .retain(|v| !crew.contains(v));
    s["note"] = json!(note);
    if moving(s).next().is_none() && s["result"].is_null() {
        track::lose(s, note)
    }
}
pub(super) fn ride(g: &Game, s: &Value, i: usize) -> Result<Option<Ride>> {
    Ok(rides::all(g)?
        .into_iter()
        .find(|r| r.id() == s["rides"][i]["rideId"]))
}
pub(super) fn store(g: &Game, r: &Ride) -> Result<()> {
    g.db.execute("UPDATE group_assets SET sheet_json=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![r.sheet.to_string(),r.id()])?;
    Ok(())
}
fn destroy(
    g: &Game,
    s: &mut Value,
    i: usize,
    r: Option<Ride>,
    heroes: &mut [Hero],
) -> Result<(Vec<Value>, String)> {
    let mut affected = vec![];
    let name = if let Some(mut r) = r {
        r.sheet[rides::DESTROYED] = json!(true);
        store(g, &r)?;
        text(&r.row["name"]).to_owned()
    } else {
        text(&s["rides"][i]["name"]).to_owned()
    };
    let note = format!("{name} exploded. Each Hero aboard loses 6 Grit.");
    stop(s, i, "destroyed", &note);
    for h in heroes
        .iter_mut()
        .filter(|h| list(&s["rides"][i]["heroes"]).contains(&h.row["id"]))
    {
        let (Some(grit), Some(points)) = (h.count("gritLost", 12), h.count("adrenaline", 6)) else {
            continue;
        };
        let loss = rules::difficulty::grit(grit, points, 6);
        h.sheet["gritLost"] = loss["after"].clone();
        h.sheet["adrenaline"] = loss["adrenalineAfter"].clone();
        h.save(g)?;
        affected.push(h.row.clone());
    }
    Ok((affected, note))
}
pub(super) enum Hit {
    Armor(i64),
    Explosive,
}
pub(super) fn hit(
    g: &Game,
    s: &mut Value,
    i: usize,
    amount: Hit,
    heroes: &mut [Hero],
) -> Result<(Vec<Value>, String)> {
    let mut r =
        ride(g, s, i)?.ok_or_else(|| conflict("The selected Ride is no longer available."))?;
    let name = text(&r.row["name"]);
    if r.armor > 0 {
        let lost = r.armor.min(match amount {
            Hit::Armor(n) => n,
            Hit::Explosive if r.sheet["type.armored"] == true => 3,
            Hit::Explosive => r.armor,
        });
        r.sheet["armor-lost"] = json!(r.lost + lost);
        store(g, &r)?;
        return Ok((vec![], format!("{name} lost {lost} Armor.")));
    }
    if heroes
        .iter()
        .any(|h| h.count("spotlight", 3).unwrap_or_default() > 0)
    {
        s["rideRescueId"] = json!(r.id());
        return Ok((
            vec![],
            format!("{name} is about to explode. A Hero can save it with a Spotlight."),
        ));
    }
    destroy(g, s, i, Some(r), heroes)
}
pub(super) fn decision(
    g: &mut Game,
    s: &mut Value,
    heroes: &mut [Hero],
    b: &Value,
) -> Result<Vec<Value>> {
    let i = crew(s, &b["rideId"])
        .filter(|_| s["rideRescueId"] == b["rideId"])
        .ok_or_else(|| conflict("That Ride has no pending Spotlight rescue."))?;
    let ride = ride(g, s, i)?;
    let rows = if b["type"] == "save-ride" {
        let ride = ride.ok_or_else(|| conflict("The Ride is no longer available to save."))?;
        let h = heroes
            .iter_mut()
            .find(|h| h.row["owner_account_id"] == g.user.id)
            .ok_or_else(|| reject(403, "Only a participating Hero can save this Ride."))?;
        let points = h
            .count("spotlight", 3)
            .filter(|v| b["expectedSpotlight"] == *v)
            .ok_or_else(|| conflict("Spotlight changed. Review the Hero’s sheet."))?;
        let showdown = heat_status(g)?["locked"] == true;
        let refund = !showdown && bridge::random(2)? == 1;
        h.sheet["spotlight"] = json!(points - i64::from(!refund));
        h.save(g)?;
        let result = if showdown {
            "Showdown · Spotlight spent"
        } else if refund {
            "Tails · Regained 1 Spotlight"
        } else {
            "Heads · Spotlight spent"
        };
        s["note"] = json!(format!(
            "{} saved {} with a Spotlight. {result}.",
            text(&h.row["name"]),
            text(&ride.row["name"])
        ));
        vec![h.row.clone()]
    } else {
        let (rows, note) = destroy(g, s, i, ride, heroes)?;
        s["note"] = json!(note);
        command::no_heroes(s, heroes);
        rows
    };
    remove(s, "rideRescueId");
    Ok(rows)
}
