//! Physical rolls leave the database actor with only a description of the dice.
//! On returning we authenticate again and compare the inputs before consuming
//! any faces. Replays stay separate from mechanics and never enter history.
use super::*;
use devils_rules::dice as rules;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::sync::LazyLock;

static DEFAULT: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/DEFAULT_DICE_PREFERENCES"
    )))
    .unwrap()
});
static THEMES: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/DICE_THEMES"))).unwrap()
});
static RETIRED: LazyLock<Vec<String>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/RETIRED_DICE_THEMES"
    )))
    .unwrap()
});

fn theme(db: &Connection, id: &Value) -> Result<bool> {
    let Some(s) = id.as_str() else {
        return Ok(false);
    };
    Ok(s == "custom"
        || db.query_row(
            "SELECT EXISTS(SELECT 1 FROM dice_themes WHERE id=?)",
            [s],
            |row| row.get::<_, bool>(0),
        )?)
}
fn valid(db: &Connection, p: &Value) -> Result<bool> {
    let c = &p["custom"];
    Ok(p.as_object().is_some_and(|o| o.len() == 3)
        && p["enabled"].is_boolean()
        && theme(db, &p["theme"])?
        && c.as_object().is_some_and(|o| o.len() == 4)
        && matches!(c["finish"].as_str(), Some("matte" | "satin" | "gloss"))
        && ["body", "ink", "accent"].iter().all(|k| {
            c[*k].as_str().is_some_and(|s| {
                s.len() == 7
                    && s.starts_with('#')
                    && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
            })
        }))
}
fn preferences(db: &Connection, account: i64) -> Result<Value> {
    let settings: Option<String> = db
        .query_row(
            "SELECT settings_json FROM dice_preferences WHERE account_id=?",
            [account],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(mut p) = settings.and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
        if let Some(id) = p["theme"].as_str()
            && (RETIRED.iter().any(|s| s == id)
                || id.starts_with("installed-") && !theme(db, &p["theme"])?)
        {
            p["theme"] = json!("room");
        }
        if valid(db, &p)? {
            return Ok(p);
        }
    }
    Ok(DEFAULT.clone())
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    if g.resource() != "/api/me/dice" {
        g.member()?;
        let system: String =
            g.db.query_row("SELECT system FROM rooms WHERE id=?", [g.room()], |r| {
                r.get(0)
            })?;
        let dice = g
            .systems()?
            .iter()
            .find(|s| s.id == system)
            .and_then(|s| s.definition["dice3d"]["dice"].as_array());
        return Ok(Output::ok(
            json!({"dice":dice.map(Vec::as_slice).unwrap_or_default()}),
        ));
    }
    let id = g.user.id;
    if g.method() == "GET" {
        return Ok(Output::ok(json!({"preferences":preferences(g.db,id)?})));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let body = g.body();
    let p = if g.method() == "PATCH" {
        if !body.as_object().is_some_and(|o| o.len() == 1) || !theme(&tx, &body["theme"])? {
            return Err(bad("Choose a valid dice theme."));
        }
        let mut saved = preferences(&tx, id)?;
        saved["theme"] = body["theme"].clone();
        saved
    } else {
        if !valid(&tx, body)? {
            return Err(bad("Choose valid dice colors and a finish."));
        }
        body.clone()
    };
    tx.execute("INSERT INTO dice_preferences(account_id,settings_json) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET settings_json=excluded.settings_json",params![id,p.to_string()])?;
    tx.commit()?;
    Ok(Output::ok(json!({"preferences":p})))
}

#[derive(Debug)]
pub(crate) struct Pending {
    key: Value,
    dice: Value,
    fixed: Value,
}
impl std::fmt::Display for Pending {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Preparing physical dice")
    }
}
impl std::error::Error for Pending {}
pub(crate) async fn submit(app: &crate::app::App, mut data: Value) -> Result<Output> {
    // Only the server creates top-level prepared entries. The HTTP body is nested.
    let mut prepared = Vec::new();
    // A fresh server nonce keeps incidental table/column choices stable
    // across re-entry. Physical faces always come from the physics queue.
    data["drawNonce"] = json!(uuid::Uuid::new_v4().to_string());
    loop {
        let mut request = data.clone();
        if !prepared.is_empty() {
            request["prepared"] = Value::Array(prepared.clone());
        }
        let mut output = app.request(request, None).await?;
        let Some(job) = output.throw.take() else {
            return Ok(output);
        };
        // Acceptance tests need an in-flight request while changing permissions,
        // revisions or maintenance state. No request data controls this pause.
        if std::env::var_os("DEVILS_TEST_DELAY_PHYSICS").as_deref()
            == Some(std::ffi::OsStr::new("1"))
        {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
        let result = crate::physics::prepare(json!({"dice":job.dice,"fixed":job.fixed})).await;
        // A failed worker can also outlive the session or a maintenance
        // change. Return through the same actor and guard checks as a hit.
        // The keyed error below cannot be consumed as a new roll.
        let mut value = result.unwrap_or_else(|e| json!({"error":e.to_string()}));
        value["key"] = job.key;
        prepared.push(value);
    }
}
fn check_prepared(prior: &Value, key: &Value) -> Result<()> {
    if prior["key"] != *key {
        return Err(changed());
    }
    if let Some(message) = prior["error"].as_str() {
        return Err(bad(message));
    }
    Ok(())
}

fn changed() -> anyhow::Error {
    bad("The roll changed while its dice were being prepared. Please try again.")
}
pub(super) struct Roller {
    key: Value,
    system: String,
    enabled: bool,
    cursor: usize,
    room_theme: String,
    policy: Value,
}
pub(super) struct Roll {
    pub value: Value,
    pub replay: Value,
}
pub(super) enum Source<'a> {
    Random,
    Template,
    Faces(&'a Value),
}
impl Source<'_> {
    pub fn standard(&self, expr: &str, offset: usize) -> Result<Value> {
        match self {
            Self::Random => rules::parse(expr)?.roll(|n| Ok(random::random(n as u64)? as i64)),
            Self::Template => rules::parse(expr)?.roll(|_| Ok(0)),
            Self::Faces(values) => rules::evaluate(
                "dice.faces",
                &json!([
                    expr,
                    values
                        .as_array()
                        .and_then(|v| v.get(offset..))
                        .context("Missing face")?
                ]),
            ),
        }
    }
}
impl Roller {
    pub fn new(g: &mut Game, context: &Value) -> Result<Self> {
        let room = g.room();
        let role = g.member()?;
        let (system,enabled,room_theme):(String,bool,String)=g.db.query_row("SELECT system,dice_3d_enabled,CASE WHEN dice_3d_theme='room' THEN theme ELSE dice_3d_theme END FROM rooms WHERE id=?",[room],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        let policy = if enabled {
            g.systems()?
                .iter()
                .find(|s| s.id == system)
                .map(|s| s.definition["dice3d"]["presentation"].clone())
                .unwrap_or_default()
        } else {
            Value::Null
        };
        let key = json!([room, g.user.id, role, system, enabled, context]);
        if let Some(prior) = g.data["prepared"].as_array().and_then(|a| a.first())
            && prior["key"][0] != key
        {
            return Err(changed());
        }
        Ok(Self {
            key,
            system,
            enabled,
            cursor: 0,
            room_theme,
            policy,
        })
    }
    /// One asynchronous throw may contain multiple kinds of dice. Always
    /// rebuild the same result from either random indexes or physical faces.
    pub fn bundle(
        &mut self,
        g: &Game,
        request: &Value,
        fixed: &Value,
        evaluate: impl FnOnce(Source) -> Result<Value>,
    ) -> Result<Roll> {
        let invalid = |e: anyhow::Error| bad(e.to_string());
        if !self.enabled {
            return Ok(Roll {
                value: evaluate(Source::Random).map_err(invalid)?,
                replay: Value::Null,
            });
        }
        let key = json!([self.key, request, fixed]);
        if let Some(prior) = g.data["prepared"].get(self.cursor) {
            check_prepared(prior, &key)?;
            self.cursor += 1;
            return Ok(Roll {
                value: evaluate(Source::Faces(&prior["faces"])).map_err(invalid)?,
                replay: prior["replay"].clone(),
            });
        }
        let mut pending = evaluate(Source::Template).map_err(invalid)?;
        Err(Pending {
            key,
            dice: pending["dice"].take(),
            fixed: fixed.clone(),
        }
        .into())
    }
    pub fn custom(&mut self, g: &Game, die: &Value, count: i64) -> Result<Roll> {
        let system = self.system.clone();
        let request = json!([system, die, count]);
        self.bundle(g, &request, &Value::Null, |mode| match mode {
            Source::Random => {
                rules::custom(
                    &system,
                    die,
                    count,
                    |n| Ok(random::random(n as u64)? as i64),
                )
            }
            Source::Template => rules::custom(&system, die, count, |_| Ok(0)),
            Source::Faces(faces) => {
                rules::evaluate("dice.customFaces", &json!([system, die, count, faces]))
            }
        })
    }
    pub fn standard(&mut self, g: &Game, expr: &str) -> Result<Roll> {
        self.bundle(g, &json!([expr]), &Value::Null, |mode| {
            mode.standard(expr, 0)
        })
    }
    /// Check before any write. Even a shorter series is a change.
    pub fn finish(&self, g: &Game) -> Result<()> {
        if self.cursor != g.data["prepared"].as_array().map_or(0, Vec::len) {
            return Err(changed());
        }
        Ok(())
    }
    fn appearance(&self, g: &Game) -> Result<Value> {
        let p = preferences(g.db, g.user.id)?;
        let id = match p["theme"].as_str() {
            Some("custom") => return Ok(p["custom"].clone()),
            None | Some("room") => self.room_theme.as_str(),
            Some(t) => t,
        };
        let installed = if id.starts_with("installed-") {
            let definition: Option<String> =
                g.db.query_row(
                    "SELECT definition FROM theme_bundles WHERE id=?",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(s) = definition {
                crate::theme::installed(&serde_json::from_str(&s)?)?["dice"].clone()
            } else {
                Value::Null
            }
        } else {
            Value::Null
        };
        let palette = [
            &installed,
            &THEMES[id],
            &THEMES[&self.room_theme],
            &THEMES["grim"],
        ]
        .into_iter()
        .find(|d| d.is_object())
        .context("Missing dice colors")?;
        Ok(api::select(
            palette,
            &["body", "ink", "accent", "finish", "texture"],
        ))
    }
    pub fn animation(&self, g: &Game, roll: &Roll, label: Option<&str>) -> Result<Option<Value>> {
        if !self.enabled {
            return Ok(None);
        }
        let dice = roll.value["dice"].as_array().context("Missing dice")?;
        let allowed = |die: &Value| {
            if die["custom"].is_object() {
                return self.policy["customDice"] != false;
            }
            match &self.policy["shapes"] {
                Value::Array(shapes) => shapes.contains(&die["shape"]),
                v if v == "standard" => {
                    matches!(die["shape"].as_i64(), Some(4 | 6 | 8 | 10 | 12 | 20))
                }
                _ => true,
            }
        };
        let excluded: Vec<_> = dice
            .iter()
            .filter(|d| d["role"].is_string() && !allowed(d))
            .map(|d| &d["group"])
            .collect();
        let keep: Vec<_> = dice
            .iter()
            .enumerate()
            .filter(|(_, d)| allowed(d) && !excluded.contains(&&d["group"]))
            .map(|(i, _)| i)
            .collect();
        if keep.is_empty() {
            return Ok(None);
        }
        let mut animation = api::select(&roll.value, &["total", "separateValues", "modifier"]);
        let mut event = json!({"version":1,"id":uuid::Uuid::new_v4().to_string(),"roomId":g.room(),"accountId":g.user.id,
            "createdAt":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as u64,
            "seed":random::random(1u64<<32)?,"label":label.or_else(||roll.value["expression"].as_str()),"appearance":self.appearance(g)?,
            "dice":keep.iter().map(|&i|&dice[i]).collect::<Vec<_>>()});
        if roll.value["outcome"].get("tier").is_some() {
            event["outcomeLabel"] = roll.value["outcome"]["label"].clone();
        }
        if !roll.replay.is_null() {
            let mut replay = roll.replay.clone();
            if dice.len() != keep.len() {
                for frame in replay["frames"].as_array_mut().context("Missing frames")? {
                    let raw = frame.as_array().context("Invalid frame")?;
                    anyhow::ensure!(raw.len() == 7 * dice.len(), "Mismatched replay");
                    *frame = Value::Array(
                        keep.iter()
                            .flat_map(|&i| raw[7 * i..7 * i + 7].iter().cloned())
                            .collect(),
                    );
                }
            }
            event["physics"] = replay;
        }
        animation
            .as_object_mut()
            .unwrap()
            .append(event.as_object_mut().unwrap());
        Ok(Some(animation))
    }
}
/// The already-filtered presentation is the source of truth for both
/// appearance and faces. Only the small static pair belongs in public history.
pub(super) fn public_pair(animation: Option<&Value>, check: bool) -> Option<Value> {
    let animation = animation?;
    let dice = animation["dice"].as_array()?;
    if animation.get("separateValues").is_some()
        || dice.len() != 2
        || dice.iter().any(|d| {
            d["shape"] != 6 || d["kept"] != true || !d["custom"].is_null() || !d["role"].is_null()
        })
    {
        return None;
    }
    Some(
        json!({"values":[dice[0]["value"],dice[1]["value"]],"appearance":animation["appearance"],"check":check}),
    )
}
pub(super) fn animate(g: &Game, audience: &str, animations: &[Value]) {
    for animation in animations {
        let event = json!(Outgoing::DiceRoll { animation });
        if audience == "room" {
            g.send("room", g.room(), event)
        } else {
            g.send_to(g.user.id, g.room(), event.clone());
            if audience == "roller-and-gms" {
                g.send("gm", g.room(), event)
            }
        }
    }
}

pub(super) fn choices(g: &Game) -> impl FnMut(usize) -> Result<usize> + use<> {
    use sha2::{Digest, Sha256};
    let nonce = g.data["drawNonce"].as_str().unwrap_or_default().to_owned();
    let mut index = 0u64;
    move |bound| {
        anyhow::ensure!(bound > 0 && !nonce.is_empty(), "No choices available.");
        let n = bound as u64;
        loop {
            index += 1;
            let digest = Sha256::new()
                .chain_update(&nonce)
                .chain_update(index.to_le_bytes())
                .finalize();
            let value = u64::from_le_bytes(digest[..8].try_into()?);
            if value >= n.wrapping_neg() % n {
                return Ok((value % n) as usize);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_physics_is_only_returned_to_a_still_matching_request() {
        let key = json!([[1, 2, "player", "toybox", true, {}], ["2d6"], null]);
        let prior = json!({"key": key, "error":"The physical throw timed out. Please roll again."});
        for (request, message) in [
            (
                key.clone(),
                "The physical throw timed out. Please roll again.",
            ),
            (
                json!([key[0], ["3d6"], null]),
                "The roll changed while its dice were being prepared. Please try again.",
            ),
        ] {
            let response =
                api::finish(check_prepared(&prior, &request).map(|_| Output::default())).unwrap();
            assert_eq!(response.status, 400);
            assert_eq!(
                serde_json::from_str::<Value>(&response.body.unwrap()).unwrap(),
                json!({"error":message})
            );
        }
        assert!(check_prepared(&json!({"key":key, "faces":[3,4]}), &key).is_ok());
    }
}
