mod accounts;
mod app;
mod auth;
mod bridge;
mod config;
mod exports;
mod files;
mod id3;
mod images;
mod live;
mod migrations;
mod multipart;
mod store;
mod web;
use anyhow::Result;
use clap::{Parser, Subcommand};
use config::{Config, Mode};
use std::path::PathBuf;
#[derive(Parser)]
#[command(name = "devils-toys", version)]
struct Options {
    #[command(subcommand)]
    command: Command,
}
#[derive(Subcommand)]
enum Command {
    /// Local account provisioning and recovery.
    Accounts(accounts::Accounts),
    /// Apply any missing schema upgrades to the specified data directory.
    Migrate {
        #[arg(long)]
        data_dir: PathBuf,
    },
    /// Host the game and the Room Config interface.
    Serve(Serve),
    /// Host the independent Tables editor.
    Tables(Serve),
    /// Build a private snapshot exported by the Node service.
    #[command(hide = true)]
    PackJob { directory: PathBuf },
    /// Inspect the HTTP contract in an isolated database.
    Routes {
        #[arg(long)]
        tables: bool,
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
    let config = Config::load(mode, opts.data_dir, opts.port, opts.host)?;
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?
        .block_on(web::run(config))
}
fn main() -> Result<()> {
    match Options::parse().command {
        Command::Accounts(args) => accounts::run(args)?,
        Command::Migrate { data_dir } => {
            let cfg = Config::load(Mode::Game, Some(data_dir), None, None)?;
            migrations::open(&cfg.paths)?;
        }
        Command::Serve(opts) => serve(Mode::Game, opts)?,
        Command::Tables(opts) => serve(Mode::Tables, opts)?,
        Command::PackJob { directory } => {
            devils_archives::pack_job(&directory)?;
        }
        Command::Routes { tables } => {
            std::thread::Builder::new()
                .stack_size(16 * 1024 * 1024)
                .spawn(move || -> Result<()> {
                    let temp = tempfile::tempdir()?;
                    let config = Config::load(
                        if tables { Mode::Tables } else { Mode::Game },
                        Some(temp.path().to_owned()),
                        None,
                        None,
                    )?;
                    let engine = bridge::Engine::open(config)?;
                    println!("{}", engine.manifest()?);
                    Ok(())
                })?
                .join()
                .map_err(|_| anyhow::anyhow!("Engine thread stopped"))??;
        }
    }
    Ok(())
}
