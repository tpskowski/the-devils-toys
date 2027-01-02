//! Serialize the game state, SQLite transactions and publication of changes.
//! Slow HTTP bodies never occupy this thread. Bounded mailboxes apply
//! backpressure before another upload or socket can consume unbounded memory.
use crate::{
    auth,
    config::Config,
    exports::Snapshot,
    live::{Departure, Hub, Sender},
};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

use std::cell::RefCell;

/// The application thread owns its connection for the lifetime of the game.
/// Queue broadcasts until the request has completed the transaction.
pub struct Engine {
    pub config: Config,
    pub db: rusqlite::Connection,
    pub events: RefCell<Vec<Value>>,
    pub online: RefCell<BTreeMap<i64, Vec<i64>>>,
    pub audio: crate::game::audio::Timers,
}
impl Engine {
    fn open(config: Config, audio: crate::game::audio::Timers) -> Result<Self> {
        Ok(Self {
            db: crate::migrations::open(&config.paths)?,
            config,
            events: RefCell::default(),
            online: RefCell::default(),
            audio,
        })
    }
}

#[derive(Deserialize, Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Upload {
    pub field: String,
    pub limit: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_fields: Option<usize>,
}
#[derive(Deserialize, Serialize, Debug)]
pub struct Route {
    pub method: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upload: Option<Upload>,
}
#[derive(Default)]
pub struct Output {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
    pub raw: Option<Vec<u8>>,
    pub thumbnail: Option<crate::thumbnails::Job>,
    pub throw: Option<Box<crate::game::Pending>>,
    pub file: Option<String>,
    pub snapshot: Option<Snapshot>,
}

pub enum Task {
    Request(
        Value,
        Option<tempfile::TempPath>,
        oneshot::Sender<Result<Output>>,
    ),
    Campaign(
        Value,
        Box<Result<crate::game::campaign::Job>>,
        oneshot::Sender<Result<Output>>,
    ),
    PreviewTheme(
        Value,
        Result<crate::theme::Prepared>,
        oneshot::Sender<Result<Output>>,
    ),
    Identity(
        Value,
        Option<String>,
        oneshot::Sender<Result<crate::identity::Next>>,
    ),
    Systems(
        Value,
        Box<Result<crate::systems::Prepared>>,
        oneshot::Sender<Result<Output>>,
    ),
    Connect(Uuid, String, Sender, oneshot::Sender<Result<bool>>),
    Check(Uuid),
    PollMaintenance,
    Admission(String, oneshot::Sender<Result<Option<String>>>),
    Message(Uuid, Value),
    Close(Uuid),
    Departure(Departure),
    AutoKeep(crate::game::Alarm),
    AudioExpired {
        room: i64,
        serial: u64,
        valid: bool,
    },
    Account(String, oneshot::Sender<Result<Option<auth::Account>>>),
    Logout(String, oneshot::Sender<Result<axum::response::Response>>),
}
/// Record waiting game operations separately from active jobs. Opt-in
/// diagnostics contain counts only, never room, user or request data.
pub(crate) struct Backlog {
    peak: Option<usize>,
}
impl Backlog {
    pub fn new(config: &Config) -> Self {
        Self {
            peak: (config.settings["DEVILS_TOYS_QUEUE_STATS"] == "1").then_some(0),
        }
    }
    pub fn observe(&mut self, tasks: &mpsc::Receiver<Task>) {
        if let Some(old) = self.peak.as_mut() {
            let waiting = tasks.len();
            if waiting > *old {
                *old = waiting;
                eprintln!("devils_queue_peak={waiting}");
            }
        }
    }
}

