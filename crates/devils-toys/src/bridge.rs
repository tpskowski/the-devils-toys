//! Host services used by the transitional, build-time-compiled game handlers.
//! All scripts come from this repository. No dynamic imports, filesystem
//! loader, eval of request data, or shell invocation is exposed.
use crate::{
    config::Config,
    jobs::{Job, Turn},
    store::Store,
};
use anyhow::{Context as _, Result, bail, ensure};
use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use devils_archives::{CheckedZip, Limits, open_file};
use hmac::{Hmac, Mac};
use rquickjs::{
    CatchResultExt, Context, Ctx, Function, IntoJs, Promise, Runtime, TypedArray, Value as JsValue,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    collections::BTreeMap,
    io::{Cursor, Read},
    rc::Rc,
};
use uuid::Uuid;

pub enum Reply {
    Data(Value),
    Bytes(Vec<u8>),
}
pub struct Host {
    pub config: Config,
    pub store: Store,
    pub events: Vec<Value>,
    pub timers: Vec<(u64, u64)>,
    pub online: BTreeMap<i64, Vec<i64>>,
    jobs: Vec<Job>,
}
fn s(arg: &Value) -> Result<&str> {
    arg.as_str().context("Expected string")
}
fn n(arg: &Value) -> Result<u64> {
    arg.as_u64().context("Expected positive integer")
}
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
fn encode(args: &Value) -> Result<Vec<u8>> {
    let text = s(&args[1])?;
    Ok(match s(&args[0])? {
        "utf8" | "utf-8" => text.as_bytes().to_vec(),
        "hex" => hex::decode(text)?,
        "base64" => STANDARD.decode(text)?,
        "base64url" => URL_SAFE_NO_PAD.decode(text)?,
        "latin1" | "ascii" => text.chars().map(|ch| ch as u8).collect(),
        encoding => bail!("Unsupported encoding {encoding}"),
    })
}
fn decode(args: &Value, bytes: &[u8]) -> Result<String> {
    Ok(match s(&args[0])? {
        "utf8" | "utf-8" if args[1] == true => std::str::from_utf8(bytes)?.to_owned(),
        "utf8" | "utf-8" => String::from_utf8_lossy(bytes).into_owned(),
        "hex" => hex::encode(bytes),
        "base64" => STANDARD.encode(bytes),
        "base64url" => URL_SAFE_NO_PAD.encode(bytes),
        "latin1" => bytes.iter().copied().map(char::from).collect(),
        "ascii" => bytes.iter().map(|ch| char::from(ch & 127)).collect(),
        "utf16le" => String::from_utf16_lossy(
            &bytes
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes(*b))
                .collect::<Vec<_>>(),
        ),
        encoding => bail!("Unsupported decoding {encoding}"),
    })
}
fn url_info(args: &Value) -> Result<Value> {
    let text = s(&args[0])?;
    let url = if let Some(base) = args[1].as_str() {
        url::Url::parse(base)?.join(text)?
    } else {
        url::Url::parse(text)?
    };
    Ok(
        json!({"href":url.as_str(),"protocol":format!("{}:",url.scheme()),"hostname":url.host_str().unwrap_or(""),"username":url.username(),"password":url.password().unwrap_or(""),"port":url.port().map(|v|v.to_string()).unwrap_or_default(),"pathname":url.path()}),
    )
}
fn gunzip(bytes: &[u8], max: u64) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::MultiGzDecoder::new(bytes)
        .take(max.saturating_add(1))
        .read_to_end(&mut out)?;
    ensure!(
        out.len() as u64 <= max,
        "Expanded system archive exceeds limit"
    );
    Ok(out)
}
impl Host {
    fn call(&mut self, op: &str, args: &Value, bytes: &[u8]) -> Result<Reply> {
        let config = &self.config;
        let result = match op {
            "config" => (*config.settings).clone(),
            "log" => {
                eprintln!("{}", s(args)?);
                Value::Null
            }
            "event" => {
                config.log(
                    s(&args["level"])?,
                    s(&args["message"])?,
                    args["data"].clone(),
                );
                Value::Null
            }
            "uuid" => json!(Uuid::new_v4().to_string()),
            "bytes" => return Ok(Reply::Bytes(random_bytes(n(args)?.try_into()?)?)),
            "random" => json!(random(n(args)?)?),
            "digest" => {
                return Ok(Reply::Bytes(if let Some(key) = args.as_str() {
                    let mut h = Hmac::<Sha256>::new_from_slice(&STANDARD.decode(key)?)?;
                    h.update(bytes);
                    h.finalize().into_bytes().to_vec()
                } else {
                    Sha256::digest(bytes).to_vec()
                }));
            }
            "defer" => {
                ensure!(self.jobs.len() < 512, "Too many background jobs");
                self.jobs.push(serde_json::from_value(args.clone())?);
                Value::Null
            }
            "encode" => return Ok(Reply::Bytes(encode(args)?)),
            "decode" => json!(decode(args, bytes)?),
            "url" => url_info(args)?,
            "timer" => {
                self.timers
                    .push((n(&args[0])?, args[1].as_u64().unwrap_or(0)));
                Value::Null
            }
            "broadcast" => {
                self.events.push(args.clone());
                Value::Null
            }
            "online" => json!(
                self.online
                    .get(&args.as_i64().context("Missing room")?)
                    .map(Vec::as_slice)
                    .unwrap_or_default()
            ),
            "thumbnail" => {
                crate::images::thumbnail(
                    &config.paths.resolve(s(&args[0])?)?,
                    &config.paths.resolve(s(&args[1])?)?,
                )?;
                Value::Null
            }
            "image" => crate::images::metadata(bytes, n(args)?)?,
            "cleanImage" => return Ok(Reply::Bytes(crate::images::sanitize(bytes, n(args)?)?)),
            "id3" => json!(crate::id3::read(&config.paths.resolve(s(args)?)?)?),
            "fileDigest" => json!(devils_archives::digest(&config.paths.resolve(s(args)?)?)?),
            "gunzip" => return Ok(Reply::Bytes(gunzip(bytes, n(args)?)?)),
            "validateNames" => {
                for name in args.as_array().context("Missing names")? {
                    devils_archives::checked_name(s(name)?)?;
                }
                Value::Null
            }
            "directory" => {
                let archive = open_file(
                    &config.paths.resolve(s(args)?)?,
                    Limits {
                        bytes: config.campaign_limit,
                        entries: config.entry_limit,
                    },
                )?;
                json!(archive.entries().collect::<Vec<_>>())
            }
            "extract" => {
                let mut archive = open_file(
                    &config.paths.resolve(s(&args[0])?)?,
                    Limits {
                        bytes: n(&args[2])?.min(config.campaign_limit),
                        entries: config.entry_limit,
                    },
                )?;
                let target = config.paths.resolve(s(&args[1])?)?;
                ensure!(
                    target.starts_with(config.paths.data("imports")?),
                    "Invalid staging path"
                );
                if target.exists() {
                    std::fs::remove_dir(&target)?;
                }
                archive.extract(&target)?;
                json!(archive.size)
            }
            "unzip" | "repositoryTar" => {
                let files = if op == "repositoryTar" {
                    devils_archives::read_tar_gz(
                        bytes,
                        Limits {
                            entries: 50000,
                            bytes: n(args)?,
                        },
                    )?
                } else {
                    CheckedZip::open(
                        Cursor::new(bytes),
                        Limits {
                            bytes: n(&args[0])?,
                            entries: n(&args[1])?.try_into()?,
                        },
                    )?
                    .into_files()?
                };
                let encoded: BTreeMap<_, _> = files
                    .into_iter()
                    .map(|(name, data)| (name, STANDARD.encode(data)))
                    .collect();
                json!(encoded)
            }
            "dice.random" => devils_rules::dice::parse(s(&args[0])?)?
                .roll(|bound| Ok(random(bound as u64)? as i64))?,
            "dice.randomCustom" => devils_rules::dice::custom(
                s(&args[0])?,
                &args[1],
                args[2].as_i64().context("Roll between 1 and 20 dice.")?,
                |bound| Ok(random(bound as u64)? as i64),
            )?,
            _ if op.starts_with("tables.") || op.starts_with("dice.") || op == "sheet.warnings" => {
                devils_rules::evaluate(op, args)?
            }
            _ if op.starts_with("sql.") => self.store.call(op, args)?,
            _ => return config.paths.io(op, args, bytes),
        };
        Ok(Reply::Data(result))
    }
}

