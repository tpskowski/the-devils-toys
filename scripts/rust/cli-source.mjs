// Run only inside the network-isolated source-contract container. A child
// process runs the synchronous tdt commands so the local HTTPS listener can
// keep serving the files selected by each step.
import { fork } from "node:child_process";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import assert from "node:assert/strict";

const releases = new Map([
  ["raw.githubusercontent.com/example/catalog/main/index.json", "catalog.json"],
  ["raw.githubusercontent.com/example/box/release/test/devilsystem.json", "box/devilsystem.json"],
  ["codeload.github.com/example/box/tar.gz/release/test", "release.tar.gz"],
  ["codeload.github.com/example/box/tar.gz/abcdef123", "release.tar.gz"]
]);

export async function cliSystems(exe, server, bin, extra) {
  let root;
  const responder = async (req, res) => {
    const target = releases.get(req.headers.host + req.url);
    if (!root || !target || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    try {
      const bytes = await readFile(path.join(root, target));
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  };
  server.on("request", responder);
  try {
    const child = fork("scripts/cli-systems.mjs", [exe], {
      env: {
        ...process.env,
        ...extra,
        TDT_TEST_KEYRING: "0",
        DEVILS_TEST_GAME_BIN: bin,
        DEVILS_CLI_ISOLATED_SOURCE: "1"
      },
      stdio: ["ignore", "inherit", "inherit", "ipc"]
    });
    child.once("message", ({ dataDir }) => {
      if (
        typeof dataDir === "string" &&
        path.isAbsolute(dataDir) &&
        path.basename(dataDir).startsWith("devils-toys-smoke-")
      ) {
        root = dataDir;
        child.send("ready");
      } else child.kill();
    });
    const [code, signal] = await once(child, "exit");
    assert.equal(code, 0, "CLI systems test failed " + (signal || code));
  } finally {
    server.off("request", responder);
  }
}
