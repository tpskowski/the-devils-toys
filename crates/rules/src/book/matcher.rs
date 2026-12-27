//! A linear matcher covers the ASCII subset common to the Rust and
//! ECMAScript grammars. Use the ECMAScript RegExp intrinsic for constructs
//! like lookahead, word boundaries on Unicode text, and UTF-16 dot matching.
//! A system supplies only a pattern and a string, never program source.
use super::*;

pub(super) struct Pattern {
    source: String,
    simple: Option<Regex>,
}
impl Pattern {
    pub(super) fn new(source: &str) -> Self {
        let mut chars = source.chars();
        let mut simple = source.is_ascii() && !source.replace("(?:", "(").contains("(?");
        while simple && let Some(c) = chars.next() {
            simple = match c {
                '\\' => matches!(
                    chars.next(),
                    Some(
                        'b' | 'B'
                            | 'd'
                            | 'D'
                            | 'w'
                            | 'W'
                            | 's'
                            | 'S'
                            | '.'
                            | '?'
                            | '('
                            | ')'
                            | '+'
                            | '*'
                            | '|'
                            | '^'
                            | '$'
                            | '\\'
                    )
                ),
                '[' | ']' | '{' | '}' => false,
                _ => true,
            }
        }
        let regex = if simple {
            RegexBuilder::new(source)
                .case_insensitive(true)
                .size_limit(1 << 20)
                .build()
                .ok()
        } else {
            None
        };
        Self {
            source: source.to_owned(),
            simple: regex,
        }
    }
    pub(super) fn matches(&self, text: &str) -> Result<bool> {
        if text.is_ascii()
            && !text.contains('\r')
            && let Some(re) = &self.simple
        {
            return Ok(re.is_match(text));
        }
        expression(&self.source, text)
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn expression(pattern: &str, value: &str) -> Result<bool> {
    use rquickjs::{
        Constructor, Context, Function, Object, Runtime, context::intrinsic, function::This,
    };
    // Register only the regular expression intrinsics, without eval, modules
    // or host callbacks. Limit backtracking independently of wall-clock load.
    let runtime = Runtime::new()?;
    runtime.set_memory_limit(16 << 20);
    runtime.set_max_stack_size(512 << 10);
    let mut budget = 500u32;
    runtime.set_interrupt_handler(Some(Box::new(move || {
        budget = budget.saturating_sub(1);
        budget == 0
    })));
    let context = Context::custom::<(intrinsic::RegExpCompiler, intrinsic::RegExp)>(&runtime)?;
    context
        .with(|ctx| -> rquickjs::Result<bool> {
            let ctor: Constructor = ctx.globals().get("RegExp")?;
            let re: Object = ctor.construct((pattern, "i"))?;
            let test: Function = re.get("test")?;
            test.call((This(re), value))
        })
        .context("Invalid or oversized weapon range expression.")
}

#[cfg(target_arch = "wasm32")]
fn expression(pattern: &str, value: &str) -> Result<bool> {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_name = RegExp)]
        type RegExp;
        #[wasm_bindgen(constructor, catch)]
        fn new(pattern: &str, flags: &str) -> std::result::Result<RegExp, JsValue>;
        #[wasm_bindgen(method)]
        fn test(this: &RegExp, input: &str) -> bool;
    }
    let re = RegExp::new(pattern, "i")
        .map_err(|_| anyhow::anyhow!("Invalid or oversized weapon range expression."))?;
    Ok(re.test(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn javascript_patterns_are_data() {
        assert!(Pattern::new(r"\bblade\b").matches("Blade").unwrap());
        assert!(Pattern::new(r"\bblade\b").matches("éblade").unwrap());
        assert!(!Pattern::new(r"\d").matches("١").unwrap());
        assert!(Pattern::new(r"(?=axe)ax").matches("AXE").unwrap());
        assert!(!Pattern::new(r"^.$").matches("⚔️").unwrap());
        assert!(Pattern::new(r"^..$").matches("🏹").unwrap());
        assert!(Pattern::new(r"^(axe)\1$").matches("axeAXE").unwrap());
        assert!(Pattern::new(r"[").matches("nothing").is_err());
    }
}
