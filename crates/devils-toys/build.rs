use std::{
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
        "scripts/rust/inputs.ts",
        "scripts/rust/definitions.ts",
        "scripts/rust/themes.ts",
        "crates/devils-toys/adapter",
        "shared/src",
        "server/src",
    ] {
        println!("cargo:rerun-if-changed={}", root.join(source).display());
    }
    println!("cargo:rerun-if-env-changed=DEVILS_TOYS_PACKAGE");
    let status = Command::new("node")
        .arg("scripts/rust/build.mjs")
        .arg(&out)
        .current_dir(&root)
        .status()
        .expect("Install Node 22 and run npm ci before building");
    assert!(
        status.success(),
        "Unable to compile the server adapters. Did you run npm ci?"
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
        "schema",
    ] {
        let path = root.join(source);
        println!("cargo:rerun-if-changed={}", path.display());
    }
    let files = fs::read_to_string(out.join("assets.txt")).unwrap();
    let mut table = String::from("&[\n");
    for name in files.lines() {
        table.push_str(&format!(
            "({name:?},include_bytes!({:?})),\n",
            root.join(name)
        ));
    }
    table.push_str("]\n");
    fs::write(out.join("assets.rs"), table).unwrap();
}
