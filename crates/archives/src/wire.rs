//! Campaigns use JavaScript JSON text in both exported files and import
//! digests. Preserve insertion order except for array-index property names,
//! and render numbers using ECMAScript's shortest-round-trip representation.
use serde_json::Value;

fn index(key: &str) -> u32 {
    if key.as_bytes().first().is_some_and(u8::is_ascii_digit)
        && (key.len() == 1 || !key.starts_with('0'))
    {
        key.parse().unwrap_or(u32::MAX)
    } else {
        u32::MAX
    }
}
fn line(buffer: &mut String, level: Option<usize>) {
    if let Some(n) = level {
        buffer.push('\n');
        for _ in 0..n {
            buffer.push_str("  ")
        }
    }
}
fn write(buffer: &mut String, v: &Value, level: Option<usize>) {
    let next = level.map(|n| n + 1);
    match v {
        Value::Array(a) => {
            buffer.push('[');
            for (i, item) in a.iter().enumerate() {
                if i > 0 {
                    buffer.push(',')
                }
                line(buffer, next);
                write(buffer, item, next);
            }
            if !a.is_empty() {
                line(buffer, level)
            }
            buffer.push(']')
        }
        Value::Object(o) => {
            buffer.push('{');
            let mut keys = o.iter().collect::<Vec<_>>();
            if keys.iter().any(|(k, _)| index(k) != u32::MAX) {
                keys.sort_by_key(|(k, _)| index(k))
            }
            for (i, (key, item)) in keys.into_iter().enumerate() {
                if i > 0 {
                    buffer.push(',')
                }
                line(buffer, next);
                buffer.push_str(&serde_json::to_string(key).expect("serializable string"));
                buffer.push_str(if level.is_some() { ": " } else { ":" });
                write(buffer, item, next);
            }
            if !o.is_empty() {
                line(buffer, level)
            }
            buffer.push('}')
        }
        Value::Number(n) => {
            buffer.push_str(ryu_js::Buffer::new().format(n.as_f64().expect("JSON number")))
        }
        Value::Bool(true) => buffer.push_str("true"),
        Value::Bool(false) => buffer.push_str("false"),
        Value::Null => buffer.push_str("null"),
        Value::String(s) => {
            buffer.push_str(&serde_json::to_string(s).expect("serializable string"))
        }
    }
}
pub fn compact(v: &Value) -> String {
    let mut out = String::new();
    write(&mut out, v, None);
    out
}
pub fn pretty(v: &Value) -> String {
    let mut out = String::new();
    write(&mut out, v, Some(0));
    out.push('\n');
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn insertion_order_and_index_properties() {
        let v:Value=serde_json::from_str(r#"{"z":[],"4294967295":false,"25":-0.0,"a":null,"3":1.0,"01":{"c":1e-7,"b":1e-6},"+1":"\t😃"}"#).unwrap();
        assert_eq!(
            compact(&v),
            r#"{"3":1,"25":0,"z":[],"4294967295":false,"a":null,"01":{"c":1e-7,"b":0.000001},"+1":"\t😃"}"#
        );
        assert_eq!(
            pretty(&serde_json::json!([{}, 1e21, 1e20])),
            "[\n  {},\n  1e+21,\n  100000000000000000000\n]\n"
        );
    }
}
