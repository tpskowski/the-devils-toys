//! Serialize the game state, SQLite transactions and publication of changes.
//! Slow HTTP bodies never occupy this thread. Bounded mailboxes apply
//! backpressure before another upload or socket can consume unbounded memory.
use crate::{
    auth,
    bridge::{Engine, invoke},
    config::Config,
    exports::{Export, Snapshot},
    live::{Departure, Hub, Sender},
};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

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
#[derive(Deserialize, Default)]
pub struct Output {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
    pub bytes: Option<String>,
    #[serde(skip)]
    pub raw: Option<Vec<u8>>,
    #[serde(skip)]
    pub thumbnail: Option<crate::thumbnails::Job>,
    #[serde(skip)]
    pub throw: Option<Box<crate::game::Pending>>,
    pub file: Option<String>,
    pub export: Option<Export>,
    #[serde(skip)]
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
    Message(Uuid, Value),
    Close(Uuid),
    Departure(Departure),
    Timer(u64),
    AutoKeep(crate::game::Alarm),
    Resume(crate::jobs::Completed),
    Logout(String, oneshot::Sender<Result<axum::response::Response>>),
}
#[derive(Clone)]
pub struct App {
    pub tx: mpsc::Sender<Task>,
}
impl App {
    pub async fn start(config: Config) -> Result<(Self, Vec<Route>)> {
        let (tx, mut rx) = mpsc::channel(128);
        let (ready, started) = oneshot::channel();
        let runtime = tokio::runtime::Handle::current();
        let weak = tx.downgrade();
        std::thread::Builder::new()
            .name("application".into())
            .stack_size(16 * 1024 * 1024)
            .spawn(move || {
                if config.mode == crate::config::Mode::Tables {
                    return crate::editor::run(config, rx, ready);
                }
                let mut registry = crate::registry::Registry::default();
                let engine = match Engine::open(config.clone()) {
                    Ok(engine) => engine,
                    Err(error) => {
                        let _ = ready.send(Err(error));
                        return;
                    }
                };
                let routes = engine
                    .manifest()
                    .and_then(|v| Ok(serde_json::from_value::<Vec<Route>>(v)?));
                if ready.send(routes).is_err() {
                    return;
                }
                let mut hub = Hub::default();
                let mut scheduler = crate::jobs::Scheduler::new(runtime.clone(), weak.clone());
                let schedule = |delay, task| {
                    let weak = weak.clone();
                    runtime.spawn(async move {
                        tokio::time::sleep(Duration::from_millis(delay)).await;
                        if let Some(sender) = weak.upgrade() {
                            let _ = sender.send(task).await;
                        }
                    });
                };
                while let Some(task) = rx.blocking_recv() {
                    let result = process(
                        task,
                        &engine,
                        &mut scheduler,
                        &mut registry,
                        &mut hub,
                        &schedule,
                    );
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
                    let mut host = engine.host.borrow_mut();
                    for (id, delay) in host.timers.drain(..) {
                        schedule(delay, Task::Timer(id));
                    }
                    for delivery in std::mem::take(&mut host.events) {
                        if let Ok(db) = host.store.main()
                            && let Err(error) = hub.publish(db, &delivery)
                        {
                            config.log(
                                "error",
                                "Room event failed",
                                json!({"error":error.to_string()}),
                            );
                        }
                    }
                }
            })?;
        let mut routes = started.await??;
        // Theme preview wraps the upload middleware to translate its errors.
        if let Some(route) = routes
            .iter_mut()
            .find(|r| r.path == "/api/management/themes/preview")
        {
            route.upload = Some(Upload {
                field: "bundle".into(),
                limit: 8 * 1024 * 1024,
                max_fields: Some(0),
            });
        }
        Ok((Self { tx }, routes))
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
fn process(
    task: Task,
    engine: &Engine,
    scheduler: &mut crate::jobs::Scheduler,
    registry: &mut crate::registry::Registry,
    hub: &mut Hub,
    schedule: &impl Fn(u64, Task),
) -> Result<()> {
    match task {
        Task::Request(data, file, send) => {
            if send.is_closed() {
                return Ok(());
            }
            if crate::game::supports(&data) {
                engine.host.borrow_mut().online = hub.online();
                let _ = send.send(crate::game::handle(engine, registry, &data));
                return Ok(());
            }
            if crate::editor::shared(&data) {
                let host = engine.host.borrow();
                let _ = send.send(crate::editor::handle(
                    &host.config,
                    host.store.main()?,
                    registry,
                    &data,
                ));
                return Ok(());
            }
            engine.host.borrow_mut().online = hub.online();
            scheduler.start(engine, &data, file, send);
        }
        Task::Campaign(data, work, send) => {
            if !send.is_closed() {
                let _ = send.send(crate::game::campaign::finish(
                    engine, registry, &data, *work,
                ));
            }
        }
        Task::PreviewTheme(data, prepared, send) => {
            if !send.is_closed() {
                let host = engine.host.borrow();
                let r = crate::api::Request {
                    config: &host.config,
                    db: host.store.main()?,
                    data: &data,
                };
                let _ = send.send(crate::api::finish(crate::theme::stage(
                    &r, registry, prepared,
                )));
            }
        }
        Task::Identity(data, hash, send) => {
            if !send.is_closed() {
                let host = engine.host.borrow();
                let db = host.store.main()?;
                let r = crate::api::Request {
                    data: &data,
                    db,
                    config: &host.config,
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
        Task::Resume(value) => {
            engine.host.borrow_mut().online = hub.online();
            scheduler.resume(engine, value);
        }
        Task::Connect(id, session, tx, reply) => {
            let _ = reply.send(hub.connect(engine.host.borrow().store.main()?, id, session, tx));
        }
        Task::Check(id) => hub.check(engine.host.borrow().store.main()?, id)?,
        Task::Message(id, data) => hub.on_message(engine, id, data)?,
        Task::Close(id) => {
            if let Some(item) = hub.close(engine, id)? {
                schedule(10_000, Task::Departure(item));
            }
        }
        Task::Departure(item) => hub.confirm(engine, item)?,
        Task::AutoKeep(alarm) => {
            engine.host.borrow_mut().online = hub.online();
            crate::game::auto_keep(engine, registry, alarm)?;
        }
        Task::Timer(id) => {
            engine.host.borrow_mut().online = hub.online();
            invoke(&engine.ctx, "fireTimer", &json!(id), true)?;
        }
        Task::Logout(session, send) => {
            let host = engine.host.borrow();
            let db = host.store.main()?;
            let response = auth::logout(db, &session)?;
            hub.publish(db, &json!({"target":"session","event":session}))?;
            let _ = send.send(Ok(response));
        }
    }
    Ok(())
}
