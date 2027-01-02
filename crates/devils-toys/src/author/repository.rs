//! Offline counterpart of the portable import-tables.mjs. Read an extracted
//! repository bundle or an archive as data, including when the archive also
//! contains a script. Validate every set before showing the confirmation.
use super::*;
use anyhow::bail;
use devils_archives::{Limits, checked_name, open_file};
use regex::Regex;
use std::{
    collections::{BTreeMap, HashMap},
    io::{self, Read},
    sync::LazyLock,
};

const REGISTRY: &str = "repository-sets.json";
const LIMIT: usize = 64 << 20;
pub fn import(input: &Path, from: &Path, yes: bool) -> Result<()> {
    let start = from.canonicalize()?;
    let repository = start
        .ancestors()
        .find(|p| p.join("package.json").is_file() && p.join("raw/tables").is_dir())
        .with_context(|| {
            format!(
                "Could not find a Devil's Toys repository above {}.",
                start.display()
            )
        })?;
    let paths = Paths::new(&Paths::new(repository)?.data("raw/tables")?)?;
    let mut bundle = Bundle::new(input)?;
    let manifest = bundle.read("manifest.json")?;
    ensure!(
        manifest["formatVersion"] == 1
            && manifest["app"] == "devils-tables-repository"
            && manifest["sets"].is_array(),
        "This is not a supported Devil's Tables repository bundle."
    );
    let sets = manifest["sets"].as_array().unwrap();
    let mut registered = Output::open(&paths, REGISTRY)?;
    let mut registry = registered
        .parse()?
        .unwrap_or_else(|| json!({"formatVersion":1,"sets":[]}));
    ensure!(
        registry["formatVersion"] == 1 && registry["sets"].is_array(),
        "The repository table-set registry is invalid."
    );
    let entries = registry["sets"].as_array_mut().unwrap();
    let mut files = HashSet::from([REGISTRY.to_owned()]);
    for v in entries.iter() {
        let name = text(v, "name")?;
        let file = text(v, "file")?;
        ensure!(
            file.strip_suffix(".json").is_some_and(slug) && files.insert(file.to_owned()),
            "Unsafe repository table filename for {name}."
        );
        checked_name(file)?;
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for incoming in sets {
        let id = incoming["id"].as_str().unwrap_or("");
        let name = incoming["name"].as_str().unwrap_or("");
        ensure!(
            slug(id) && !name.trim().is_empty(),
            "The bundle manifest contains an invalid table set."
        );
        ensure!(
            ids.insert(id),
            "The bundle manifest contains duplicate table-set id {id}."
        );
        ensure!(
            names.insert(name.trim().to_lowercase()),
            "The bundle manifest contains duplicate table-set name {name}."
        );
    }
    let mut claimed = HashSet::new();
    let mut planned = Vec::new();
    let mut additions = Vec::new();
    for incoming in sets {
        let name = text(incoming, "name")?;
        let id = text(incoming, "id")?;
        let document = bundle.read(text(incoming, "file")?)?;
        validate(&document, name)?;
        let existing = entries.iter().position(|e| e["id"] == id).or_else(|| {
            entries.iter().position(|e| {
                e["name"]
                    .as_str()
                    .is_some_and(|s| s.to_lowercase() == name.to_lowercase())
            })
        });
        let (output, before) = if let Some(index) = existing {
            let v = &mut entries[index];
            let old = text(v, "name")?;
            ensure!(
                claimed.insert(index),
                "More than one bundled table set resolves to the existing {old} table set."
            );
            let file = text(v, "file")?;
            let out = Output::open(&paths, file)?;
            let before = out
                .parse()?
                .with_context(|| format!("The registry names a missing file: {file}."))?;
            if before == document && old == name {
                continue;
            }
            v["name"] = json!(name);
            (out, before)
        } else {
            let mut file = format!("{id}.json");
            let mut suffix = 2;
            while files.contains(&file) || paths.data(&file)?.try_exists()? {
                file = format!("{id}-{suffix}.json");
                suffix += 1;
            }
            checked_name(&file)?;
            files.insert(file.clone());
            additions.push(json!({"id":id,"name":name,"file":file}));
            (Output::open(&paths, &file)?, Value::Null)
        };
        planned.push(Change {
            name,
            output,
            detail: changes(&before, &document),
            document,
        });
    }
    if planned.is_empty() {
        println!("All bundled table sets already match the repository. Nothing to do.");
        return Ok(());
    }
    preview(&planned);
    if !yes {
        print!("Confirm Y/N? ");
        io::stdout().flush()?;
        let mut response = String::new();
        io::stdin().read_line(&mut response)?;
        if !matches!(response.trim().to_ascii_lowercase().as_str(), "yes" | "y") {
            println!("No files changed.");
            return Ok(());
        }
    }
    entries.extend(additions);
    let collator = api::collator();
    entries
        .sort_by(|a, b| collator.compare(a["name"].as_str().unwrap(), b["name"].as_str().unwrap()));
    registered.next = pretty(&registry);
    let count = planned.len();
    let mut outputs = planned
        .into_iter()
        .map(|mut v| {
            v.output.next = pretty(&v.document);
            v.output
        })
        .collect::<Vec<_>>();
    outputs.push(registered);
    commit(&paths, &outputs)?;
    println!(
        "Imported {count} table set{}. Review the changes with git diff.",
        plural(count)
    );
    Ok(())
}

fn slug(id: &str) -> bool {
    static ID: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[a-z0-9]+(?:-[a-z0-9]+)*$").unwrap());
    ID.is_match(id)
}
enum Source {
    Folder(Paths),
    Archive(BTreeMap<String, Vec<u8>>),
}
struct Bundle {
    source: Source,
    left: usize,
}
impl Bundle {
    fn new(path: &Path) -> Result<Self> {
        let source = if path.is_dir() {
            Source::Folder(Paths::new(path)?)
        } else {
            Source::Archive(
                open_file(
                    path,
                    Limits {
                        entries: 4096,
                        bytes: LIMIT as u64,
                    },
                )?
                .into_files()?,
            )
        };
        Ok(Self {
            source,
            left: LIMIT,
        })
    }
    fn read(&mut self, file: &str) -> Result<Value> {
        let name = checked_name(file).context("The bundle contains an unsafe file path.")?;
        let bytes = match &self.source {
            Source::Folder(paths) => read(&paths.data(&name)?, self.left)?,
            Source::Archive(files) => files.get(&name).context("Missing table JSON")?.to_vec(),
        };
        self.left = self
            .left
            .checked_sub(bytes.len())
            .context("Repository bundle exceeds 64 MiB.")?;
        Ok(serde_json::from_slice(&bytes)?)
    }
}

fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    ensure!(path.is_file(), "Not a regular file: {}", path.display());
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= limit, "Repository bundle exceeds 64 MiB.");
    Ok(bytes)
}
fn validate(document: &Value, label: &str) -> Result<()> {
    ensure!(
        document["formatVersion"] == 1 && document["tables"].is_array(),
        "Invalid table JSON for {label}."
    );
    let tables = document["tables"].as_array().unwrap();
    let mut ids = HashMap::new();
    for (i, t) in tables.iter().enumerate() {
        let id = t["id"].as_str().unwrap_or("");
        ensure!(
            !id.is_empty() && t["name"].is_string() && t["rows"].is_array(),
            "Invalid table in {label}."
        );
        ensure!(
            ids.insert(id, i).is_none(),
            "Duplicate table id {id} in {label}."
        );
    }
    let mut edges = vec![vec![]; tables.len()];
    for (i, t) in tables.iter().enumerate() {
        for row in t["rows"].as_array().unwrap() {
            ensure!(row.is_object(), "Invalid row in {label}.");
            let next = &row["nextTableId"];
            if next.is_null() || next == "" {
                continue;
            }
            let name = text(t, "name")?;
            let next = next.as_str().context("Invalid link target")?;
            let &index = ids
                .get(next)
                .with_context(|| format!("Table {name} links to missing table {next}."))?;
            edges[i].push(index);
        }
    }
    // Preserve the first reported back-edge without recursion on user input.
    let mut color = vec![0; tables.len()];
    for index in 0..tables.len() {
        let mut stack = vec![(index, false)];
        while let Some((i, leave)) = stack.pop() {
            if leave {
                color[i] = 2;
                continue;
            }
            match color[i] {
                2 => continue,
                1 => bail!(
                    "Linked tables form a loop at {} in {label}.",
                    text(&tables[i], "id")?
                ),
                _ => color[i] = 1,
            }
            stack.push((i, true));
            stack.extend(edges[i].iter().rev().map(|&j| (j, false)));
        }
    }
    Ok(())
}

