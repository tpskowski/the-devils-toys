use super::*;
use Verdict::{Edited, Fresh, Unchanged, Updatable};
use storage::row_state;

fn next(g: &Game, table: &str) -> Result<i64> {
    Ok(g.db.query_row(
        &format!("SELECT COALESCE(MAX(sort_order),-1)+1 FROM {table} WHERE room_id=?"),
        [g.room()],
        |r| r.get(0),
    )?)
}
fn state(g: &Game, table: &str, id: i64) -> Result<String> {
    row_state(g, table, id, None)?.context("Missing group record")
}
fn wear(
    g: &Game,
    job: &Job,
    files: &mut uploads::Batch,
    table: &str,
    id: i64,
    entry: &Value,
) -> Result<()> {
    let Some(path) = entry["portrait"].as_str() else {
        return Ok(());
    };
    let photo = job.proofs.get(path).context("Missing portrait")?;
    if !photo.valid || !photo.mime.starts_with("image/") {
        return Err(bad(format!(
            "The campaign's \"{path}\" is not an image this application stores."
        )));
    }
    let name = files.add(
        &job.stage.directory.join("files").join(path),
        &ext(path).trim_start_matches('.').to_ascii_lowercase(),
    )?;
    let old: Option<String> = g.db.query_row(
        &format!("SELECT portrait_stored_name FROM {table} WHERE id=?"),
        [id],
        |r| r.get(0),
    )?;
    if let Some(old) = old {
        files.remove(&old)?
    }
    let filename = path.rsplit('/').next().unwrap_or_default();
    g.db.execute(&format!("UPDATE {table} SET portrait_filename=?,portrait_stored_name=?,portrait_mime_type=?,portrait_size=? WHERE id=?"),
 params![filename,name,photo.mime,n(&entry["portraitBytes"]),id])?;
    Ok(())
}
fn save(g: &Game, entry: &Value, table: &str, change: Verdict) -> Result<i64> {
    let name = text(&entry["name"]);
    let kind = text(&entry["kind"]);
    let sheet = wire::compact(&entry["sheet"]);
    let owed = text(&entry["owedTo"]);
    let amount = text(&entry["amount"]);
    let details = text(&entry["details"]);
    if let Updatable(id) = change {
        match table{
 "group_hirelings"=>g.db.execute("UPDATE group_hirelings SET name=?,sheet_json=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![name,sheet,id])?,
 "group_assets"=>g.db.execute("UPDATE group_assets SET kind=?,name=?,sheet_json=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![kind,name,sheet,id])?,
 _=>g.db.execute("UPDATE group_obligations SET name=?,owed_to=?,amount=?,details=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![name,owed,amount,details,id])?,
 };
        return Ok(id);
    }
    let sort = next(g, table)?;
    match table{
 "group_hirelings"=>g.db.execute("INSERT INTO group_hirelings(room_id,name,sort_order,sheet_json) VALUES(?,?,?,?)",params![g.room(),name,sort,sheet])?,
 "group_assets"=>g.db.execute("INSERT INTO group_assets(room_id,kind,name,sort_order,sheet_json) VALUES(?,?,?,?,?)",params![g.room(),kind,name,sort.max(n(&entry["sortOrder"])),sheet])?,
 _=>g.db.execute("INSERT INTO group_obligations(room_id,name,owed_to,amount,details,sort_order) VALUES(?,?,?,?,?,?)",params![g.room(),name,owed,amount,details,sort])?,
 };
    Ok(g.db.last_insert_rowid())
}
impl Writer {
    pub(super) fn group(
        &mut self,
        g: &Game,
        job: &Job,
        files: &mut uploads::Batch,
        storage: &Storage,
    ) -> Result<()> {
        let c = &job.campaign;
        let mut assets = c.assets.iter().collect::<Vec<_>>();
        assets.sort_by_key(|row| n(&row["sortOrder"]));
        let counts = &mut self.report.group;
        for (kind, table, records) in [
            ("hirelings", "group_hirelings", c.hirelings.iter().collect()),
            ("assets", "group_assets", assets),
            (
                "obligations",
                "group_obligations",
                c.obligations.iter().collect(),
            ),
        ] {
            for entry in records {
                let path = text(&entry["path"]);
                let (source, verdict) = if kind == "obligations" {
                    let source = digest(&[
                        text(&entry["name"]),
                        text(&entry["owedTo"]),
                        text(&entry["amount"]),
                        text(&entry["details"]),
                    ]);
                    let verdict = self
                        .ledger
                        .verdict(kind, path, &source, |id| row_state(g, table, id, None))?;
                    (source, verdict)
                } else if let Some(p) = storage.portraits.get(path) {
                    (p.source.clone(), p.verdict)
                } else {
                    let note = if kind == "hirelings" {
                        "this system has no hirelings.".into()
                    } else {
                        format!(
                            "this system has no shared property of the kind \"{}\".",
                            text(&entry["kind"])
                        )
                    };
                    self.report.skipped.push(format!("{path}: {note}"));
                    counts.skipped += 1;
                    continue;
                };
                let id = match verdict {
                    Edited(id) => {
                        self.ledger.keep(kind, path);
                        counts.skipped += 1;
                        id
                    }
                    Unchanged(id) => {
                        counts.unchanged += 1;
                        id
                    }
                    Fresh | Updatable(_) => {
                        let id = save(g, entry, table, verdict)?;
                        wear(g, job, files, table, id, entry)?;
                        counts.write(matches!(verdict, Updatable(_)));
                        id
                    }
                };
                if !matches!(verdict, Edited(_)) {
                    self.ledger
                        .record(kind, path, id, &source, &state(g, table, id)?);
                }
                if kind == "hirelings" {
                    self.hirelings.insert(path.into(), id);
                }
            }
        }
        Ok(())
    }
}
