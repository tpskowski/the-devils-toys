//! Campaign interchange. Preserve the on-disk schema and accept the same
//! declarative format whether the source was the author CLI or a live room.
use super::*;
use devils_archives::wire;
use std::collections::{HashMap, HashSet};
mod export;
mod mentions;

pub(super) fn supports(path: &str) -> bool {
    path == "/api/rooms/:roomId/campaign/export"
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    authorize(g)?;
    export::download(g)
}
fn authorize(g: &Game) -> Result<()> {
    rooms::may_configure(g)?;
    if !g.can_configure(g.room())? {
        return Err(missing("Room not found."));
    }
    Ok(())
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn object(v: &Value) -> Value {
    serde_json::from_str::<Value>(text(v))
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}
fn ext(file: &str) -> &str {
    let last = file.rsplit('/').next().unwrap_or_default();
    if let Some(i) = last.rfind('.').filter(|i| *i > 0 && last != "..") {
        &last[i..]
    } else {
        ""
    }
}