struct Change<'a> {
    name: &'a str,
    detail: String,
    output: Output,
    document: Value,
}
fn plural(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}
fn readable(items: &[&str]) -> String {
    match items {
        [] => String::new(),
        [s] => s.to_string(),
        [a, b] => format!("{a} and {b}"),
        [initial @ .., last] => format!("{}, and {last}", initial.join(", ")),
    }
}
fn changes(old: &Value, new: &Value) -> String {
    let previous = old["tables"].as_array().map_or(&[][..], Vec::as_slice);
    let current = new["tables"].as_array().unwrap();
    let by_id: HashMap<_, _> = previous.iter().map(|v| (v["id"].as_str(), v)).collect();
    let present: HashSet<_> = current.iter().map(|v| v["id"].as_str()).collect();
    let mut added = vec![];
    let mut updated = vec![];
    let mut removed = vec![];
    for v in current {
        let name = v["name"].as_str().unwrap();
        match by_id.get(&v["id"].as_str()) {
            None => added.push(name),
            Some(&prior) if prior != v => updated.push(name),
            _ => {}
        }
    }
    for v in previous {
        if !present.contains(&v["id"].as_str()) {
            removed.push(v["name"].as_str().unwrap_or(""));
        }
    }
    let mut parts = Vec::new();
    for (action, items) in [("add", added), ("update", updated), ("remove", removed)] {
        if !items.is_empty() {
            parts.push(format!("{action} {}", readable(&items)));
        }
    }
    if parts.is_empty() {
        "set metadata only".to_owned()
    } else {
        parts.join("; ")
    }
}

