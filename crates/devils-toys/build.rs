use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn collect(source: &Path, root: &Path, files: &mut Vec<String>) {
    if !source.exists() {
        return;
    }
    if source.is_symlink() {
        panic!("Symlinks aren't distributable assets: {}", source.display());
    }
    if source.is_dir() {
        for item in fs::read_dir(source).unwrap() {
            let file = item.unwrap().path();
            if !file.file_name().unwrap().to_string_lossy().starts_with('.') {
                collect(&file, root, files)
            }
        }
    } else if source.is_file() {
        files.push(
            source
                .strip_prefix(root)
                .unwrap()
                .to_str()
                .unwrap()
                .replace('\\', "/"),
        );
    }
}
fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap();
    for source in [
        "package-lock.json",
        "scripts/rust/build.mjs",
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
    let mut files = Vec::new();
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
        collect(&path, &root, &mut files);
    }
    files.sort();
    let mut table = String::from("&[\n");
    for name in files {
        table.push_str(&format!(
            "({name:?},include_bytes!({:?})),\n",
            root.join(&name)
        ));
    }
    table.push_str("]\n");
    fs::write(out.join("assets.rs"), table).unwrap();
}
