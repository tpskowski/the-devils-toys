use super::*;
use rules::equipment::{adjustment, full_auto, remove, spend};

#[derive(Default)]
pub(super) struct Gear {
    pub shots: Vec<Value>,
    pub aim: Value,
    pub cover: Value,
    pub full: bool,
    pub gamble: bool,
    pub modifier: i64,
}
fn matches(w: &Value, selection: &Value) -> bool {
    w["index"] == selection["index"] && w["label"] == selection["label"]
}
fn cost(a: &Value) -> i64 {
    n(&a["dice"]) + if a["clearDistracted"] == true { 2 } else { 0 }
}
impl Gear {
    pub fn new(g: &Game, world: &World, h: &Hero, options: &Value, input: &Value) -> Result<Self> {
        let a = &input["adrenaline"];
        if a.is_object() {
            let amount = cost(a);
            if options["adrenaline"] != a["expected"] || !(1..=n(&a["expected"])).contains(&amount)
            {
                return Err(conflict(
                    "Review the Hero’s available Adrenaline before rolling.",
                ));
            }
            if a["clearDistracted"] == true
                && (input["attribute"] != "focus" || h.sheet["distracted"] != true)
            {
                return Err(bad(
                    "Clearing Distracted requires a Focus roll by a Distracted Hero.",
                ));
            }
        }
        let sacrifice = &input["sacrifice"];
        if sacrifice.is_object() && !list(&options["gear"]).iter().any(|w| matches(w, sacrifice)) {
            return Err(conflict(
                "The carried gear changed. Choose an item still in the Hero’s Gear.",
            ));
        }
        let shot = input.get("shot").unwrap_or(&input["jamWeapon"]);
        let cover = &input["coveringFire"];
        let aim = &input["aimWeapon"];
        let mut gear = Self::default();
        if !(shot.is_object() || cover.is_object() || aim.is_object()) {
            return Ok(gear);
        }
        let carried = if h.sheet["left-for-dead"] == true {
            vec![]
        } else {
            h.weapons(g, world)?
        };
        let second = &shot["second"];
        let auto = &shot["fullAutoRange"];
        let carefree = &shot["carefree"];
        gear.full = auto.is_string();
        if shot.is_object() {
            gear.shots = carried
                .iter()
                .filter(|w| matches(w, shot) || matches(w, second))
                .cloned()
                .collect();
            if gear.shots.len() != 1 + usize::from(second.is_object())
                || input["jamWeapon"].is_object() && gear.shots[0]["jam"] != true
            {
                return Err(conflict("Choose a weapon still in the Hero’s Gear."));
            }
            if gear
                .shots
                .iter()
                .any(|w| w["ammo"]["shots"] == 0 || w["ammo"]["loaded"] == false)
            {
                return Err(conflict(
                    "A selected weapon is out of ammunition. Update it on the Hero sheet before shooting.",
                ));
            }
            if gear.full
                && gear.shots.iter().any(|w| {
                    !full_auto(w, auto, carefree.is_string())
                        || second.is_object() && w["bulky"] == true
                })
            {
                return Err(bad(
                    "Choose loaded weapons that can use Full Auto at that range and can be wielded together.",
                ));
            }
            for w in &gear.shots {
                if carefree == "one-handed" && w["bulky"] == true {
                    return Err(bad(
                        "Use the two-handed Carefree Bullets option with this weapon.",
                    ));
                }
                let (modifier, gamble) = adjustment(w, &shot["range"], carefree)
                    .ok_or_else(|| bad("A selected weapon cannot Shoot at that range."))?;
                if matches(w, shot) {
                    gear.modifier = modifier
                }
                gear.gamble |= gamble
            }
        }
        if cover.is_object() {
            let w = carried
                .iter()
                .find(|w| {
                    matches(w, cover)
                        && w["ammo"]["loaded"] == true
                        && full_auto(
                            w,
                            &cover["range"],
                            carefree.is_string() || cover["carefree"] == true,
                        )
                })
                .ok_or_else(|| {
                    conflict("Choose a loaded weapon that can lay Covering Fire at that range.")
                })?;
            if gear
                .shots
                .first()
                .is_some_and(|shot| shot["bulky"] == true || w["bulky"] == true)
            {
                return Err(bad("Choose weapons the Hero can wield together."));
            }
            gear.cover = w.clone();
        }
        if aim.is_object() {
            gear.aim = carried
                .into_iter()
                .find(|w| matches(w, aim) && w["accurate"] == true)
                .ok_or_else(|| conflict("Choose a carried weapon with Accurate."))?
        }
        Ok(gear)
    }
    pub fn cover_only(&self) -> bool {
        self.cover.is_object() && self.shots.is_empty()
    }
    pub fn jam(&self) -> Vec<&Value> {
        self.shots.iter().filter(|w| w["jam"] == true).collect()
    }
    pub fn apply(&self, sheet: &mut Value, input: &Value, jammed: bool) {
        if !jammed {
            let a = &input["adrenaline"];
            if a.is_object() {
                sheet["adrenaline"] = json!(n(&a["expected"]) - cost(a));
                if a["clearDistracted"] == true {
                    sheet["distracted"] = json!(false)
                }
            }
            if let Some(i) = input["sacrifice"]["index"].as_u64() {
                remove(sheet, "inventory", i as usize)
            }
        }
        if self.cover.is_object() {
            spend(sheet, &self.cover)
        }
        for w in &self.shots {
            if self.full || jammed || w["ammo"]["shots"].is_number() {
                spend(sheet, w)
            }
        }
    }
}
