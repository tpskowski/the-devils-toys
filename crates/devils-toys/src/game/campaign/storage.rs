//! The same plan drives review, the quota check and the files we publish.
//! A changed upstream file with an unedited destination may be replaced
//! automatically. A same-name collision needs the GM's conflict policy.
use super::*;
use devils_rules::composition::group::assets;

pub struct Change {
    pub source: String,
    pub verdict: Verdict,
}
pub struct Media {
    pub source: String,
    pub existing: Option<Value>,
    pub decision: Decision,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Add,
    Replace,
    Conflict,
    Unchanged,
}
pub struct Storage {
    pub media: Vec<Media>,
    pub portraits: HashMap<String, Change>,
    skip: i64,
    conflicts: i64,
}
pub fn media_state(name: &str, display: &str) -> String {
    digest(&[name, display])
}
pub fn row_state(g: &Game, table: &str, id: i64, legacy: Option<&str>) -> Result<Option<String>> {
    let Some(row) = api::rows(
        g.db,
        &format!("SELECT * FROM {table} WHERE id=? AND room_id=?"),
        [id, g.room()],
    )?
    .pop() else {
        return Ok(None);
    };
    let state = digest(&[
        text(&row["name"]),
        text(&row["sheet_json"]),
        text(&row["owed_to"]),
        text(&row["amount"]),
        text(&row["details"]),
    ]);
    let Some(photo) = row["portrait_stored_name"]
        .as_str()
        .filter(|s| !s.is_empty())
    else {
        return Ok(Some(state));
    };
    let Some(hash) = legacy else {
        return Ok(Some(digest(&[&state, photo])));
    };
    let Ok(path) = uploads::path(&g.config.paths, photo) else {
        return Ok(None);
    };
    Ok((path.is_file() && devils_archives::digest(&path)? == hash).then_some(state))
}
fn wearer(g: &Game, job: &Job, ledger: &Ledger, entry: &Value) -> Result<Change> {
    let path = text(&entry["path"]);
    let portrait = text(&entry["portrait"]);
    let name = text(&entry["name"]);
    let sheet = wire::compact(&entry["sheet"]);
    let (kind, table, legacy) = if let Some(kind) = entry["kind"].as_str() {
        (
            "assets",
            "group_assets",
            digest(&[kind, name, &sheet, portrait]),
        )
    } else {
        (
            "hirelings",
            "group_hirelings",
            digest(&[name, &sheet, portrait]),
        )
    };
    let hash = job.proofs.get(portrait).map(|p| p.digest.as_str());
    let source = if let Some(h) = hash {
        digest(&[&legacy, h])
    } else {
        legacy.clone()
    };
    let verdict = ledger.compare(
        kind,
        path,
        &source,
        |id| row_state(g, table, id, None),
        hash.map(|_| legacy.as_str()),
        |id| row_state(g, table, id, hash),
    )?;
    Ok(Change { source, verdict })
}
impl Storage {
    pub fn plan(g: &Game, job: &Job, ledger: &Ledger, page: &Value) -> Result<Self> {
        let c = &job.campaign;
        let rows = api::rows(
            g.db,
            "SELECT id,COALESCE(category,kind) AS kind,filename,stored_name,display_name FROM media WHERE room_id=?",
            [g.room()],
        )?;
        let by_id = rows
            .iter()
            .map(|r| (n(&r["id"]), r))
            .collect::<HashMap<_, _>>();
        let by_name = rows
            .iter()
            .map(|r| ((text(&r["kind"]), text(&r["filename"])), r))
            .collect::<HashMap<_, _>>();
        let mut media = vec![];
        let (mut skip, mut conflicts) = (0, 0);
        for m in &c.media {
            let path = text(&m["path"]);
            let proof = job.proofs.get(path).context("Missing media digest")?;
            let source = digest(&[&proof.digest, text(&m["displayName"])]);
            let verdict = ledger.verdict("media", path, &source, |id| {
                Ok(by_id
                    .get(&id)
                    .map(|r| media_state(text(&r["stored_name"]), text(&r["display_name"]))))
            })?;
            let existing = if let Some(id) = verdict.id() {
                by_id.get(&id)
            } else {
                by_name.get(&(text(&m["category"]), text(&m["filename"])))
            };
            let decision = match verdict {
                Verdict::Unchanged(_) => Decision::Unchanged,
                Verdict::Updatable(_) => Decision::Replace,
                _ if existing.is_some() => Decision::Conflict,
                _ => Decision::Add,
            };
            match decision {
                Decision::Conflict => conflicts += n(&m["bytes"]),
                Decision::Unchanged => {}
                _ => skip += n(&m["bytes"]),
            }
            media.push(Media {
                source,
                existing: existing.copied().cloned(),
                decision,
            });
        }
        let mut portraits = HashMap::new();
        let defs = assets(page);
        for person in c
            .hirelings
            .iter()
            .filter(|_| page["hirelings"].is_object())
            .chain(
                c.assets
                    .iter()
                    .filter(|a| defs.iter().any(|d| d["kind"] == a["kind"])),
            )
        {
            let change = wearer(g, job, ledger, person)?;
            if matches!(change.verdict, Verdict::Fresh | Verdict::Updatable(_)) {
                skip += n(&person["portraitBytes"])
            }
            portraits.insert(text(&person["path"]).into(), change);
        }
        Ok(Self {
            media,
            portraits,
            skip,
            conflicts,
        })
    }
    pub fn bytes(&self, policy: Policy) -> i64 {
        self.skip
            + if policy == Policy::Skip {
                0
            } else {
                self.conflicts
            }
    }
    pub fn summary(&self, g: &Game) -> Result<Value> {
        let incoming = self.bytes(Policy::Skip);
        let replace = self.bytes(Policy::Replace);
        Ok(
            json!({"incoming":incoming,"byPolicy":{"skip":incoming,"replace":replace,"add":replace},"remaining":uploads::remaining(&g.r)?.max(0)}),
        )
    }
}
