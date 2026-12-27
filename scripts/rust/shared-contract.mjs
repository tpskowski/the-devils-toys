// The editor and tabletop are independently deployable. Exercise both
// upgrade orders as well as the two homogeneous configurations.
import { runSmoke } from "../harness.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

const exe = path.resolve(process.argv[2]);
const username = "EditorAdmin";
const password = "example-secret-tables";
const guide = await readFile("devils-tables.md");
const definition = await readFile("schema/devilsystem-2.schema.json");
const markdown = "# Bays\n\n## Harbour\n\n<!-- tags: mist -->\n| d4 | Cargo |\n| --- | --- |\n| 1–4 | Tè, 珈琲 |\n";
const outputs = [];
for (const [game, editor] of [
  [false, false],
  [true, false],
  [false, true],
  [true, true]
]) {
  for (const [flag, enabled] of [
    ["DEVILS_TEST_GAME_BIN", game],
    ["DEVILS_TEST_TABLES_BIN", editor]
  ]) {
    if (enabled) process.env[flag] = exe;
    else delete process.env[flag];
  }
  const record = {};
  await runSmoke(
    "Shared sessions and writes on " + (game ? "Rust" : "Node") + " with " + (editor ? "Rust" : "Node") + " editor",
    async ({ json, bytes, tablesJson, tablesBytes, setup }) => {
      const admin = await setup(username, password);
      const themes = await json("/api/themes");
      assert.deepEqual((await tablesJson("/api/themes")).body, themes.body);
      record.themes = themes.body;
      assert.deepEqual((await bytes("/api/systems/schema")).bytes, definition);
      const login = await tablesJson("/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const cookie = login.response.headers.get("set-cookie")?.split(";")[0];
      assert(cookie);
      const headers = { "content-type": "application/json", cookie };
      assert.equal((await json("/api/me", { headers })).body.account.username, username);
      assert.deepEqual((await tablesBytes("/api/guide", { headers: admin.headers })).bytes, guide);
      const send = async (request, method, url, data, status = 204) =>
        (await request("/api/" + url, { headers, method, body: JSON.stringify(data) }, status)).body;
      record.dice = await send(json, "PATCH", "me/dice", { theme: "custom" }, 200);
      assert.equal(record.dice.preferences.theme, "custom");
      for (const [channel, slug] of [
        [json, "mist"],
        [tablesJson, "haze"]
      ]) {
        await send(channel, "POST", "table-tags", { slug, label: slug.toUpperCase() }, 201);
      }
      record.tag = (await json("/api/table-tags", { headers })).body.tags.find((t) => t.slug === "haze");
      assert.equal(record.tag.label, "HAZE");
      const original = (await send(json, "POST", "table-sets", { name: "Water", markdown, tags: ["mist"] }, 201)).set
        .id;
      const dup = async (request, id) =>
        (await send(request, "POST", "table-sets/" + encodeURIComponent(id) + "/duplicate", {}, 201)).set.id;
      const copy = await dup(tablesJson, original);
      const other = await dup(json, "system:toybox");
      assert.notEqual(copy, other);
      const number = copy.split(":")[1];
      await send(tablesJson, "PATCH", "table-sets/" + number, { name: "Pier", markdown, tags: ["haze"] });
      const table = async (request, id) =>
        (await request("/api/table-sets/" + encodeURIComponent(id), { headers })).body.set;
      assert.equal((await table(json, copy)).name, "Pier");
      await send(json, "POST", "table-tags/mist/merge", { into: "haze" });
      const own = await table(tablesJson, copy);
      assert(!own.markdown.includes("mist"));
      const csv =
        "/api/table-sets/" + encodeURIComponent(copy) + "/tables/" + encodeURIComponent(own.tables[0].id) + "/csv";
      record.csv = (await tablesBytes(csv, { headers })).bytes.toString();
      assert.match(record.csv, /珈琲/);
      // CSV is an editor-only route. An unknown GET on the game port opens the client.
      assert.match((await bytes(csv, { headers })).response.headers.get("content-type"), /^text\/html/);
      const zip = unzipSync((await tablesBytes("/api/table-repo-export?ids=" + number, { headers })).bytes);
      record.repo = Object.keys(zip).sort();
      assert(record.repo.includes("import-tables.mjs"));
      await send(json, "POST", "table-tags", { slug: "unused", label: "Unused" }, 201);
      await send(json, "DELETE", "table-tags/unused");
      await send(tablesJson, "DELETE", "table-tags/haze");
      const updated = await table(json, copy);
      assert(!updated.markdown.includes("haze"));
      record.tags = updated.tags;
      assert.deepEqual(updated.tags, []);
      await send(json, "POST", "logout");
      await tablesJson("/api/me", { headers }, 401);
      await tablesJson("/api/table-sets", { headers }, 401);
      assert.equal((await json("/api/me", { headers: admin.headers })).body.account.username, username);
    },
    { withTablesServer: true }
  );
  if (outputs.length) assert.deepEqual(record, outputs[0]);
  outputs.push(record);
}
console.log("Matched all four combinations of game and editor hosts.");
