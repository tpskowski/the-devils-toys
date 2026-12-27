//! Bound simulation work separately from the game actor. The experimental
//! engine is selected explicitly at startup. Never substitute random faces
//! for an interrupted, failed or unnumbered physical throw.
#[cfg(feature = "native-physics")]
mod rapier;
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};

pub fn selected() -> Result<String> {
    let name = std::env::var("DEVILS_TOYS_DICE_ENGINE").unwrap_or_else(|_| "cannon".to_string());
    check(&name)?;
    Ok(name)
}
fn check(name: &str) -> Result<()> {
    ensure!(
        matches!(name, "cannon" | "rapier"),
        "Use cannon or rapier for DEVILS_TOYS_DICE_ENGINE."
    );
    ensure!(
        name != "rapier" || cfg!(feature = "native-physics"),
        "Rebuild with --features native-physics to use Rapier."
    );
    Ok(())
}
fn run(name: &str, data: &Value, seed: Option<u32>) -> Result<Value> {
    if name == "cannon" {
        return crate::bridge::simulate(data, seed);
    }
    #[cfg(feature = "native-physics")]
    if name == "rapier" {
        return rapier::simulate(data, seed);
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