fn safe_line(line: &str) -> String {
    line.chars()
        .map(|c| {
            if c.is_control() || matches!(c,'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}') {
                '�'
            } else {
                c
            }
        })
        .collect()
}
fn preview(plan: &[Change<'_>]) {
    let mut summary = vec![];
    for (added, action) in [(false, "update the"), (true, "add the new")] {
        let names = plan
            .iter()
            .filter(|c| c.output.before.is_none() == added)
            .map(|c| c.name)
            .collect::<Vec<_>>();
        if !names.is_empty() {
            summary.push(format!(
                "{action} {} table set{}",
                readable(&names),
                plural(names.len())
            ));
        }
    }
    println!("This will {}.", safe_line(&summary.join(", as well as ")));
    for c in plan {
        println!("- {}: {}.", safe_line(c.name), safe_line(&c.detail));
    }
}

struct Output {
    file: String,
    before: Option<Vec<u8>>,
    next: Vec<u8>,
}
impl Output {
    fn open(paths: &Paths, file: &str) -> Result<Self> {
        let path = paths.data(file)?;
        let before = if path.try_exists()? {
            Some(read(&path, LIMIT)?)
        } else {
            None
        };
        Ok(Self {
            file: file.into(),
            before,
            next: vec![],
        })
    }
    fn parse(&self) -> Result<Option<Value>> {
        Ok(self
            .before
            .as_deref()
            .map(serde_json::from_slice)
            .transpose()?)
    }
}
fn commit(paths: &Paths, outputs: &[Output]) -> Result<()> {
    // Recheck after the user prompt. Never trust a previously resolved path.
    for out in outputs {
        ensure!(
            Output::open(paths, &out.file)?.before == out.before,
            "{} changed during the preview. Run the importer again.",
            out.file
        );
    }
    for (i, out) in outputs.iter().enumerate() {
        let result = paths
            .data(&out.file)
            .and_then(|p| write(&p, &out.next, false));
        if let Err(err) = result {
            for prior in outputs[..i].iter().rev() {
                let path = paths.data(&prior.file)?;
                ensure!(
                    fs::read(&path)? == prior.next,
                    "{} changed during rollback. Check git diff.",
                    prior.file
                );
                if let Some(before) = &prior.before {
                    write(&path, before, false)?;
                } else {
                    fs::remove_file(path)?;
                }
            }
            return Err(err);
        }
    }
    Ok(())
}
