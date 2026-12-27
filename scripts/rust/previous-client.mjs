// Serve the actual built files from a previous checkout, on loopback only.
// Vite handles the static files and passes all API requests and WebSocket
// upgrades to the same native host used by the regular browser suite.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preview } from "vite";
import { runSmoke } from "../harness.mjs";

export async function previousClient(target, editor = false, port = 0) {
  const host = "127.0.0.1";
  assert.equal(new URL(target).hostname, host);
  assert(process.env.DEVILS_TEST_PREVIOUS_CLIENT, "Supply a built reference checkout");
  const root = path.resolve(process.env.DEVILS_TEST_PREVIOUS_CLIENT, editor ? "tables-client" : "client");
  const index = readFileSync(path.join(root, "dist", "index.html"), "utf8");
  const server = await preview({
    configFile: false,
    envFile: false,
    root,
    preview: {
      host,
      port,
      strictPort: true,
      cors: false,
      proxy: { "/api": target, "/ws": { target: target.replace(/^http:/, "ws:"), ws: true } }
    }
  });
  const url = "http://" + host + ":" + server.httpServer.address().port;
  try {
    assert.equal(await (await fetch(url)).text(), index, "Unexpected client served");
    return { url, close: () => server.close() };
  } catch (err) {
    await server.close();
    throw err;
  }
}

// The maintenance cases use a disposable pair of services on their own
// random ports. Both browser entry points must use the same generation.
export async function runBrowserSmoke(name, run, options) {
  if (!process.env.DEVILS_TEST_PREVIOUS_CLIENT) return runSmoke(name, run, options);
  return runSmoke(
    name,
    async (harness) => {
      const game = await previousClient(harness.base);
      let editor;
      try {
        editor = await previousClient(harness.tablesBase, true);
        await run({ ...harness, base: game.url, tablesBase: editor.url });
      } finally {
        await Promise.all([game.close(), editor?.close()]);
      }
    },
    options
  );
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const [port, upstream] = process.argv.slice(2).map(Number);
  await previousClient("http://127.0.0.1:" + upstream, false, port);
}
