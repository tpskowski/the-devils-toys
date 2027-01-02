use crate::files::Paths;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Game,
    Tables,
}
impl Mode {
    pub fn default_port(self) -> u16 {
        if self == Self::Tables { 4100 } else { 4000 }
    }
    pub fn client(self) -> &'static str {
        if self == Self::Tables {
            "tables-client/dist"
        } else {
            "client/dist"
        }
    }
}

#[derive(Clone)]
pub struct Config {
    pub mode: Mode,
    pub explicit_data_dir: bool,
    pub paths: Paths,
    pub host: String,
    pub port: u16,
    pub settings: Arc<Value>,
    pub entry_limit: usize,
    pub campaign_limit: u64,
    log_level: u8,
}
fn level(name: &str) -> u8 {
    match name {
        "debug" => 0,
        "warn" => 2,
        "error" => 3,
        _ => 1,
    }
}
fn setting<T: std::str::FromStr>(name: &str, default: T) -> Result<T> {
    match env::var(name) {
        Ok(v) => v.parse().ok().with_context(|| format!("Invalid {name}")),
        Err(_) => Ok(default),
    }
}
impl Config {
    pub fn load(
        mode: Mode,
        root: Option<PathBuf>,
        port: Option<u16>,
        host: Option<String>,
    ) -> Result<Self> {
        let explicit_data_dir = root.is_some();
        let dir = root
            .or_else(|| env::var_os("DEVILS_TOYS_DATA_DIR").map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from(".data"));
        ensure!(!dir.as_os_str().is_empty(), "Empty data directory");
        fs::create_dir_all(&dir)?;
        let paths = Paths::new(&dir)?;
        for name in ["uploads", "logs", "exports", "incoming"] {
            fs::create_dir_all(paths.data(name)?)?;
        }
        let port = port.unwrap_or(setting(
            if mode == Mode::Tables {
                "DEVILS_TABLES_PORT"
            } else {
                "PORT"
            },
            mode.default_port(),
        )?);
        let host = host
            .or_else(|| env::var("HOST").ok())
            .unwrap_or_else(|| "0.0.0.0".to_owned());
        let mut settings = json!({"DEVILS_TOYS_DATA_DIR":"/data","DEVILS_TOYS_ARCHIVE_BIN":"embedded","HOST":host});
        for (name, value) in env::vars() {
            if (name.starts_with("DEVILS_TOYS_")
                && !matches!(
                    name.as_str(),
                    "DEVILS_TOYS_DATA_DIR" | "DEVILS_TOYS_ARCHIVE_BIN" | "DEVILS_TOYS_GITHUB_TOKEN"
                ))
                || matches!(
                    name.as_str(),
                    "PORT"
                        | "NODE_ENV"
                        | "DEVILS_TABLES_PORT"
                        | "DEVILS_TABLES_URL"
                        | "DEVILS_TABLES_COMPOSE"
                        | "DEVILS_TABLES_LAUNCHER"
                )
            {
                settings[name] = json!(value);
            }
        }
        let entry_limit = setting("DEVILS_TOYS_CAMPAIGN_ENTRY_LIMIT", 5000)?;
        let campaign_limit = setting("DEVILS_TOYS_CAMPAIGN_LIMIT_MB", 2048u64)?
            .checked_mul(1024 * 1024)
            .context("Invalid campaign limit")?;
        let log_level = level(settings["DEVILS_TOYS_LOG_LEVEL"].as_str().unwrap_or("info"));
        Ok(Self {
            mode,
            explicit_data_dir,
            paths,
            host,
            port,
            settings: Arc::new(settings),
            entry_limit,
            campaign_limit,
            log_level,
        })
    }
    pub fn log(&self, priority: &str, message: &str, mut data: Value) {
        if level(priority) < self.log_level {
            return;
        }
        redact(&mut data);
        let timestamp = OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .unwrap_or_default();
        let line =
            json!({"time":timestamp,"level":priority,"message":message,"data":data}).to_string();
        let _ = writeln!(std::io::stdout().lock(), "{line}");
        if let Ok(path) = self.paths.data("logs/server.log")
            && let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path)
        {
            let _ = writeln!(file, "{line}");
        }
    }
    pub fn data_dir(&self) -> &Path {
        &self.paths.root
    }
}
fn redact(value: &mut Value) {
    match value {
        Value::Array(array) => array.iter_mut().for_each(redact),
        Value::Object(map) => {
            for (key, v) in map {
                let key = key.to_lowercase();
                if [
                    "password",
                    "token",
                    "secret",
                    "authorization",
                    "cookie",
                    "session",
                ]
                .iter()
                .any(|w| key.contains(w))
                {
                    *v = json!("[redacted]");
                } else {
                    redact(v);
                }
            }
        }
        _ => {}
    }
}
