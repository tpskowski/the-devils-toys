//! Stable draft-07 projections for editors and repository CI. Runtime-only
//! constraints (trimming, cross-field checks) stay in the native reader.
use super::{Check, Shape, documents};
use serde_json::{Value, json};
const DRAFT: &str = "http://json-schema.org/draft-07/schema#";

pub fn published() -> Value {
    let docs = documents();
    // The v2 description is part of an already published, byte-stable file.
    let mut system = json!({
        "$schema":DRAFT,
        "$id":"https://raw.githubusercontent.com/tpskowski/the-devils-toys/main/schema/devilsystem-2.schema.json",
        "title":"The Devil's Toys game system",
        "description":"The contents of a system repository's system.json. Generated from the Zod schema the server validates an install with; do not edit by hand."
    });
    system
        .as_object_mut()
        .unwrap()
        .extend(project(&docs["system"]).as_object().unwrap().clone());
    let mut theme = project(&docs["theme"]);
    theme["$schema"] = json!(DRAFT);
    theme["anyOf"] = json!([{"required":["room"]},{"required":["dice"]}]);
    let mut listing = project(&docs["listing"]);
    listing["$schema"] = json!(DRAFT);
    json!({"devilsystem-2.schema.json":system,"theme.schema.json":theme,"theme-listing.schema.json":listing})
}

fn project(s: &Shape) -> Value {
    use Shape::*;
    match s {
        Semantic { inner, .. } => project(inner),
        Boolean => json!({"type":"boolean"}),
        Enum { values } => json!({"type":"string","enum":values}),
        Literal { value } => {
            let kind = match value {
                Value::String(_) => "string",
                Value::Bool(_) => "boolean",
                Value::Number(_) => "number",
                _ => panic!("unsupported literal"),
            };
            json!({"type":kind,"const":value})
        }
        String { checks } | Number { checks } => {
            let mut out = json!({"type":if matches!(s,String{..}){"string"}else{"number"}});
            for check in checks {
                match check {
                    Check::Trim | Check::Finite => (),
                    Check::Int => out["type"] = json!("integer"),
                    Check::Url => out["format"] = json!("uri"),
                    Check::Uuid => out["format"] = json!("uuid"),
                    Check::Regex { source, .. } => out["pattern"] = json!(source),
                    Check::Length { value } => {
                        out["minLength"] = json!(value);
                        out["maxLength"] = json!(value);
                    }
                    Check::Min {
                        value, inclusive, ..
                    }
                    | Check::Max { value, inclusive } => {
                        let key = match (matches!(check, Check::Min { .. }), inclusive) {
                            (true, None) => "minLength",
                            (false, None) => "maxLength",
                            (true, Some(true)) => "minimum",
                            (false, Some(true)) => "maximum",
                            (true, Some(false)) => "exclusiveMinimum",
                            (false, Some(false)) => "exclusiveMaximum",
                        };
                        out[key] = if value.fract() == 0. {
                            json!(*value as i64)
                        } else {
                            json!(value)
                        };
                    }
                }
            }
            out
        }
        Object { fields, .. } => {
            let mut props = json!({});
            let mut required = vec![];
            for (name, shape) in fields {
                props[name] = if let Optional { inner } = shape {
                    project(inner)
                } else {
                    required.push(name);
                    project(shape)
                };
            }
            let mut out = json!({"type":"object","properties":props});
            if !required.is_empty() {
                out["required"] = json!(required);
            }
            out["additionalProperties"] = json!(false);
            out
        }
        Record { key, value } => {
            let mut out = json!({"type":"object","additionalProperties":project(value)});
            let mut names = project(key);
            let fields = names.as_object_mut().unwrap();
            fields.shift_remove("type");
            if !fields.is_empty() {
                out["propertyNames"] = names;
            }
            out
        }
        Array {
            inner,
            min,
            max,
            exact,
            deck: false,
        } => {
            let mut out = json!({"type":"array","items":project(inner)});
            if let Some(n) = min.or(*exact) {
                out["minItems"] = json!(n);
            }
            if let Some(n) = max.or(*exact) {
                out["maxItems"] = json!(n);
            }
            out
        }
        Tuple { items } => {
            json!({"type":"array","minItems":items.len(),"maxItems":items.len(),"items":items.iter().map(project).collect::<Vec<_>>()})
        }
        Optional { inner } => json!({"anyOf":[{"not":{}},project(inner)]}),
        DiscriminatedUnion { options, .. } => {
            json!({"anyOf":options.iter().map(|(_,s)|project(s)).collect::<Vec<_>>()})
        }
        Union { options } => {
            let variants: Vec<_> = options.iter().map(project).collect();
            // Publish literal numbers as an enum. Only unconstrained scalar
            // alternatives collapse into a type list in the existing files.
            if variants.iter().all(|v| v["const"].is_number()) {
                json!({"type":"number","enum":variants.iter().map(|v|&v["const"]).collect::<Vec<_>>()})
            } else if options.iter().all(|s| match s {
                Shape::Boolean => true,
                Shape::String { checks } | Shape::Number { checks } => checks.is_empty(),
                _ => false,
            }) {
                json!({"type":variants.iter().map(|v|&v["type"]).collect::<Vec<_>>()})
            } else {
                json!({"anyOf":variants})
            }
        }
        _ => panic!("unpublished request or table type in public schema"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_files_match_native_contracts() {
        let schemas = published();
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../schema");
        for name in [
            "devilsystem-2.schema.json",
            "theme.schema.json",
            "theme-listing.schema.json",
        ] {
            let published = std::fs::read_to_string(root.join(name)).unwrap();
            let generated = serde_json::to_string_pretty(&schemas[name]).unwrap() + "\n";
            assert!(
                published == generated,
                "{name} differs from the Rust contracts"
            );
        }
    }
}
