//! Ordered input contracts for the game, installed documents and draft-07 publication.
//! Field and check order determine normalization and the first reported error.
use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
mod documents;
mod publish;
pub use publish::published;
mod requests;
pub use documents::documents;
pub use requests::requests;

fn serialize_regex<S: serde::Serializer>(re: &Regex, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(re.as_str())
}
#[derive(Serialize)]
#[serde(tag = "type")]
pub enum Shape {
    Tuple {
        items: Vec<Shape>,
    },
    Semantic {
        rule: Constraint,
        inner: Box<Shape>,
    },
    Unknown,
    Boolean,
    String {
        checks: Vec<Check>,
    },
    Number {
        checks: Vec<Check>,
    },
    Literal {
        value: Value,
    },
    Enum {
        values: Vec<String>,
    },
    Object {
        fields: Vec<(String, Shape)>,
        strict: bool,
    },
    Record {
        key: Box<Shape>,
        value: Box<Shape>,
    },
    Array {
        inner: Box<Shape>,
        #[serde(skip_serializing_if = "Option::is_none")]
        min: Option<usize>,
        #[serde(skip_serializing_if = "Option::is_none")]
        max: Option<usize>,
        #[serde(skip_serializing_if = "Option::is_none")]
        exact: Option<usize>,
        deck: bool,
    },
    DiscriminatedUnion {
        key: String,
        options: Vec<(String, Shape)>,
    },
    Union {
        options: Vec<Shape>,
    },
    Optional {
        inner: Box<Shape>,
    },
    Nullable {
        inner: Box<Shape>,
    },
    Default {
        inner: Box<Shape>,
        value: Value,
    },
    Catch {
        inner: Box<Shape>,
    },
    Effects {
        name: Refinement,
        inner: Box<Shape>,
    },
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Check {
    Min {
        value: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        inclusive: Option<bool>,
    },
    Max {
        value: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        inclusive: Option<bool>,
    },
    Length {
        value: usize,
    },
    Int,
    Trim,
    Finite,
    Uuid,
    Url,
    Regex {
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(serialize_with = "serialize_regex")]
        pattern: Regex,
        #[serde(skip)]
        source: &'static str,
    },
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Refinement {
    Nonempty,
    Edit,
    Attributes,
    CharacterSheet,
    LinkedSheet,
    GroupState,
    GroupSheet,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Constraint {
    StoredRows,
    RetiredTheme,
    UniqueIds,
    RequiredRule,
    CustomDie,
    Unique,
    Creation,
    Column,
    Position,
    Table,
    Choose,
    Advancement,
    DieSides,
    Borrowed,
    Bounds,
    Roll,
    Combat,
    Dialog,
    ManeuverTable,
    TierThreshold,
    ResultCoverage,
    ResultBounds,
    ModifierLimits,
    Ascending,
    Agility,
    Context,
    Language,
}

fn named(fields: Vec<(&str, Shape)>) -> Vec<(String, Shape)> {
    fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()
}
fn strict(fields: Vec<(&str, Shape)>) -> Shape {
    Shape::Object {
        fields: named(fields),
        strict: true,
    }
}
fn strip(fields: Vec<(&str, Shape)>) -> Shape {
    Shape::Object {
        fields: named(fields),
        strict: false,
    }
}
fn tagged(key: &str, options: Vec<(&str, Shape)>) -> Shape {
    Shape::DiscriminatedUnion {
        key: key.into(),
        options: named(options),
    }
}
fn union(options: Vec<Shape>) -> Shape {
    Shape::Union { options }
}
fn tuple(items: Vec<Shape>) -> Shape {
    Shape::Tuple { items }
}
fn record(key: Shape, value: Shape) -> Shape {
    Shape::Record {
        key: key.into(),
        value: value.into(),
    }
}
fn choices(values: &[&str]) -> Shape {
    Shape::Enum {
        values: values.iter().map(|s| (*s).into()).collect(),
    }
}
fn literal(value: impl Into<Value>) -> Shape {
    Shape::Literal {
        value: value.into(),
    }
}
fn optional(s: Shape) -> Shape {
    Shape::Optional { inner: s.into() }
}
fn nullable(s: Shape) -> Shape {
    Shape::Nullable { inner: s.into() }
}
fn fallback_null(s: Shape) -> Shape {
    Shape::Catch { inner: s.into() }
}
fn default(s: Shape, value: Value) -> Shape {
    Shape::Default {
        inner: s.into(),
        value,
    }
}
fn refine(name: Refinement, s: Shape) -> Shape {
    Shape::Effects {
        name,
        inner: s.into(),
    }
}
fn constrain(rule: Constraint, s: Shape) -> Shape {
    Shape::Semantic {
        rule,
        inner: s.into(),
    }
}
fn array(inner: Shape, min: Option<usize>, max: Option<usize>) -> Shape {
    Shape::Array {
        inner: inner.into(),
        min,
        max,
        exact: None,
        deck: false,
    }
}
fn fixed(inner: Shape, n: usize) -> Shape {
    Shape::Array {
        inner: inner.into(),
        min: None,
        max: None,
        exact: Some(n),
        deck: false,
    }
}
fn deck(inner: Shape, min: Option<usize>) -> Shape {
    Shape::Array {
        inner: inner.into(),
        min,
        max: None,
        exact: None,
        deck: true,
    }
}
fn string(checks: Vec<Check>) -> Shape {
    Shape::String { checks }
}
fn number(checks: Vec<Check>) -> Shape {
    Shape::Number { checks }
}
fn text() -> Shape {
    string(vec![])
}
fn nonempty() -> Shape {
    string(vec![min(1)])
}
fn label() -> Shape {
    string(vec![Check::Trim, min(1), max(160)])
}
fn uuid() -> Shape {
    string(vec![Check::Uuid])
}
fn positive_integer() -> Shape {
    number(vec![Check::Int, gt(0)])
}
fn nonnegative() -> Shape {
    number(vec![Check::Int, at_least(0)])
}
fn integer(low: i32, high: i32) -> Shape {
    number(vec![Check::Int, at_least(low), at_most(high)])
}
fn min(n: usize) -> Check {
    Check::Min {
        value: n as f64,
        inclusive: None,
        message: None,
    }
}
fn max(n: usize) -> Check {
    Check::Max {
        value: n as f64,
        inclusive: None,
    }
}
fn at_least(n: impl Into<f64>) -> Check {
    Check::Min {
        value: n.into(),
        inclusive: Some(true),
        message: None,
    }
}
fn gt(n: impl Into<f64>) -> Check {
    Check::Min {
        value: n.into(),
        inclusive: Some(false),
        message: None,
    }
}
fn at_most(n: impl Into<f64>) -> Check {
    Check::Max {
        value: n.into(),
        inclusive: Some(true),
    }
}
// Draft-07 uses JavaScript patterns. Keep their original spelling for publication,
// and force ASCII digits for the Rust matcher to preserve JavaScript semantics.
fn pattern(source: &'static str, ignore_case: bool, message: Option<&str>) -> Check {
    let prefix = if ignore_case { "(?i)" } else { "" };
    let expr = source.replace(r"\d", "[0-9]").replace(r"\/", "/");
    Check::Regex {
        pattern: Regex::new(&format!("{prefix}{expr}")).expect("invalid contract pattern"),
        source,
        message: message.map(String::from),
    }
}
fn matches(source: &'static str) -> Check {
    pattern(source, false, None)
}
