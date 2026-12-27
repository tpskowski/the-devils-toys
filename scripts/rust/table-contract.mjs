// Exercise both ports against a disposable database, including failure cases.
// Pass an executable path for Rust or leave it off for the Node reference.
import { runSmoke } from "../harness.mjs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { unzipSync } from "fflate";

const binary = process.argv[2];
if (binary) {
  process.env.DEVILS_TEST_GAME_BIN = process.env.DEVILS_TEST_TABLES_BIN = path.resolve(binary);
}
const data = (value) => strToU8(JSON.stringify(value));
const first = { file: "sets/one.md", name: "First", tags: ["temporary"] };
const second = { file: "sets/two.md", name: "Second", tags: [] };
const source = "# Draft\n\n### Pick\n\n<!-- tags: temporary -->\n| d4 | Which |\n| --- | --- |\n| 1–4 | One |\n";
const tag = { slug: "temporary", label: "Temporary", sortOrder: 74, builtin: false };
function upload(entries, files, actions = {}, commit = true) {
  const bundle = zipSync({
    "manifest.json": data({ app: "devils-tables", bundleVersion: 2, sets: entries, tags: [tag] }),
    ...files
  });
  const body = new FormData();
  body.append("file", new Blob([bundle]), "sets.zip");
  body.append("commit", String(commit));
  body.append("actions", JSON.stringify(actions));
  return body;
}
await runSmoke(
  "Editor rollback, authoring, session and asset boundaries",
  async ({ json, tablesJson, tablesBytes, bytes, dataDir, setup }) => {
    const { cookie, headers } = await setup("TableOwner", "example-password-321");
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
    try {
      const send = async (body, expected = 201) =>
        (await tablesJson("/api/table-import", { method: "POST", headers: { cookie }, body }, expected)).body;
      const initial = (await json("/api/table-sets", { headers })).body;
      const broken = source.replace("temporary", "missing-tag");
      // The original app maps a failed import transaction to 500. Rust returns
      // a public validation error. Both must roll back the new set and the tag.
      await send(
        upload([first, second], { [first.file]: strToU8(source), [second.file]: strToU8(broken) }),
        binary ? 400 : 500
      );
      assert.deepEqual((await json("/api/table-sets", { headers })).body, initial);
      assert.equal(db.prepare("SELECT count(*) AS n FROM table_tags WHERE slug=?").get(tag.slug).n, 0);
      const legacy = { ...second, file: "sets/legacy.json" };
      const table = {
        name: "Odds",
        dice: "d4",
        columns: ["Result"],
        tags: ["temporary"],
        rows: [{ label: "1+", min: 1, max: 1000, cells: ["All"] }]
      };
      const files = {
        [first.file]: strToU8(source),
        [legacy.file]: data({
          formatVersion: 1,
          preamble: "Keep this introduction.",
          tables: [table],
          postamble: "Afterword."
        })
      };
      const incoming = [first, legacy];
      const preview = await send(upload(incoming, files, {}, false), 200);
      assert.deepEqual(
        preview.sets.map((s) => s.status),
        ["new", "new"]
      );
      assert.deepEqual((await json("/api/table-sets", { headers })).body, initial);
      assert.deepEqual(await send(upload(incoming, files)), { created: 2, overwritten: 0, skipped: 0, tagsCreated: 1 });
      assert.deepEqual(
        (await send(upload(incoming, files, {}, false), 200)).sets.map((s) => s.status),
        ["identical", "identical"]
      );
      assert.deepEqual(await send(upload(incoming, files, { First: "skip", Second: "overwrite" })), {
        created: 0,
        overwritten: 1,
        skipped: 1,
        tagsCreated: 0
      });
      const stored = () => db.prepare("SELECT name,markdown,tags_json FROM table_sets ORDER BY name").all();
      assert.match(stored()[1].markdown, /^Keep this introduction.*Afterword\.\n$/s);
      const updated = await json(
        "/api/table-tags/temporary",
        { method: "PATCH", headers, body: JSON.stringify({ slug: "replacement" }) },
        204
      );
      assert.equal(updated.body, undefined);
      assert.ok(stored().every((row) => row.markdown.includes("<!-- tags: replacement -->")));
      await tablesJson(
        "/api/table-tags/replacement/merge",
        { method: "POST", headers, body: '{"into":"fantasy"}' },
        204
      );
      assert.equal(stored()[0].markdown, source.replace("temporary", "fantasy"));
      assert.equal(stored()[0].tags_json, '["fantasy"]');

      // Exercise the native importer with real ZIPs from either backend.
      const importer = binary || process.env.DEVILS_TEST_IMPORT_BIN;
      if (importer) {
        const firstId = db.prepare("SELECT id FROM table_sets WHERE name='First'").get().id;
        const { bytes } = await tablesBytes(`/api/table-sets/custom:${firstId}/repo-bundle`, { headers });
        const zip = unzipSync(new Uint8Array(bytes));
        const repo = path.join(dataDir, "empty-checkout");
        const output = path.join(repo, "raw", "tables");
        await mkdir(output, { recursive: true });
        await writeFile(path.join(repo, "package.json"), "{}");
        await writeFile(path.join(repo, "download.zip"), bytes);
        const run = () =>
          execFileSync(path.resolve(importer), ["tables", "import", "download.zip", "--yes"], {
            env: { ...process.env, PATH: "" },
            cwd: repo,
            encoding: "utf8"
          });
        assert.match(run(), /Imported 1 table set/);
        assert.match(run(), /Nothing to do/);
        assert.deepEqual(JSON.parse(await readFile(path.join(output, "repository-sets.json"))).sets, [
          { id: "first", name: "First", file: "first.json" }
        ]);
        assert.deepEqual(await readFile(path.join(output, "first.json")), Buffer.from(zip["sets/first.json"]));
      }
      const image = Buffer.from([31, 12, 3, 9]);
      const hash = createHash("sha256").update(image).digest("hex");
      const id = "installed-sample";
      const design = { hash, version: "3", notices: [], faces: "", looks: [] };
      db.prepare("INSERT INTO theme_bundles(id,definition) VALUES(?,?)").run(
        id,
        JSON.stringify({ id, name: "Sample", designRef: { hash, version: "3", compiler: 1 } })
      );
      db.prepare("INSERT INTO theme_designs(theme_id,hash,compiler,source,compiled) VALUES (?,?,1,?,?)").run(
        id,
        hash,
        "{}",
        JSON.stringify(design)
      );
      db.prepare("INSERT INTO theme_assets(theme_id,hash,mime,bytes) VALUES(?,?,?,?)").run(
        id,
        hash,
        "image/png",
        image
      );
      const asset = "/api/theme-assets/" + hash,
        css = "/api/themes/" + id + "/design/" + hash + "/1";
      for (const read of [bytes, tablesBytes]) {
        await read(asset, {}, 401);
        const item = await read(asset, { headers });
        assert.deepEqual(item.bytes, image);
        for (const [name, expected] of Object.entries({
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'",
          "cross-origin-resource-policy": "same-origin",
          "cache-control": "private, max-age=31536000, immutable"
        })) {
          assert.equal(item.response.headers.get(name), expected);
        }
        assert.deepEqual(JSON.parse((await read(css, { headers })).bytes), design);
        await read(css.replace(hash, "a".repeat(64)), { headers }, 404);
      }
      db.prepare("UPDATE theme_designs SET compiler=0").run();
      for (const read of [json, tablesJson]) await read(css, { headers }, 422);
      assert.equal(db.prepare("SELECT compiler FROM theme_designs").get().compiler, 0);
      await tablesJson("/api/logout", { headers, method: "POST" }, 204);
      await json("/api/table-sets", { headers }, 401);
      await tablesJson("/api/table-tags", { headers }, 401);
    } finally {
      db.close();
    }
  },
  { withTablesServer: true }
);