#[derive(Clone)]
pub struct App {
    pub tx: mpsc::Sender<Task>,
}
impl App {
    pub async fn start(config: Config) -> Result<(Self, Vec<Route>, std::thread::JoinHandle<()>)> {
        let (tx, mut rx) = mpsc::channel(128);
        let (ready, started) = oneshot::channel();
        let runtime = tokio::runtime::Handle::current();
        let weak = tx.downgrade();
        let worker = std::thread::Builder::new()
            .name("application".into())
            .stack_size(16 * 1024 * 1024)
            .spawn(move || {
                if config.mode == crate::config::Mode::Tables {
                    return crate::editor::run(config, rx, ready);
                }
                let mut registry = crate::registry::Registry::default();
                let timers = crate::game::audio::Timers::new(runtime.clone(), weak.clone());
                let engine = match Engine::open(config.clone(), timers) {
                    Ok(engine) => engine,
                    Err(error) => {
                        let _ = ready.send(Err(error));
                        return;
                    }
                };
                // Presence and visibility can be the first actions after a restart.
                // They must resolve installed rules even before a room has been read.
                let routes = (|| {
                    let r = crate::api::Request {
                        config: &config,
                        db: &engine.db,
                        data: &Value::Null,
                    };
                    registry.systems(&r)?;
                    crate::routes::game(&config)
                })();
                if ready.send(routes).is_err() {
                    return;
                }
                let mut hub = Hub::default();
                let schedule = |delay, task| {
                    let weak = weak.clone();
                    runtime.spawn(async move {
                        tokio::time::sleep(Duration::from_millis(delay)).await;
                        if let Some(sender) = weak.upgrade() {
                            let _ = sender.send(task).await;
                        }
                    });
                };
                schedule(1000, Task::PollMaintenance);
                let mut backlog = Backlog::new(&config);
                while let Some(task) = rx.blocking_recv() {
                    backlog.observe(&rx);
                    let result = process(task, &engine, &mut registry, &mut hub, &schedule);
                    if let Err(err) = result {
                        config.log(
                            "error",
                            "Application task failed",
                            json!({"error":err.to_string()}),
                        );
                    }
                    for alarm in registry.rolls.alarms.drain(..) {
                        schedule(alarm.delay(), Task::AutoKeep(alarm));
                    }
                    for delivery in engine.events.take() {
                        if let Err(error) = hub.publish(&engine.db, &delivery) {
                            config.log(
                                "error",
                                "Room event failed",
                                json!({"error":error.to_string()}),
                            );
                        }
                    }
                }
            })?;
        let routes = started.await??;
        Ok((Self { tx }, routes, worker))
    }
    pub async fn request(&self, data: Value, file: Option<tempfile::TempPath>) -> Result<Output> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(Task::Request(data, file, tx))
            .await
            .map_err(|_| anyhow::anyhow!("Application unavailable"))?;
        rx.await?
    }
}
/// A successful reply, a refusal and a dropped client all end ownership of
/// the incoming file. Remove the staging name before waking the HTTP task.
/// Sending first lets a client observe an already rejected upload on disk.
pub(crate) fn answer_request(
    file: Option<tempfile::TempPath>,
    send: oneshot::Sender<Result<Output>>,
    handle: impl FnOnce() -> Result<Output>,
) {
    if send.is_closed() {
        return;
    }
    let result = handle();
    drop(file);
    let _ = send.send(result);
}

