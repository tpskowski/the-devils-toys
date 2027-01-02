//! Isolated syntax parsers receive only input data and pure helpers.
use anyhow::Result;
use rquickjs::{CatchResultExt, Context, Function, Runtime};
use serde_json::Value;

const PARSERS: &str = include_str!(concat!(env!("OUT_DIR"), "/parsers.js"));

fn context() -> Result<Context> {
    let rt = Runtime::new()?;
    rt.set_memory_limit(512 * 1024 * 1024);
    rt.set_max_stack_size(4 * 1024 * 1024);
    Ok(Context::full(&rt)?)
}
pub fn parsers() -> Result<Context> {
    let ctx = context()?;
    ctx.with(|js| -> Result<()> {
        js.eval::<(), _>("globalThis.process={env:{}};")?;
        js.eval::<(), _>(PARSERS)
            .catch(&js)
            .map_err(|e| anyhow::anyhow!("Parser startup failed: {e}"))?;
        Ok(())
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
