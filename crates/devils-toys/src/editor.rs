//! Native HTTP surface shared between The Devil's Tables and the game.
//! Keep the standalone editor free of room state and game controllers.
mod bundles;
pub(crate) use bundles::custom_json;
mod sets;
pub(crate) use sets::Set;
mod tags;
mod themes;
use crate::{
    api::{self, Request, bad, missing, reject},
    app::{Output, Route, Task, Upload},
    auth::{self, Account},
    config::Config,
    files::asset,
    migrations,
    registry::Registry,
};
use anyhow::{Context, Result};
use devils_rules::tables::{self, Table};
use rusqlite::{Connection, Transaction, TransactionBehavior, params};
use serde_json::{Value, json};
use std::collections::HashSet;
use tags::Vocabulary;
use tokio::sync::{mpsc, oneshot};

pub fn routes() -> Vec<Route> {
    [
        ("GET", "/api/theme-assets/:hash"),
        ("GET", "/api/themes/:id/design/:hash/:compiler"),
        ("GET", "/api/themes"),
        ("GET", "/api/maintenance"),
        ("GET", "/api/status"),
        ("POST", "/api/login"),
        ("POST", "/api/logout"),
        ("GET", "/api/me"),
        ("GET", "/api/table-sets"),
        ("GET", "/api/table-sets/:setId"),
        ("POST", "/api/table-sets"),
        ("PATCH", "/api/table-sets/:setId"),
        ("POST", "/api/table-sets/:setId/duplicate"),
        ("DELETE", "/api/table-sets/:setId"),
        ("GET", "/api/table-templates/sample.csv"),
        ("GET", "/api/table-sets/:setId/tables/:tableId/csv"),
        ("POST", "/api/table-sets/:setId/import-csv"),
        ("GET", "/api/table-export"),
        ("GET", "/api/table-repo-export"),
        ("POST", "/api/table-import"),
        ("GET", "/api/table-sets/:setId/repo-bundle"),
        ("GET", "/api/table-tags"),
        ("POST", "/api/table-tags"),
        ("PATCH", "/api/table-tags/:slug"),
        ("POST", "/api/table-tags/:slug/merge"),
        ("DELETE", "/api/table-tags/:slug"),
        ("GET", "/api/guide"),
    ]
    .into_iter()
    .map(|(method, path)| Route {
        method: method.into(),
        path: path.into(),
        upload: (path.ends_with("/import-csv") || path == "/api/table-import").then_some(Upload {
            field: "file".into(),
            limit: 8 << 20,
            max_fields: None,
        }),
    })
    .collect()
}
pub fn run(
    config: Config,
    mut tasks: mpsc::Receiver<Task>,
    ready: oneshot::Sender<Result<Vec<Route>>>,
) {
    let db = match migrations::open(&config.paths) {
        Ok(db) => db,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    if ready.send(Ok(routes())).is_err() {
        return;
    }
    let mut registry = Registry::default();
    let mut backlog = crate::app::Backlog::new(&config);
    while let Some(task) = tasks.blocking_recv() {
        backlog.observe(&tasks);
        match task {
            Task::Request(data, file, send) => {
                crate::app::answer_request(file, send, || {
                    handle(&config, &db, &mut registry, &data)
                });
            }
            Task::Admission(session, send) => {
                let _ = send.send(crate::maintenance::blocked(&db, &session));
            }
            Task::Account(session, send) if !send.is_closed() => {
                let _ = send.send(auth::lookup(&db, &session));
            }
            Task::Logout(session, send) => {
                let _ = send.send(auth::logout(&db, &session));
            }
            _ => {}
        }
    }
}

/// These routes are also in the game. A player preview must always pass
/// through the room-scoped preview guard before reaching any handler.
pub fn shared(data: &Value) -> bool {
    if data["preview"] == true {
        return false;
    }
    let resource = data["resource"].as_str().unwrap_or_default();
    resource.starts_with("/api/table-sets")
        || resource.starts_with("/api/table-tags")
        || matches!(
            resource,
            "/api/maintenance"
                | "/api/status"
                | "/api/themes"
                | "/api/themes/:id/design/:hash/:compiler"
        )
}
pub fn handle(
    config: &Config,
    db: &Connection,
    registry: &mut Registry,
    data: &Value,
) -> Result<Output> {
    let behavior = if data["method"] == "GET"
        && data["resource"] != "/api/themes/:id/design/:hash/:compiler"
    {
        TransactionBehavior::Deferred
    } else {
        TransactionBehavior::Immediate
    };
    let tx = Transaction::new_unchecked(db, behavior)?;
    let r = Request {
        config,
        db: &tx,
        data,
    };
    let result = dispatch(&r, registry);
    if result.is_ok() {
        tx.commit()?;
    }
    api::finish(result)
}
fn dispatch(r: &Request<'_>, registry: &mut Registry) -> Result<Output> {
    if r.method() != "GET" {
        crate::maintenance::recheck(r)?;
    }
    match r.resource() {
        "/api/maintenance" => return crate::maintenance::status(r),
        "/api/status"
        | "/api/themes"
        | "/api/theme-assets/:hash"
        | "/api/themes/:id/design/:hash/:compiler" => return themes::handle(r, registry),
        "/api/me" => return Ok(Output::ok(json!({"account":r.account()?}))),
        "/api/guide" => {
            r.account()?;
            return Ok(Output::bytes(
                "text/markdown; charset=utf-8",
                asset("devils-tables.md").context("Missing guide")?.to_vec(),
            ));
        }
        _ => {}
    }
    let account = r.account()?;
    let vocab = Vocabulary::read(r.db)?;
    let mut editor = Editor {
        r,
        registry,
        account,
        vocab,
    };
    match (r.method(), r.resource()) {
        ("GET", "/api/table-sets") => editor.list(),
        ("GET", "/api/table-sets/:setId") => editor.detail(),
        ("POST", "/api/table-sets") | ("PATCH", "/api/table-sets/:setId") => editor.save(),
        ("POST", "/api/table-sets/:setId/duplicate") => editor.duplicate(),
        ("DELETE", "/api/table-sets/:setId") => editor.delete(),
        ("GET", "/api/table-templates/sample.csv") => Ok(Output::bytes(
            "text/csv; charset=utf-8",
            include_bytes!(concat!(env!("OUT_DIR"), "/SAMPLE_CSV")).to_vec(),
        )
        .attachment("devils-tables-sample.csv")),
        ("GET", "/api/table-sets/:setId/tables/:tableId/csv") => editor.csv(),
        ("POST", "/api/table-sets/:setId/import-csv") => editor.import_csv(),
        (
            "GET",
            "/api/table-export" | "/api/table-repo-export" | "/api/table-sets/:setId/repo-bundle",
        ) => editor.export(),
        ("POST", "/api/table-import") => editor.import(),
        ("GET", "/api/table-tags") => editor.usage(),
        ("POST", "/api/table-tags") => editor.add_tag(),
        ("PATCH", "/api/table-tags/:slug") => editor.edit_tag(),
        ("POST", "/api/table-tags/:slug/merge") => editor.merge_tag(),
        ("DELETE", "/api/table-tags/:slug") => editor.delete_tag(),
        _ => Err(missing("Not found.")),
    }
}
/// The caller checks the room's role and filters the result using the
/// room's selected books. Editor-level player restrictions don't apply to a
/// seated GM, and rules-table access checks the individual classification.
pub(crate) fn room_summaries(
    r: &Request,
    registry: &mut Registry,
    account: &Account,
) -> Result<Vec<devils_contracts::RollTableSet>> {
    Editor {
        r,
        registry,
        account: account.clone(),
        vocab: Vocabulary::read(r.db)?,
    }
    .summaries(false)
}
pub(crate) fn room_sets(
    r: &Request,
    registry: &mut Registry,
    account: &Account,
    wanted: Option<&str>,
) -> Result<Vec<Set>> {
    let vocab = Vocabulary::read(r.db)?;
    if let Some(num) = wanted.and_then(|s| s.strip_prefix("custom:"))
        && (!num
            .parse::<i64>()
            .is_ok_and(|id| id > 0 && id.to_string() == num)
            || !r.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM table_sets WHERE id=?)",
                [num],
                |row| row.get::<_, bool>(0),
            )?)
    {
        return Ok(Vec::new());
    }
    Editor {
        r,
        registry,
        account: account.clone(),
        vocab,
    }
    .sets(wanted, true)
}
struct Editor<'a> {
    r: &'a Request<'a>,
    registry: &'a mut Registry,
    account: Account,
    vocab: Vocabulary,
}
impl Editor<'_> {
    fn player(&self) -> bool {
        self.account.role == devils_contracts::AccountRole::Player
    }
    fn edit(&self) -> Result<()> {
        if self.player() {
            return Err(reject(403, "Only a GM can manage table sets."));
        }
        Ok(())
    }
    fn admin(&self) -> Result<()> {
        if self.account.role != devils_contracts::AccountRole::Admin {
            return Err(reject(403, "Only an admin can do this."));
        }
        Ok(())
    }
}
