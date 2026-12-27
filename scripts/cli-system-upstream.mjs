// Preloaded only into the disposable game server by cli-systems.mjs.
// Keep the real allowlist, download reader and installer, but supply local bytes.
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = process.env.DEVILS_TOYS_DATA_DIR;
const files = new Map([
  ["https://raw.githubusercontent.com/example/catalog/main/index.json", "catalog.json"],
  ["https://raw.githubusercontent.com/example/box/release/test/devilsystem.json", "box/devilsystem.json"],
  ["https://codeload.github.com/example/box/tar.gz/release/test", "release.tar.gz"],
  ["https://codeload.github.com/example/box/tar.gz/abcdef123", "release.tar.gz"]
]);

globalThis.fetch = async (url) => {
  const file = files.get(String(url));
  if (!file) throw new Error("Unexpected upstream request: " + url);
  return new Response(await readFile(path.join(root, file)));
};