fn process(
    task: Task,
    engine: &Engine,
    registry: &mut crate::registry::Registry,
    hub: &mut Hub,
    schedule: &impl Fn(u64, Task),
) -> Result<()> {
    match task {
        Task::Request(data, file, send) => answer_request(file, send, || {
            if data["preview"] == true || crate::game::supports(&data) {
                *engine.online.borrow_mut() = hub.online();
                crate::game::handle(engine, registry, &data)
            } else if crate::editor::shared(&data) {
                crate::editor::handle(&engine.config, &engine.db, registry, &data)
            } else {
                Err(anyhow::anyhow!("Missing native handler"))
            }
        }),
        Task::Campaign(data, work, send) => {
            if !send.is_closed() {
                let _ = send.send(crate::game::campaign::finish(
                    engine, registry, &data, *work,
                ));
            }
        }
        Task::PreviewTheme(data, prepared, send) => {
            if !send.is_closed() {
                let r = crate::api::Request {
                    config: &engine.config,
                    db: &engine.db,
                    data: &data,
                };
                let _ = send.send(crate::api::finish(crate::theme::stage(
                    &r, registry, prepared,
                )));
            }
        }
        Task::Identity(data, hash, send) => {
            if !send.is_closed() {
                let db = &engine.db;
                let r = crate::api::Request {
                    data: &data,
                    db,
                    config: &engine.config,
                };
                let mut events = Vec::new();
                let result = crate::identity::handle(&r, hash.as_deref(), &mut events);
                let _ = send.send(result);
                for event in events {
                    hub.publish(db, &event)?;
                }
            }
        }
        Task::Systems(data, task, send) => {
            if !send.is_closed() {
                let _ = send.send(crate::systems::handle(engine, registry, &data, *task));
            }
        }
        Task::Connect(id, session, tx, reply) => {
            let _ = reply.send(hub.connect(&engine.db, id, session, tx));
        }
        Task::Check(id) => hub.check(&engine.db, id)?,
        Task::PollMaintenance => {
            schedule(1000, Task::PollMaintenance);
            hub.maintenance(&engine.db)?;
        }
        Task::Admission(session, send) => {
            let _ = send.send(crate::maintenance::blocked(&engine.db, &session));
        }
        Task::Message(id, data) => hub.on_message(engine, registry, id, data)?,
        Task::Close(id) => {
            if let Some(item) = hub.close(engine, registry, id)? {
                schedule(10_000, Task::Departure(item));
            }
        }
        Task::Departure(item) => hub.confirm(engine, registry, item)?,
        Task::AudioExpired {
            room,
            serial,
            valid,
        } => engine.audio.expired(engine, room, serial, valid)?,
        Task::AutoKeep(alarm) => {
            if !alarm.current(&registry.rolls) {
                return Ok(());
            }
            if crate::maintenance::read(&engine.db)?.enabled {
                schedule(1000, Task::AutoKeep(alarm));
                return Ok(());
            }
            *engine.online.borrow_mut() = hub.online();
            crate::game::auto_keep(engine, registry, alarm)?;
        }
        Task::Account(session, send) => {
            if !send.is_closed() {
                let _ = send.send(auth::lookup(&engine.db, &session));
            }
        }
        Task::Logout(session, send) => {
            let db = &engine.db;
            let response = auth::logout(db, &session)?;
            hub.publish(db, &json!({"target":"session","event":session}))?;
            let _ = send.send(Ok(response));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        sync::Arc,
        task::{Context, Wake, Waker},
    };

    // A custom waker observes the exact instant the reply becomes available.
    // Checking only after answer_request returns would miss the race.
    struct Client(PathBuf);
    impl Wake for Client {
        fn wake(self: Arc<Self>) {
            assert!(
                !self.0.try_exists().unwrap(),
                "reply preceded staging cleanup"
            );
        }
    }

    #[test]
    fn remove_incoming_upload_before_waking_http() {
        let temp = tempfile::NamedTempFile::new().unwrap().into_temp_path();
        let path = temp.to_path_buf();
        let (send, receive) = oneshot::channel();
        let mut receive = std::pin::pin!(receive);
        let waker = Waker::from(Arc::new(Client(path.clone())));
        assert!(
            receive
                .as_mut()
                .poll(&mut Context::from_waker(&waker))
                .is_pending()
        );
        answer_request(Some(temp), send, || {
            assert!(path.try_exists().unwrap());
            Err(anyhow::anyhow!("rejected"))
        });
        assert!(receive.try_recv().unwrap().is_err());
        assert!(!path.try_exists().unwrap());
    }

    #[test]
    fn abandoned_upload_is_removed_without_dispatch() {
        let temp = tempfile::NamedTempFile::new().unwrap().into_temp_path();
        let path = temp.to_path_buf();
        let (send, receive) = oneshot::channel();
        drop(receive);
        answer_request(Some(temp), send, || panic!("client disconnected"));
        assert!(!path.try_exists().unwrap());
    }
}
