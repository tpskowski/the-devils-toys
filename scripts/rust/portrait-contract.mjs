// Exercise the actual Vite metadata and both native packaging modes with a synthetic gallery.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { build } from "vite";
import { assets } from "./assets.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "portrait-contract-"));
const client = path.join(root, "client");
try {
  for (const file of [
    "credits.md",
    "devils-tables.md",
    "NOTICE.md",
    "changelog.md",
    "docs/guide",
    "schema",
    "raw/tables",
    "tables-client/dist"
  ])
    fs.cpSync(file, path.join(root, file), { recursive: true });
  const gallery = path.join(client, "src/assets/local-portraits/test-cast");
  fs.mkdirSync(gallery, { recursive: true });
  fs.mkdirSync(path.join(client, "public"));
  fs.writeFileSync(path.join(client, "public/favicon.svg"), "<svg/>");
  fs.writeFileSync(path.join(client, "index.html"), '<script type="module" src="/src/main.js"></script>');
  const compile = async (query) => {
    fs.writeFileSync(
      path.join(client, "src/main.js"),
      `console.log(import.meta.glob("./assets/local-portraits/*/*.webp",{eager:true,import:"default",query:"${query}"}))`
    );
    await build({ root: client, configFile: path.resolve("client/vite.config.ts"), logLevel: "error" });
  };
  await compile("?url");
  assets(root, true);
  fs.unlinkSync(path.join(client, "dist/.vite/portraits.json"));
  assert.throws(() => assets(root, true), /portraits/);
  fs.writeFileSync(path.join(gallery, "01-test.webp"), "synthetic");
  for (const query of ["?url", "?url&no-inline"]) {
    await compile(query);
    const local = assets(root, true, { distribution: false });
    assert.equal(
      local.some((file) => file.startsWith("client/") && file.endsWith(".webp")),
      query.includes("no-inline")
    );
    assert.throws(() => assets(root, true), /portraits/);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
