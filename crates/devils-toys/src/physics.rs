//! Physical rolls always use the native tray. A failed simulation must
//! never substitute random faces or start a second engine.
mod tray;
use anyhow::{Result, ensure};
use serde_json::{Value, json};

pub fn validate_config() -> Result<()> {
    if let Some(engine) = std::env::var_os("DEVILS_TOYS_DICE_ENGINE") {
        ensure!(
            engine == "native",
            "Only native dice are supported. Remove DEVILS_TOYS_DICE_ENGINE."
        );
    }
    Ok(())
}

pub fn simulate(data: &Value) -> Result<Value> {
    tray::simulate(data, None)
}
/// Stdin fixture runner only. No seed parameter is accepted by either HTTP server.
pub fn fixtures(name: &str) -> Result<()> {
    use std::io::{BufRead, Write};
    ensure!(name == "native", "Only native dice are supported.");
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let v: Value = serde_json::from_str(&line?)?;
        let seed = v["seed"].as_u64().map(u32::try_from).transpose()?;
        let clock = std::time::Instant::now();
        let result = tray::simulate(&v, seed);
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

/// Two dedicated workers keep CPU-bound simulation off the game actor.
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
