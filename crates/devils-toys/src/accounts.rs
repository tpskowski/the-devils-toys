//! Host-local provisioning. Secrets are never accepted in process arguments.
use crate::{
    config::{Config, Mode},
    migrations,
};
use anyhow::{Context, Result, bail, ensure};
use clap::{Args, Subcommand};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use std::{
    env,
    io::{self, IsTerminal, Write},
    path::PathBuf,
};

#[derive(Args)]
pub struct Accounts {
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,
    #[command(subcommand)]
    command: Action,
}
#[derive(Subcommand)]
enum Action {
    /// List account names and roles.
    List,
    /// Create once, preserving an existing account's credentials.
    Ensure {
        username: String,
        #[arg(long,value_parser=["admin","gm","player"])]
        role: String,
        /// Read the initial password from this variable instead of prompting.
        #[arg(long)]
        password_env: Option<String>,
    },
    /// Prompt twice for a new password and revoke every session.
    Reset { username: String },
    /// Remove an unused account. The last admin and historical authors are protected.
    Delete {
        username: String,
        #[arg(long)]
        yes: bool,
    },
}
struct User {
    id: i64,
    name: String,
    role: String,
}
fn find(db: &Connection, name: &str) -> Result<Option<User>> {
    Ok(db
        .query_row(
            "SELECT id,username,account_role FROM accounts WHERE username=?",
            [name],
            |r| {
                Ok(User {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    role: r.get(2)?,
                })
            },
        )
        .optional()?)
}
fn user(db: &Connection, name: &str) -> Result<User> {
    find(db, name)?
        .with_context(|| format!("No account called \"{name}\". Run 'list' to see what there is."))
}
fn check_password(value: &str) -> Result<()> {
    let size = value.encode_utf16().count();
    ensure!(size >= 14, "A password is at least 14 characters.");
    ensure!(size <= 128, "A password is at most 128 characters.");
    Ok(())
}
fn read(prompt: &str, reset: bool) -> Result<String> {
    if io::stdin().is_terminal() {
        return Ok(rpassword::prompt_password(prompt)?);
    }
    let mut line = String::new();
    io::stdin().read_line(&mut line)?;
    Ok(if reset {
        line.trim()
    } else {
        line.trim_end_matches(['\r', '\n'])
    }
    .to_owned())
}
fn secret(variable: Option<&str>, reset: bool) -> Result<String> {
    let password = if let Some(key) = variable {
        let value = env::var(key)
            .with_context(|| format!("Set the password environment variable {key}."))?;
        ensure!(
            !value.contains(['\r', '\n']),
            "Password in {key} must be a single line."
        );
        check_password(&value)?;
        value
    } else {
        let value = read("New password: ", reset)?;
        check_password(&value)?;
        ensure!(
            value == read("Again: ", reset)?,
            "Those did not match. Nothing has been changed."
        );
        ensure!(
            !value.contains(['\r', '\n']),
            "Password must be a single line."
        );
        value
    };
    Ok(bcrypt::hash(password, 12)?)
}
fn list(db: &Connection) -> Result<()> {
    let mut q =
        db.prepare("SELECT id,username,account_role,created_at FROM accounts ORDER BY id")?;
    let accounts = q
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if accounts.is_empty() {
        println!(
            "This server has no accounts. Use ensure or open it in a browser to create the first one."
        );
        return Ok(());
    }
    let width = accounts
        .iter()
        .map(|a| a.1.chars().count())
        .max()
        .unwrap_or(8)
        .max(8);
    println!("  ID  {:width$}  ROLE   CREATED", "USERNAME");
    for (id, name, role, at) in &accounts {
        println!("{id:4}  {name:width$}  {role:6} {at}")
    }
    let admins = accounts.iter().filter(|a| a.2 == "admin").count();
    println!(
        "\n{} account{}, {} admin{}.",
        accounts.len(),
        if accounts.len() == 1 { "" } else { "s" },
        admins,
        if admins == 1 { "" } else { "s" }
    );
    Ok(())
}
fn ensure_account(db: &Connection, name: &str, role: &str, variable: Option<&str>) -> Result<()> {
    let name = name.trim();
    if let Some(key) = variable {
        ensure!(
            key.starts_with(|c: char| c == '_' || c.is_ascii_alphabetic())
                && key.bytes().all(|b| b == b'_' || b.is_ascii_alphanumeric()),
            "--password-env requires an environment variable name."
        );
    }
    let existing = |u: User| -> Result<()> {
        ensure!(
            u.role == role,
            "{} already has role {}. Requested {role}.",
            u.name,
            u.role
        );
        println!("{} already exists with role {role}.", u.name);
        Ok(())
    };
    if let Some(u) = find(db, name)? {
        return existing(u);
    }
    ensure!(
        (2..=32).contains(&name.encode_utf16().count()),
        "Use a username of 2 to 32 characters."
    );
    ensure!(
        name.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)),
        "Use letters, numbers, dots, dashes, or underscores."
    );
    let hash = secret(variable, false)?;
    let changed=db.execute("INSERT INTO accounts(username,password_hash,is_admin,account_role) VALUES(?,?,?,?) ON CONFLICT(username) DO NOTHING",params![name,hash,role=="admin",role])?;
    if changed == 0 {
        return existing(user(db, name)?);
    }
    println!("Created {name} with role {role}.");
    Ok(())
}
fn reset(db: &mut Connection, name: &str) -> Result<()> {
    let target = user(db, name)?;
    println!(
        "Resetting the password for {} ({}).",
        target.name, target.role
    );
    let hash = secret(None, true)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = tx.execute(
        "UPDATE accounts SET password_hash=? WHERE id=? AND username=?",
        params![hash, target.id, target.name],
    )?;
    ensure!(changed == 1, "Account changed during reset.");
    let dropped = tx.execute("DELETE FROM sessions WHERE account_id=?", [target.id])?;
    tx.commit()?;
    println!("{} can sign in with the new password.", target.name);
    if dropped > 0 {
        println!(
            "{dropped} existing session{} signed out.",
            if dropped == 1 { "" } else { "s" }
        );
    }
    Ok(())
}
fn removable(db: &Connection, user: &User) -> Result<()> {
    if user.role == "admin"
        && db.query_row(
            "SELECT COUNT(*) FROM accounts WHERE account_role='admin'",
            [],
            |r| r.get::<_, i64>(0),
        )? <= 1
    {
        bail!(
            "{} is this server's only admin. Make another admin first.",
            user.name
        )
    }
    let mut records = Vec::new();
    for (table, column, label) in [
        ("rooms", "created_by", "rooms created"),
        ("messages", "account_id", "messages"),
        ("private_rolls", "account_id", "private rolls"),
        ("media", "uploaded_by", "uploads"),
        ("table_sets", "created_by", "table sets"),
        ("custom_npcs", "created_by", "custom NPCs"),
        ("encounters", "created_by", "encounters"),
    ] {
        let count = db.query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE {column}=?"),
            [user.id],
            |r| r.get::<_, i64>(0),
        )?;
        if count > 0 {
            records.push(format!("{count} {label}"));
        }
    }
    ensure!(
        records.is_empty(),
        "{} still owns {}. Reassign the records or reset the password.",
        user.name,
        records.join(", ")
    );
    Ok(())
}
fn remove(db: &mut Connection, name: &str, yes: bool) -> Result<()> {
    let target = user(db, name)?;
    removable(db, &target)?;
    if !yes {
        print!(
            "Type {} to delete the account, or anything else to stop: ",
            target.name
        );
        io::stdout().flush()?;
        let mut line = String::new();
        io::stdin().read_line(&mut line)?;
        if line.trim() != target.name {
            println!("Nothing has been changed.");
            return Ok(());
        }
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = user(&tx, name)?;
    ensure!(
        current.id == target.id,
        "Account changed during confirmation."
    );
    removable(&tx, &current)?;
    tx.execute("DELETE FROM accounts WHERE id=?", [target.id])?;
    tx.commit()?;
    println!("{} has been deleted.", target.name);
    Ok(())
}
pub fn run(args: Accounts) -> Result<()> {
    let config = Config::load(Mode::Game, args.data_dir, None, None)?;
    let mut db = migrations::open(&config.paths)?;
    match args.command {
        Action::List => list(&db),
        Action::Ensure {
            username,
            role,
            password_env,
        } => ensure_account(&db, &username, &role, password_env.as_deref()),
        Action::Reset { username } => reset(&mut db, &username),
        Action::Delete { username, yes } => remove(&mut db, &username, yes),
    }
}
