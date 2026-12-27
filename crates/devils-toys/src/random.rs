use anyhow::{Result, ensure};
pub fn random(bound: u64) -> Result<u64> {
    ensure!(bound > 0, "Invalid random range");
    let threshold = bound.wrapping_neg() % bound;
    loop {
        let value = getrandom::u64().map_err(|_| anyhow::anyhow!("Random source failed"))?;
        if value >= threshold {
            return Ok(value % bound);
        }
    }
}
pub fn random_bytes(count: usize) -> Result<Vec<u8>> {
    ensure!(count <= 1024 * 1024, "Random byte limit exceeded");
    let mut out = vec![0; count];
    getrandom::fill(&mut out).map_err(|_| anyhow::anyhow!("Random source failed"))?;
    Ok(out)
}
