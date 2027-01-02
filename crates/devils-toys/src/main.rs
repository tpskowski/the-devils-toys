mod accounts;
mod api;
mod app;
mod auth;
mod author;
mod bridge;
mod cli_keys;
mod config;
mod contract;
mod download;
mod editor;
mod exports;
mod files;
mod game;
mod id3;
mod identity;
mod images;
mod live;
mod maintenance;
mod markdown;
mod migrations;
mod multipart;
mod physics;
mod random;
mod receipts;
mod registry;
mod routes;
mod store;
mod systems;
mod theme;
mod thumbnails;
mod transfers;
mod uploads;
mod web;
use anyhow::Result;
use clap::{Parser, Subcommand};
use config::{Config, Mode};
use std::path::PathBuf;
#[derive(Parser)]
#[command(name = "devils-toys", version = concat!(env!("CARGO_PKG_VERSION"), "+", env!("DEVILS_TOYS_BUILD_REVISION")))]
struct Options {
    #[command(subcommand)]
    command: Command,
}
#[derive(Subcommand)]
enum Command {
    /// Evaluate a stream of deterministic rule fixtures.
    #[command(hide = true)]
    Rules {
        /// Print the validation contracts used by this executable.
        #[arg(long)]
        shapes: bool,
    },
    #[command(hide = true)]
    Physics { engine: String },
    /// Validate, build and export declarative game systems.
    #[command(subcommand)]
    Systems(author::Systems),
    /// Check and package adventures for the campaign importer.
    #[command(subcommand)]
    Campaign(game::campaign::Commands),
    /// Check, package and preview visual themes.
    #[command(subcommand, alias = "theme")]
    Themes(theme::Commands),
    /// Local account provisioning and recovery.
    Accounts(accounts::Accounts),
    /// Pause non-administrator access or reopen both servers.
    Maintenance(maintenance::Control),
    /// Apply any missing schema upgrades to the specified data directory.
    Migrate {
        #[arg(long)]
        data_dir: PathBuf,
    },
    /// Host the game and the Room Config interface.
    Serve(Serve),
    /// Host the independent Tables editor.
    #[command(args_conflicts_with_subcommands = true)]
    Tables {
        #[command(flatten)]
        server: Serve,
        #[command(subcommand)]
        command: Option<TableCommand>,
    },
    /// Build a private snapshot exported by the Node service.
    #[command(hide = true)]
    PackJob { directory: PathBuf },
    /// List the embedded application files and their SHA-256 digests.
    Assets,
    /// Inspect the HTTP contract in an isolated database.
    Routes {
        #[arg(long)]
        tables: bool,
    },
}
#[derive(Subcommand)]
enum TableCommand {
    /// Preview and confirm a repository export before writing raw/tables.
    Import {
        /// The repository export ZIP or an extracted directory.
        bundle: PathBuf,
        #[arg(long, default_value = ".")]
        repo: PathBuf,
        /// Confirm the displayed changes without reading stdin.
        #[arg(long)]
        yes: bool,
    },
}
#[derive(clap::Args)]
struct Serve {
    #[arg(long)]
    data_dir: Option<PathBuf>,
    #[arg(long)]
    host: Option<String>,
    #[arg(long)]
    port: Option<u16>,
}
fn serve(mode: Mode, opts: Serve) -> Result<()> {
    if mode == Mode::Game {
        physics::validate_config()?;
    }
    let config = Config::load(mode, opts.data_dir, opts.port, opts.host)?;
    // Hold the lease until all request tasks and database work have stopped.
    let _transfers = transfers::start(&config)?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .thread_stack_size(8 * 1024 * 1024)
        .enable_all()
        .build()?;
    let (app, routes, worker) = runtime.block_on(app::App::start(config.clone()))?;
    let result = runtime.block_on(web::run(config, app, routes));
    // Dropping the runtime closes outstanding socket tasks and their
    // application senders. Allow an in-flight synchronous transaction to
    // finish and close the SQLite connection before reporting a clean stop.
    drop(runtime);
    worker
        .join()
        .map_err(|_| anyhow::anyhow!("Application worker failed"))?;
    result
}
fn main() -> Result<()> {
    match Options::parse().command {
        Command::Assets => {
            use sha2::{Digest, Sha256};
            let assets = files::ASSETS
                .iter()
                .map(|(path, bytes)| {
                    serde_json::json!({
                        "path":path,"bytes":bytes.len(),"sha256":hex::encode(Sha256::digest(bytes))
                    })
                })
                .collect::<Vec<_>>();
            println!("{}", serde_json::to_string(&assets)?);
        }
        Command::Systems(cmd) => std::thread::Builder::new()
            .stack_size(16 * 1024 * 1024)
            .spawn(move || cmd.run())?
            .join()
            .map_err(|_| anyhow::anyhow!("System command aborted"))??,
        Command::Themes(cmd) => std::thread::Builder::new()
            .stack_size(16 * 1024 * 1024)
            .spawn(move || cmd.run())?
            .join()
            .map_err(|_| anyhow::anyhow!("Theme command aborted"))??,
        Command::Campaign(cmd) => {
            if !cmd.run()? {
                std::process::exit(1);
            }
        }
        Command::Physics { engine } => physics::fixtures(&engine)?,
        Command::Rules { shapes: true } => println!("{}", contract::shapes()),
        Command::Rules { shapes: false } => {
            use std::io::{BufRead, Write};
            let mut out = std::io::stdout().lock();
            let parsers = registry::Registry::default();
            for line in std::io::stdin().lock().lines() {
                let (op, args): (String, serde_json::Value) = serde_json::from_str(&line?)?;
                let response = if op == "wiki.syntax" {
                    markdown::probe(&parsers, &args)
                } else if op == "theme.compile" {
                    theme::compiler::probe(&parsers, &args)
                } else if op == "input.references" {
                    author::references::probe(args)
                } else if let Some(contract) = op.strip_prefix("input.") {
                    contract::parse(contract, &args[0], args[1].as_u64())
                        .map_err(anyhow::Error::msg)
                } else {
                    devils_rules::evaluate(&op, &args)
                };
                let reply = match response {
                    Ok(value) => serde_json::json!({"value":value}),
                    Err(error) => serde_json::json!({"error":error.to_string()}),
                };
                serde_json::to_writer(&mut out, &reply)?;
                writeln!(out)?;
            }
        }
        Command::Accounts(args) => accounts::run(args)?,
        Command::Maintenance(args) => maintenance::run(args)?,
        Command::Migrate { data_dir } => {
            let cfg = Config::load(Mode::Game, Some(data_dir), None, None)?;
            migrations::open(&cfg.paths)?;
        }
        Command::Serve(opts) => serve(Mode::Game, opts)?,
        Command::Tables {
            command: None,
            server,
        } => serve(Mode::Tables, server)?,
        Command::Tables {
            command: Some(TableCommand::Import { bundle, repo, yes }),
            ..
        } => author::repository::import(&bundle, &repo, yes)?,
        Command::PackJob { directory } => {
            devils_archives::pack_job(&directory)?;
        }
        Command::Routes { tables: true } => {
            println!("{}", serde_json::to_string(&editor::routes())?)
        }
        Command::Routes { tables: false } => {
            let temp = tempfile::tempdir()?;
            let config = Config::load(Mode::Game, Some(temp.path().to_owned()), None, None)?;
            println!("{}", serde_json::to_string(&routes::game(&config)?)?);
        }
    }
    Ok(())
}
