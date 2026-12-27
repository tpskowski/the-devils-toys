//! Isolated compatibility code. These contexts receive data and pure
//! helpers only. The legacy dice worker has a separate random source.
use crate::random::random;
use anyhow::{Result, ensure};
use rquickjs::{CatchResultExt, Context, Function, Runtime};
use serde_json::{Value, json};
use std::cell::RefCell;

fn url_info(text: &str) -> Result<Value> {
    let url = url::Url::parse(text)?;
    Ok(
        json!({"href":url.as_str(),"protocol":format!("{}:",url.scheme()),"hostname":url.host_str().unwrap_or(""),"username":url.username(),"password":url.password().unwrap_or(""),"port":url.port().map(|v|v.to_string()).unwrap_or_default(),"pathname":url.path()}),
    )
}
const VALIDATORS: &str = include_str!(concat!(env!("OUT_DIR"), "/validators.js"));
const PHYSICS: &str = include_str!(concat!(env!("OUT_DIR"), "/physics.js"));

fn context() -> Result<Context> {
    let rt = Runtime::new()?;
    rt.set_memory_limit(512 * 1024 * 1024);
    rt.set_max_stack_size(4 * 1024 * 1024);
    Ok(Context::full(&rt)?)
}
pub fn validators() -> Result<Context> {
    let ctx = context()?;
    ctx.with(|js| -> Result<()> {
        // Only the creation checker needs to check its declared dice.
        js.globals().set("validateDice",Function::new(js.clone(),|input:String|{
            devils_rules::dice::parse(&input).and_then(|dice|dice.roll(|_|Ok(1))).err().map(|e|e.to_string())
        })?)?;
        js.globals().set("utf8Length",Function::new(js.clone(),|value:String|value.len() as u32)?)?;
        js.globals().set(
            "resolveUrl",
            Function::new(js.clone(), |input: String| -> rquickjs::Result<String> {
                url_info(&input)
                    .map(|url| url.to_string())
                    .map_err(|_| rquickjs::Error::Unknown)
            })?,
        )?;
        js.eval::<(),_>("globalThis.process={env:{}};globalThis.structuredClone=v=>v===undefined?v:JSON.parse(JSON.stringify(v));")?;
        js.eval::<(), _>(VALIDATORS)
            .catch(&js)
            .map_err(|e| anyhow::anyhow!("Validator startup failed: {e}"))?;
        Ok(())
    })?;
    Ok(ctx)
}
pub fn simulate(data: &Value, seed: Option<u32>) -> Result<Value> {
    // Only retain a successful worker, and only on its own thread.
    thread_local! {static WARM:RefCell<Option<Context>>=const{RefCell::new(None)};}
    let ctx = match WARM.take() {
        Some(ctx) => ctx,
        None => physics()?,
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    ctx.runtime().set_interrupt_handler(Some(Box::new(move || {
        std::time::Instant::now() >= deadline
    })));
    let result = invoke(
        &ctx,
        "simulate",
        &json!({"dice":data["dice"],"fixed":data["fixed"],"seed":seed}),
    );
    ensure!(
        std::time::Instant::now() < deadline,
        "The physical throw timed out. Please roll again."
    );
    if result.is_ok() {
        WARM.set(Some(ctx))
    }
    result
}
fn physics() -> Result<Context> {
    let ctx = context()?;
    ctx.with(|js| {
        js.globals().set(
            "native",
            Function::new(js.clone(), |op: String, bound: u64| {
                if op != "random" {
                    return Err(rquickjs::Error::Unknown);
                }
                random(bound).map_err(|_| rquickjs::Error::Unknown)
            })?,
        )?;
        js.eval::<(), _>(PHYSICS)
            .catch(&js)
            .map_err(|e| anyhow::anyhow!("Physics startup failed: {e}"))
    })?;
    Ok(ctx)
}
pub fn invoke(ctx: &Context, name: &str, arg: &Value) -> Result<Value> {
    ctx.with(|js| {
        let fun: Function = js.globals().get(name)?;
        let input = js.json_parse(arg.to_string())?;
        let result = fun.call::<_, String>((input,));
        let output = result
            .catch(&js)
            .map_err(|e| anyhow::anyhow!("{name}: {e}"))?;
        Ok(serde_json::from_str(&output)?)
    })
}
