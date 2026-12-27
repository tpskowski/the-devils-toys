//! Narrow, synchronous editor boundary. Transfer a whole document or edit,
//! never cross the boundary for every row or keystroke in a form field.
use super::*;
use wasm_bindgen::prelude::*;

fn json(value: &impl Serialize) -> Result<String, String> {
    serde_json::to_string(value).map_err(|e| e.to_string())
}
fn table(text: &str) -> Result<Table, String> {
    serde_json::from_str(text).map_err(|e| e.to_string())
}
#[wasm_bindgen(js_name=parseTables)]
pub fn parse_tables(markdown: &str) -> Result<String, String> {
    json(&parse(markdown, &[]))
}
#[wasm_bindgen(js_name=applyTableEdit)]
pub fn apply_table_edit(markdown: &str, id: &str, value: &str) -> Result<String, String> {
    edit(markdown, id, &table(value)?).map_err(|e| e.to_string())
}
#[wasm_bindgen(js_name=appendTable)]
pub fn append_table(markdown: &str, value: &str) -> Result<String, String> {
    Ok(table(value)?.append(markdown, 3))
}
#[wasm_bindgen(js_name=serializeSet)]
pub fn serialize(value: &str, title: Option<String>) -> Result<String, String> {
    let tables: Vec<Table> = serde_json::from_str(value).map_err(|e| e.to_string())?;
    Ok(serialize_set(&tables, title.as_deref()))
}
#[wasm_bindgen(js_name=fromCsv)]
pub fn import(text: &str) -> Result<String, String> {
    json(&csv::from_csv(text))
}
#[wasm_bindgen(js_name=toCsv)]
pub fn export(value: &str) -> Result<String, String> {
    Ok(csv::to_csv(&table(value)?))
}
