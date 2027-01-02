//! Shared vehicles are rows with independent revisions. A wreck or a ride
//! still in pursuit cannot be repaired or sold during a Time-Out.
use super::*;
use std::collections::HashSet;
pub(super) const CHASES: &str = "$director.core.active-chase";
pub(super) const DESTROYED: &str = "core.ride-destroyed";
pub(super) fn chases(g: &Game, state: &Value) -> Result<Vec<Value>> {
    let saved = &state[CHASES];
    if saved.is_null() {
        return Ok(vec![]);
    }
    let saved = if saved.is_array() {
        saved.clone()
    } else {
        json!([saved])
    };
    let entries = validate(g, "chases", &saved)?;
    let mut out = vec![];
    for entry in list(&entries).iter().filter(|v| v.is_object()) {
        let mut record = entry.clone();
        let map = record.as_object_mut().unwrap();
        let ride = map.remove("rideId").unwrap_or_default();
        let driver = map.remove("driverId").unwrap_or_default();
        if record["rides"].is_null() {
            record["rides"] = if ride.is_number() && driver.is_number() {
                json!([{"rideId":ride,"driverId":driver,"heroes":record["heroes"],"name":"Ride"}])
            } else {
                json!([])
            }
        }
        out.push(record)
    }
    Ok(out)
}
pub(super) fn unavailable(chases: &[Value]) -> HashSet<i64> {
    chases
        .iter()
        .flat_map(|chase| {
            list(&chase["rides"])
                .iter()
                .filter(|r| {
                    r["status"] == "destroyed" || r["status"].is_null() && chase["result"].is_null()
                })
                .map(|r| n(&r["rideId"]))
        })
        .collect()
}
pub(super) struct Ride {
    pub row: Value,
    pub sheet: Value,
    pub lost: i64,
    pub armor: i64,
    pub speed: i64,
}
impl Ride {
    pub fn id(&self) -> i64 {
        n(&self.row["id"])
    }
    pub fn name(&self) -> &str {
        self.row["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("Shared Ride")
    }
}
pub(super) fn armor(sheet: &Value, prefix: &str) -> Option<(i64, i64)> {
    let value = |key: &str, default: i64| {
        let v = &sheet[format!("{prefix}{key}")];
        if v.is_null() {
            Some(default)
        } else {
            v.as_i64()
        }
    };
    let cap = value(
        "armor-capacity",
        if sheet[format!("{prefix}type.armored")] == true {
            6
        } else {
            3
        },
    )?;
    let lost = value("armor-lost", 0)?;
    (cap > 0 && (0..=cap).contains(&lost)).then_some((lost, cap - lost))
}
pub(super) fn all(g: &Game) -> Result<Vec<Ride>> {
    let rows = api::rows(
        g.db,
        "SELECT * FROM group_assets WHERE room_id=? AND kind='ride' ORDER BY sort_order,id",
        [g.room()],
    )?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let sheet = group::sheet(&row);
            if sheet["$profile"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s != "core")
            {
                return None;
            }
            let (lost, armor) = armor(&sheet, "")?;
            let speed = if sheet["speed"].is_null() {
                0
            } else {
                sheet["speed"].as_i64().filter(|s| (0..=3).contains(s))?
            };
            Some(Ride {
                row,
                sheet,
                lost,
                armor,
                speed,
            })
        })
        .collect())
}
pub(super) fn available(g: &Game) -> Result<Vec<Ride>> {
    let busy = unavailable(&chases(g, &group::stored(g.db, g.room())?.0)?);
    Ok(all(g)?
        .into_iter()
        .filter(|ride| ride.sheet[DESTROYED] != true && !busy.contains(&ride.id()))
        .collect())
}
pub(super) fn store(g: &Game, r: &Ride) -> Result<()> {
    g.db.execute("UPDATE group_assets SET sheet_json=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![r.sheet.to_string(),r.id()])?;
    Ok(())
}
