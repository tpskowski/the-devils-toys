use std::{
    collections::BTreeMap,
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap();
    for source in [
        "package-lock.json",
        "scripts/rust/build.mjs",
        "scripts/rust/assets.mjs",
        "scripts/rust/schema.ts",
        "scripts/rust/themes.ts",
        "crates/devils-toys/adapter",
        "shared/src",
        "server/src",
    ] {
        println!("cargo:rerun-if-changed={}", root.join(source).display());
    }
    println!("cargo:rerun-if-env-changed=DEVILS_TOYS_PACKAGE");
    println!("cargo:rerun-if-env-changed=DEVILS_TOYS_BUILD_REVISION");
    let revision = env::var("DEVILS_TOYS_BUILD_REVISION").unwrap_or_else(|_| "development".into());
    println!("cargo:rustc-env=DEVILS_TOYS_BUILD_REVISION={revision}");
    let status = Command::new("node")
        .arg("scripts/rust/build.mjs")
        .arg(&out)
        .current_dir(&root)
        .status()
        .expect("Install Node 22 and run npm ci before building");
    assert!(
        status.success(),
        "Unable to compile the server adapters. Install the Rust build workspaces listed in the README."
    );
    for source in [
        "client/dist",
        "tables-client/dist",
        "raw/tables",
        "docs/guide",
        "credits.md",
        "devils-tables.md",
        "NOTICE.md",
        "changelog.md",
        "schema/devilsystem-1.schema.json",
    ] {
        let path = root.join(source);
        println!("cargo:rerun-if-changed={}", path.display());
    }
    let files = fs::read_to_string(out.join("assets.txt")).unwrap();
    // Keep the asset index sorted for files::asset. Only v1 comes from disk.
    // The live schemas must be independent of the files checked by the CLI.
    let mut assets: BTreeMap<_, _> = files
        .lines()
        .map(|name| (name.to_owned(), root.join(name)))
        .collect();
    let schemas = devils_contracts::schema::published();
    for (filename, schema) in schemas.as_object().expect("published schemas") {
        let path = out.join(filename);
        let mut bytes = serde_json::to_vec_pretty(schema).unwrap();
        bytes.push(b'\n');
        fs::write(&path, bytes).unwrap();
        let name = format!("schema/{filename}");
        assert!(
            assets.insert(name, path).is_none(),
            "duplicate schema asset"
        );
    }
    let mut table = String::from("&[\n");
    for (name, path) in assets {
        table.push_str(&format!("({name:?},include_bytes!({path:?})),\n"));
    }
    table.push_str("]\n");
    fs::write(out.join("assets.rs"), table).unwrap();
}
