import { afterAll, beforeAll, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { installToybox } from "./test-fixture.js";
import { systemContentFor, writeSystemBundle } from "./system-install.js";
import { buildSystemBundle, readSystemBundle, renameSystem } from "./system-bundles.js";
import { readSystemRepoDirectory, writeSystemRepoDirectory, isSystemRepoEntry } from "./system-repo.js";
import { systemSoundRouter } from "./system-sounds.js";
import { registerSystem } from "./systems.js";
import { db } from "./db.js";
import type { AuthedRequest } from "./auth.js";

installToybox();
const bytes = strToU8("RIFF0000WAVEfmt ");
const content = () => {
  const base = systemContentFor("toybox");
  return {
    ...base,
    system: {
      ...base.system,
      sounds: [
        {
          id: "spin",
          file: "spin.wav",
          title: "Spin",
          attribution: "Test artist",
          sourceUrl: "https://example.org/sound",
          license: "Test license",
          licenseUrl: "https://example.org/license"
        }
      ]
    },
    sounds: { "spin.wav": bytes }
  };
};
it("preserves audio bytes and credits through bundle, rename, repository and installed export", () => {
  const read = readSystemBundle(buildSystemBundle(content()));
  expect(read.sounds?.["spin.wav"]).toEqual(bytes);
  expect(read.manifest.licenses).toContain("Test license");
  const renamed = renameSystem(read, "sound-toy");
  expect(renamed.sounds).toEqual(read.sounds);
  const directory = mkdtempSync(join(tmpdir(), "system-sound-"));
  try {
    writeSystemRepoDirectory(directory, renamed);
    const repo = readSystemRepoDirectory(directory);
    expect(repo.system.sounds).toEqual(read.system.sounds);
    writeSystemBundle(repo);
    registerSystem(repo.system);
    expect(Array.from(systemContentFor("sound-toy").sounds!["spin.wav"])).toEqual(Array.from(bytes));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  expect(isSystemRepoEntry("sounds/spin.wav")).toBe(true);
  expect(isSystemRepoEntry("sounds/script.js")).toBe(false);
});
it("refuses missing, disguised, undeclared and unsafe sounds and unknown meter references", () => {
  const source = content();
  expect(() => readSystemBundle(buildSystemBundle({ ...source, sounds: {} }))).toThrow(/does not contain/);
  expect(() =>
    readSystemBundle(buildSystemBundle({ ...source, sounds: { "spin.wav": strToU8("<script>bad</script>") } }))
  ).toThrow(/supported audio/);
  const files = unzipSync(buildSystemBundle(source));
  files["sounds/extra.wav"] = bytes;
  expect(() => readSystemBundle(zipSync(files))).toThrow(/undeclared/);
  delete files["sounds/extra.wav"];
  files["sounds/../escape.wav"] = bytes;
  expect(() => readSystemBundle(zipSync(files))).toThrow();
  const missing = structuredClone(source);
  missing.system.characterSheet.sections[0].fields[0].meter = {
    max: 6,
    shape: "circle",
    presentation: "cylinder",
    spinSound: "missing"
  };
  expect(() => readSystemBundle(buildSystemBundle(missing))).toThrow(/unknown sound/);
});

let server: Server;
let url: string;
beforeAll(async () => {
  const source = readSystemBundle(buildSystemBundle(content()));
  writeSystemBundle(source);
  registerSystem(source.system);
  db.prepare(
    "INSERT INTO accounts (id, username, password_hash) VALUES (500, 'sound-member', 'unused'), (501, 'sound-outsider', 'unused')"
  ).run();
  db.prepare(
    "INSERT INTO rooms (id, name, system, theme, created_by) VALUES (500, 'Sound room', 'toybox', 'used', 500)"
  ).run();
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (500, 500, 'player')").run();
  const app = express();
  app.use((req: AuthedRequest, _res, next) => {
    const id = Number(req.headers["test-account"]);
    if (id) req.account = { id, username: "test", role: "player", isAdmin: false };
    next();
  });
  app.use(systemSoundRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/rooms/500/system-sounds`;
});
afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});
it("serves installed audio only to room readers, with type and range support", async () => {
  expect((await fetch(`${url}/spin`)).status).toBe(401);
  expect((await fetch(`${url}/spin`, { headers: { "test-account": "501" } })).status).toBe(403);
  expect((await fetch(`${url}/unknown`, { headers: { "test-account": "500" } })).status).toBe(404);
  const result = await fetch(`${url}/spin`, { headers: { "test-account": "500", Range: "bytes=0-3" } });
  expect(result.status).toBe(206);
  expect(result.headers.get("content-type")).toContain("audio/wav");
  expect(await result.text()).toBe("RIFF");
});
