//! Bound simulation work separately from the game actor. The experimental
//! host uses the native tray when built in. Never substitute random faces
//! for an interrupted, failed or unnumbered physical throw.
#[cfg(feature = "native-physics")]
mod tray;
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};

pub fn selected() -> Result<String> {
    let default = if cfg!(feature = "native-physics") {
        "native"
    } else {
        "cannon"
    };
    let name = std::env::var("DEVILS_TOYS_DICE_ENGINE").unwrap_or_else(|_| default.to_owned());
    check(&name)?;
    Ok(name)
}
fn check(name: &str) -> Result<()> {
    ensure!(
        matches!(name, "cannon" | "native"),
        "Use native or cannon for DEVILS_TOYS_DICE_ENGINE."
    );
    ensure!(
        name != "native" || cfg!(feature = "native-physics"),
        "Rebuild with --features native-physics to use the native tray."
    );
    Ok(())
}
fn run(name: &str, data: &Value, seed: Option<u32>) -> Result<Value> {
    if name == "cannon" {
        return crate::bridge::simulate(data, seed);
    }
    #[cfg(feature = "native-physics")]
    if name == "native" {
        return tray::simulate(data, seed);
    }
    bail!("Unrecognized dice engine.")
}
pub fn simulate(data: &Value) -> Result<Value> {
    run(&selected()?, data, None)
}
/// Stdin fixture runner only. No seed parameter is accepted by either HTTP server.
pub fn fixtures(name: &str) -> Result<()> {
    use std::io::{BufRead, Write};
    check(name)?;
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let v: Value = serde_json::from_str(&line?)?;
        let seed = v["seed"].as_u64().map(u32::try_from).transpose()?;
        let clock = std::time::Instant::now();
        let result = run(name, &v, seed);
        let ms = clock.elapsed().as_secs_f64() * 1000.;
        let reply = match result {
            Ok(output) => json!({"value":output,"ms":ms}),
            Err(e) => json!({"error":e.to_string(),"ms":ms}),
        };
        serde_json::to_writer(&mut out, &reply)?;
        writeln!(out)?;
        out.flush()?;
    }
    Ok(())
}

/// These two lanes serve native handlers and bundled evaluators alike. Keeping
/// each QuickJS runtime on one thread also bounds retained memory after a burst
/// of concurrent physics, upload, thumbnail and password jobs.
type Work = (Value, tokio::sync::oneshot::Sender<Result<Value>>);
pub async fn prepare(data: Value) -> Result<Value> {
    use std::sync::{Arc, Mutex, OnceLock};
    use tokio::sync::{mpsc, oneshot};
    static QUEUE: OnceLock<mpsc::Sender<Work>> = OnceLock::new();
    let queue = QUEUE.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Work>(32);
        let input = Arc::new(Mutex::new(rx));
        for i in 0..2 {
            let input = input.clone();
            std::thread::Builder::new()
                .name(format!("physics-{i}"))
                .stack_size(8 * 1024 * 1024)
                .spawn(move || {
                    loop {
                        let Some((data, send)) =
                            input.lock().expect("physics queue").blocking_recv()
                        else {
                            break;
                        };
                        if send.is_closed() {
                            continue;
                        }
                        let result =
                            std::panic::catch_unwind(|| simulate(&data)).unwrap_or_else(|_| {
                                Err(anyhow::anyhow!(
                                    "The dice did not settle. Please roll again."
                                ))
                            });
                        let _ = send.send(result);
                    }
                })
                .expect("physics worker");
        }
        tx
    });
    let (send, reply) = oneshot::channel();
    queue
        .send((data, send))
        .await
        .map_err(|_| anyhow::anyhow!("Dice workers are unavailable."))?;
    reply.await?
}