pub struct Engine {
    pub ctx: Context,
    pub host: Rc<RefCell<Host>>,
}
const BOOT: &str = include_str!("../adapter/bootstrap.js");
const GAME: &str = include_str!(concat!(env!("OUT_DIR"), "/game.js"));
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
        // Validators may evaluate deterministic rules (including creation
        // dice), with no access to live random draws, files or the database.
        js.globals().set("pureRules",Function::new(js.clone(),|op:String,args:String|{
            let result=serde_json::from_str(&args).map_err(anyhow::Error::from).and_then(|v|devils_rules::evaluate(&op,&v));
            match result{Ok(value)=>json!({"value":value}),Err(error)=>json!({"error":error.to_string()})}.to_string()
        })?)?;
        js.eval::<(),_>(r#"globalThis.native=(op,args=[])=>{const result=JSON.parse(pureRules(op, JSON.stringify(args)));if(result.error)throw Error(result.error);return result.value}"#)?;
        js.globals().set("utf8Length",Function::new(js.clone(),|value:String|value.len() as u32)?)?;
        js.globals().set(
            "resolveUrl",
            Function::new(js.clone(), |input: String| -> rquickjs::Result<String> {
                url_info(&json!([input]))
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
        false,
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
fn bind<'js>(js: &Ctx<'js>, host: Rc<RefCell<Host>>) -> rquickjs::Result<()> {
    let callback = Function::new(
        js.clone(),
        move |js: Ctx<'js>,
              op: String,
              arguments: String,
              input: Option<TypedArray<'js, u8>>|
              -> rquickjs::Result<JsValue<'js>> {
            let result = (|| -> Result<Reply> {
                let args: Value = serde_json::from_str(&arguments)?;
                // SAFETY: the interpreter is confined to this thread. Host::call never
                // enters this interpreter or retains the slice. The array remains rooted
                // until the call has returned, and no shared buffers are exposed.
                let bytes = match &input {
                    Some(view) => unsafe { view.as_bytes() }.context("Detached byte buffer")?,
                    None => &[],
                };
                host.try_borrow_mut()?.call(&op, &args, bytes)
            })();
            match result {
                Ok(Reply::Data(value)) => json!({"value":value}).to_string().into_js(&js),
                Ok(Reply::Bytes(bytes)) => Ok(TypedArray::<u8>::new(js, bytes)?.into_value()),
                Err(err) => {
                    let code = err
                        .downcast_ref::<std::io::Error>()
                        .map(|e| match e.kind() {
                            std::io::ErrorKind::NotFound => "ENOENT",
                            std::io::ErrorKind::AlreadyExists => "EEXIST",
                            _ => "EIO",
                        });
                    json!({"error":err.to_string(),"code":code})
                        .to_string()
                        .into_js(&js)
                }
            }
        },
    )?;
    js.globals().set("__call", callback)
}
pub fn invoke(ctx: &Context, name: &str, arg: &Value, async_fn: bool) -> Result<Value> {
    ctx.with(|js| {
        let fun: Function = js.globals().get(name)?;
        let input = js.json_parse(arg.to_string())?;
        let result = if async_fn {
            fun.call::<_, Promise>((input,))
                .and_then(|p| p.finish::<String>())
        } else {
            fun.call::<_, String>((input,))
        };
        let output = result
            .catch(&js)
            .map_err(|e| anyhow::anyhow!("{name}: {e}"))?;
        Ok(serde_json::from_str(&output)?)
    })
}
impl Engine {
    pub fn open(config: Config) -> Result<Self> {
        let script = GAME;
        let host = Rc::new(RefCell::new(Host {
            store: Store::open(&config.paths)?,
            config,
            events: Vec::new(),
            timers: Vec::new(),
            online: BTreeMap::new(),
            jobs: Vec::new(),
        }));
        let ctx = context()?;
        ctx.with(|js| -> Result<()> {
            bind(&js, host.clone())?;
            for source in [BOOT, script] {
                js.eval::<(), _>(source)
                    .catch(&js)
                    .map_err(|e| anyhow::anyhow!("Service startup failed: {e}"))?;
            }
            Ok(())
        })?;
        Ok(Self { ctx, host })
    }
    pub fn manifest(&self) -> Result<Value> {
        invoke(&self.ctx, "routeManifest", &Value::Null, false)
    }
    pub fn leave(&self, id: u64, done: bool) -> Result<()> {
        self.ctx.with(|js| -> Result<()> {
            let leave: Function = js.globals().get("leaveRequest")?;
            leave.call::<_, ()>((id, done))?;
            Ok(())
        })
    }
    pub fn step(&self, id: u64, turn: Turn<'_>) -> Result<(Option<Value>, Vec<Job>)> {
        let result = self.ctx.with(|js| -> Result<Option<Value>> {
            let promise = match turn {
                Turn::Start(input) => {
                    let fun: Function = js.globals().get("beginRequest")?;
                    fun.call::<_, Promise>((id, js.json_parse(input.to_string())?))
                }
                Turn::Resume(job) => {
                    let fun: Function = js.globals().get("resumeRequest")?;
                    let (err, data) = match job.value {
                        Ok(Reply::Data(value)) => (None, js.json_parse(value.to_string())?),
                        Ok(Reply::Bytes(bytes)) => {
                            (None, TypedArray::<u8>::new(js.clone(), bytes)?.into_value())
                        }
                        Err(e) => (Some(e.to_string()), JsValue::new_null(js.clone())),
                    };
                    fun.call::<_, Promise>((id, job.id, err, data))
                }
            }
            .catch(&js)
            .map_err(|e| anyhow::anyhow!("Request rejected: {e}"))?;
            match promise.finish::<String>() {
                Err(rquickjs::Error::WouldBlock) => Ok(None),
                other => {
                    let encoded = other
                        .catch(&js)
                        .map_err(|e| anyhow::anyhow!("Handler failed: {e}"))?;
                    Ok(Some(serde_json::from_str(&encoded)?))
                }
            }
        });
        self.leave(id, false)?;
        let mut host = self.host.borrow_mut();
        let jobs = std::mem::take(&mut host.jobs);
        let db = host.store.main()?;
        if !db.is_autocommit() {
            db.execute_batch("ROLLBACK")?;
            bail!("Handler yielded with an incomplete transaction");
        }
        Ok((result?, jobs))
    }
}
