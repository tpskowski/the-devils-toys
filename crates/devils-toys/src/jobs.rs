//! The game actor owns SQLite, the event stream and the handler stack. CPU
//! workers and HTTP clients receive data, never a DB handle or JS value.
//! After each await, the actor rechecks the session before a handler can write.
use crate::{
    app::{Output, Task},
    auth,
    bridge::{Engine, Reply},
    download::Transport,
    exports::Snapshot,
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};
use tokio::{
    runtime::Handle,
    sync::{Semaphore, mpsc, oneshot},
};

#[derive(serde::Deserialize)]
pub struct Job(u64, String, Value);
pub struct Completed {
    pub request: u64,
    pub id: u64,
    pub value: Result<Reply>,
}
pub enum Turn<'a> {
    Start(&'a Value),
    Resume(Completed),
}
struct Pending {
    session: String,
    account: Option<auth::Account>,
    _file: Option<tempfile::TempPath>,
    send: oneshot::Sender<Result<Output>>,
    waiting: usize,
}

struct Workers {
    network: Arc<Semaphore>,
    passwords: Arc<Semaphore>,
    simulations: Arc<Semaphore>,
    transport: std::sync::OnceLock<Transport>,
}
impl Workers {
    async fn execute(&self, kind: String, data: Value) -> Result<Reply> {
        match kind.as_str() {
            "download" => {
                let _permit = self.network.acquire().await?;
                if self.transport.get().is_none() {
                    let _ = self.transport.set(Transport::new()?);
                }
                let client = self.transport.get().context("No network transport")?;
                Ok(Reply::Bytes(
                    client.get(serde_json::from_value(data)?).await?,
                ))
            }
            "simulate" => {
                let permit = self.simulations.clone().acquire_owned().await?;
                tokio::task::spawn_blocking(move || {
                    let _permit = permit;
                    crate::physics::simulate(&data).map(Reply::Data)
                })
                .await?
            }
            "hash" | "verify" => {
                let permit = self.passwords.clone().acquire_owned().await?;
                tokio::task::spawn_blocking(move || {
                    let _permit = permit;
                    let text = data[0].as_str().context("Expected password")?;
                    Ok(Reply::Data(if kind == "hash" {
                        let cost = data[1].as_u64().context("Expected cost")?.try_into()?;
                        json!(bcrypt::hash(text, cost)?)
                    } else {
                        let hash = data[1].as_str().context("Expected password hash")?;
                        json!(bcrypt::verify(text, hash)?)
                    }))
                })
                .await?
            }
            _ => bail!("Unknown background operation"),
        }
    }
}
pub struct Scheduler {
    next: u64,
    pending: HashMap<u64, Pending>,
    workers: Arc<Workers>,
    runtime: Handle,
    sender: mpsc::WeakSender<Task>,
}
impl Scheduler {
    pub fn new(runtime: Handle, sender: mpsc::WeakSender<Task>) -> Self {
        Self {
            next: 0,
            pending: HashMap::new(),
            runtime,
            sender,
            workers: Arc::new(Workers {
                network: Arc::new(Semaphore::new(4)),
                passwords: Arc::new(Semaphore::new(2)),
                simulations: Arc::new(Semaphore::new(2)),
                transport: std::sync::OnceLock::new(),
            }),
        }
    }
    pub fn start(
        &mut self,
        engine: &Engine,
        data: &Value,
        file: Option<tempfile::TempPath>,
        send: oneshot::Sender<Result<Output>>,
    ) {
        if self.pending.len() >= 128 {
            let _ = send.send(Ok(Output::json(
                503,
                json!({"error":"Server busy. Please try again."}),
            )));
            return;
        }
        self.next += 1;
        let pending = Pending {
            send,
            _file: file,
            waiting: 0,
            session: data["session"].as_str().unwrap_or_default().to_owned(),
            account: None,
        };
        self.advance(engine, self.next, pending, Turn::Start(data));
    }
    pub fn resume(&mut self, engine: &Engine, value: Completed) {
        let id = value.request;
        // A failed Promise.all can abandon the remaining work.
        let Some(mut pending) = self.pending.remove(&id) else {
            return;
        };
        pending.waiting -= 1;
        self.advance(engine, id, pending, Turn::Resume(value));
    }
    fn advance(&mut self, engine: &Engine, id: u64, mut pending: Pending, turn: Turn<'_>) {
        let result = (|| -> Result<Option<Output>> {
            if pending.send.is_closed() {
                return Ok(Some(Output::empty(499)));
            }
            let start = matches!(turn, Turn::Start(_));
            if !start && pending.account.is_some() {
                let user = auth::lookup(engine.host.borrow().store.main()?, &pending.session)?;
                if user != pending.account {
                    return Ok(Some(Output::json(
                        401,
                        json!({"error":"Sign in required."}),
                    )));
                }
            }
            let (result, jobs) = engine.step(id, turn)?;
            if let Some(response) = result {
                let mut output: Output = serde_json::from_value(response)?;
                if let Some(export) = output.export.take() {
                    let host = engine.host.borrow();
                    output.snapshot = Some(Snapshot::pin(
                        &host.config,
                        host.store.main()?,
                        export,
                        &pending.session,
                    )?);
                }
                return Ok(Some(output));
            }
            if start {
                pending.account =
                    auth::lookup(engine.host.borrow().store.main()?, &pending.session)?;
            }
            pending.waiting += jobs.len();
            ensure!(
                pending.waiting > 0,
                "Handler suspended without a registered job"
            );
            for Job(job, kind, data) in jobs {
                let pool = self.workers.clone();
                let weak = self.sender.clone();
                self.runtime.spawn(async move {
                    let value = pool.execute(kind, data).await;
                    if let Some(tx) = weak.upgrade() {
                        let _ = tx
                            .send(Task::Resume(Completed {
                                request: id,
                                id: job,
                                value,
                            }))
                            .await;
                    }
                });
            }
            Ok(None)
        })();
        let result = match result {
            Ok(None) => {
                self.pending.insert(id, pending);
                return;
            }
            Ok(Some(output)) => Ok(output),
            Err(error) => {
                engine.host.borrow_mut().events.clear();
                Err(error)
            }
        };
        let _ = engine.leave(id, true);
        let _ = pending.send.send(result);
    }
}
