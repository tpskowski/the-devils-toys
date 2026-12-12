import { zipSync, strToU8 } from "fflate";
import { readdirSync } from "node:fs";
import { projectFile } from "./paths.js";
import { digest, themeCompilerRevision } from "./theme-bundle.js";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { DEFAULT_DICE_PREFERENCES, diceAppearance, parseTheme, themeCss } from "@devils-toys/shared";
import { db } from "./db.js";
import { managementRouter } from "./management.js";
import { sessionRouter } from "./session-routes.js";
import { dice3dRouter, readDicePreferences } from "./dice-3d.js";
import { diceForRoll, hasTheme, hasDiceTheme, installedThemes } from "./themes.js";
import { fetchThemeBytes } from "./system-sources.js";
import { config } from "./config.js";
import { installToybox } from "./test-fixture.js";
import type { AuthedRequest } from "./auth.js";

const theme = parseTheme(
  JSON.parse(readFileSync(new URL("../../fixtures/harbor.theme.json", import.meta.url), "utf8"))
);
const app = express();
app.use(express.json(), (req: AuthedRequest, _res, next) => {
  const admin = req.headers.admin === "true";
  if (req.headers.guest !== "true")
    req.account = { id: 1, isAdmin: admin, role: admin ? "admin" : "gm", username: "user" };
  next();
});
app.use(managementRouter, sessionRouter, dice3dRouter);
const server = createServer(app);
let base: string;
beforeAll(async () => {
  installToybox();
  db.exec("INSERT INTO accounts (id,username,password_hash) VALUES (1,'user','unused')");
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing listener");
  base = "http://127.0.0.1:" + addr.port;
});
afterAll(() => {
  server.close();
});
const route = "/management/themes";
const request = (path: string, body?: unknown, admin = true, method = "POST") =>
  fetch(base + path, {
    method,
    headers: { admin: String(admin), "content-type": "application/json" },
    body: JSON.stringify(body)
  });

const replace = (expected: typeof theme, next: typeof theme, admin = true) =>
  request(route + "/" + expected.id, { expected, theme: next }, admin, "PUT");
const remove = (expected: typeof theme) => request(route + "/" + expected.id, { expected }, true, "DELETE");

it("limits all four actions to admins", async () => {
  expect((await replace(theme, theme, false)).status).toBe(403);
  expect((await request(route, theme, false)).status).toBe(403);
  expect((await request(route + "/preview", {}, false)).status).toBe(403);
  expect((await request(route + "/" + theme.id, undefined, false, "DELETE")).status).toBe(403);
});

it("previews a catalogue and a single web theme, checks redirects and caps the stream", async () => {
  const http = vi.spyOn(globalThis, "fetch");
  const fetchThemeBundle = async (url: string) => JSON.parse((await fetchThemeBytes(url, 512 * 1024)).toString("utf8"));

  try {
    http.mockResolvedValueOnce(Response.json([theme])).mockResolvedValueOnce(Response.json(theme));
    expect(await fetchThemeBundle(config.themeCatalogUrl)).toEqual([theme]);
    expect(await fetchThemeBundle("https://raw.githubusercontent.com/example/theme.json")).toEqual(theme);
    http.mockResolvedValueOnce(Response.redirect("https://unlisted.invalid/file"));
    await expect(fetchThemeBundle(config.themeCatalogUrl)).rejects.toThrow(/allowed host/);
    http.mockResolvedValueOnce(new Response(new Uint8Array(524289)));
    await expect(fetchThemeBundle(config.themeCatalogUrl)).rejects.toThrow(/larger/);
    expect(http).toHaveBeenCalledTimes(4);
  } finally {
    http.mockRestore();
  }
});

it("rejects duplicate installs and stale replacements or removals across admin sessions", async () => {
  const first = { ...theme, id: "installed-race" };
  const second = { ...first, name: "Second" };
  expect((await request(route, first)).status).toBe(200);
  expect((await request(route, second)).status).toBe(409);
  expect((await replace(first, second)).status).toBe(200);
  expect((await replace(first, { ...first, name: "Third" })).status).toBe(409);
  expect((await remove(first)).status).toBe(409);
  expect((await request(route + "/" + first.id, undefined, true, "DELETE")).status).toBe(400);
  expect(await (await fetch(base + "/themes")).json()).toContainEqual(second);
  expect((await remove(second)).status).toBe(204);
  expect((await replace(second, first)).status).toBe(409);
  expect(hasTheme(first.id)).toBe(false);
  expect(hasDiceTheme(first.id)).toBe(false);
});

it("installs all three kinds, resolves rolls, and rolls back incompatible replacements", async () => {
  const room = { ...theme, id: "installed-room", dice: undefined };
  const dice = { ...theme, id: "installed-dice", room: undefined };
  for (const entry of [theme, room, dice]) expect((await request(route, entry)).status).toBe(200);
  expect(hasTheme(dice.id)).toBe(false);
  expect(hasDiceTheme(room.id)).toBe(false);
  const status = await (await fetch(base + "/status")).json();
  expect(status.themes).toContain(room.id);
  expect(status.themes).not.toContain(dice.id);
  expect(status.installedThemes).toHaveLength(3);
  expect(themeCss(theme)).toContain("--surface:#192f3d");
  expect(diceAppearance(DEFAULT_DICE_PREFERENCES, theme.id, true, diceForRoll(theme.id))).toEqual(theme.dice);
  expect((await request("/me/dice", { theme: room.id }, true, "PATCH")).status).toBe(400);
  expect((await request("/me/dice", { theme: dice.id }, true, "PATCH")).status).toBe(200);
  expect(readDicePreferences(1).theme).toBe(dice.id);
  db.prepare("INSERT INTO rooms (name,system,theme,dice_3d_theme,created_by) VALUES ('Game','toybox',?,?,1)").run(
    theme.id,
    theme.id
  );
  for (const bad of [
    { ...theme, room: undefined },
    { ...theme, dice: undefined }
  ])
    expect((await replace(theme, bad)).status).toBe(409);
  expect((await remove(theme)).status).toBe(409);
  expect(installedThemes()).toContainEqual(theme);
  expect((await replace(theme, { ...theme, name: "New" })).status).toBe(200);
  expect(installedThemes()).toContainEqual({ ...theme, name: "New" });
  expect((await remove(dice)).status).toBe(204);
  expect(readDicePreferences(1).theme).toBe("room");
});

it("rejects built-in ids, CSS injection, malformed dice and empty themes", async () => {
  for (const input of [
    { ...theme, id: "grim" },
    { ...theme, room: { ...theme.room, colors: { ...theme.room!.colors, bg: "url(example)" } } },
    { ...theme, dice: { ...theme.dice, finish: "other" } },
    { id: theme.id, name: "empty" },
    { ...theme, css: "body{}" }
  ])
    expect((await request(route, input)).status).toBe(400);
});

it("previews an admin-only upload, commits reviewed bytes, and cleans up on replacement", async () => {
  const dir = projectFile("fixtures", "visual-theme");
  const raw = Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(projectFile(dir, name))]));
  const bytes = zipSync(raw);
  const upload = new FormData();
  upload.append("bundle", new Blob([Buffer.from(bytes)]), "sample.devilstheme.zip");
  const response = await fetch(base + route + "/preview", { method: "POST", body: upload, headers: { admin: "true" } });
  expect(response.status).toBe(200);
  const {
    themes: [preview]
  } = await response.json();
  const url = base + preview.dice.texture.slice(4);
  expect((await fetch(url)).status).toBe(404);
  expect((await fetch(url, { headers: { admin: "true" } })).status).toBe(200);
  expect((await request(route, preview)).status).toBe(400);
  const bundle = digest(bytes);
  expect((await request(route, { bundle })).status).toBe(200);
  expect((await fetch(url)).headers.get("content-type")).toBe("image/png");
  expect((await fetch(url, { headers: { guest: "true" } })).status).toBe(401);
  const face = preview.design.faces.match(/theme-assets\/[a-f0-9]{64}/)[0];
  const font = await fetch(base + "/" + face);
  expect(font.headers.get("content-type")).toBe("font/woff2");
  expect(Buffer.from(await font.arrayBuffer())).toEqual(raw["readout.woff2"]);

  const meta = installedThemes().find((t) => t.id === preview.id)!;
  expect(meta.design).toBeUndefined();
  expect(meta.designRef).toMatchObject({
    hash: bundle,
    compiler: themeCompilerRevision,
    version: preview.design.version
  });
  for (const endpoint of ["/status", "/themes"]) {
    const json = await (await fetch(base + endpoint)).json();
    const list = endpoint === "/themes" ? json : json.installedThemes;
    expect(list).toContainEqual(meta);
    expect(JSON.stringify(list)).not.toMatch(/@font-face|notices|looks|theme.css/);
  }
  const designUrl = base + "/themes/" + preview.id + "/design/" + bundle + "/" + themeCompilerRevision;
  expect((await fetch(designUrl, { headers: { guest: "true" } })).status).toBe(401);
  expect((await fetch(designUrl.replace(bundle, "0".repeat(64)))).status).toBe(404);
  const designResponse = await fetch(designUrl);
  expect(designResponse.headers.get("cache-control")).toContain("immutable");
  expect(await designResponse.json()).toEqual(preview.design);
  // Simulate an older compiler that targeted obsolete internal selectors.
  db.prepare("UPDATE theme_designs SET compiler=0,compiled=? WHERE theme_id=?").run(
    JSON.stringify({ ...preview.design, faces: "", looks: [] }),
    preview.id
  );
  expect(await (await fetch(designUrl)).json()).toEqual(preview.design);
  const updated = db.prepare("SELECT compiler, compiled,source FROM theme_designs WHERE theme_id=?").get(preview.id)!;
  expect(updated.compiler).toBe(themeCompilerRevision);
  expect(JSON.parse(String(updated.compiled))).toEqual(preview.design);
  expect(JSON.parse(String(updated.source)).sheets["theme.css"]).toContain('[data-ui="window"]');

  db.prepare("UPDATE theme_designs SET compiler=0,source=? WHERE theme_id=?").run(
    JSON.stringify({ ...JSON.parse(String(updated.source)), sheets: {} }),
    preview.id
  );
  expect((await fetch(designUrl)).status).toBe(422);
  expect(db.prepare("SELECT compiler,compiled FROM theme_designs WHERE theme_id=?").get(preview.id)).toMatchObject({
    compiler: 0,
    compiled: updated.compiled
  });
  db.prepare("UPDATE theme_designs SET source=? WHERE theme_id=?").run(updated.source, preview.id);
  const path = route + "/" + preview.id;
  expect(
    (await request(path, { expected: "0".repeat(64), theme: { ...theme, id: preview.id } }, true, "PUT")).status
  ).toBe(409);
  expect((await fetch(url)).status).toBe(200);
  db.prepare("INSERT INTO rooms (name,system,theme,dice_3d_theme,created_by) VALUES ('Rollback','toybox',?,?,1)").run(
    preview.id,
    preview.id
  );
  expect(
    (await request(path, { expected: bundle, theme: { ...theme, id: preview.id, dice: undefined } }, true, "PUT"))
      .status
  ).toBe(409);
  expect(installedThemes()).toContainEqual(meta);
  expect(await (await fetch(designUrl)).json()).toEqual(preview.design);
  expect((await fetch(url)).status).toBe(200);
  db.prepare("DELETE FROM rooms WHERE theme=?").run(preview.id);
  expect((await request(path, { expected: bundle, theme: { ...theme, id: preview.id } }, true, "PUT")).status).toBe(
    200
  );
  expect((await fetch(url)).status).toBe(404);
  expect((await fetch(designUrl)).status).toBe(404);
  expect(db.prepare("SELECT 1 FROM theme_designs WHERE theme_id=?").get(preview.id)).toBeUndefined();
  expect((await remove({ ...theme, id: preview.id })).status).toBe(204);
});

it("keeps a previously installed compiled-only design usable until it is replaced", async () => {
  const id = "installed-previous";
  const design = {
    hash: "c".repeat(64),
    version: "1.0",
    preview: "/api/theme-assets/" + "c".repeat(64),
    notices: ["before"],
    faces: "",
    looks: [{ id: "default", name: "Default", css: {} }]
  };
  db.prepare("INSERT INTO theme_bundles(id,definition) VALUES (?,?)").run(id, JSON.stringify({ ...theme, id, design }));
  const meta = installedThemes().find((t) => t.id === id)!;
  expect(meta.designRef?.compiler).toBe(0);
  expect(meta.designRef?.preview).toBe(design.preview);
  expect(meta.design).toBeUndefined();
  expect(await (await fetch(base + "/themes/" + id + "/design/" + design.hash + "/0")).json()).toEqual(design);
  expect((await request(route + "/" + id, { expected: design.hash }, true, "DELETE")).status).toBe(204);
});
it("checks listing checksums, identity and versions before staging", async () => {
  const bytes = zipSync({ "theme.json": strToU8(JSON.stringify({ ...theme, format: 1, version: "1.0" })) });
  const entry = {
    id: theme.id,
    name: theme.name,
    version: "1.0",
    sha256: digest(bytes),
    url: "https://raw.githubusercontent.com/owner/repo/main/test.zip"
  };
  const original = globalThis.fetch;
  const mock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) =>
      input instanceof URL ? Promise.resolve(new Response(Buffer.from(bytes))) : original(input, init)
    );
  try {
    const inline = { ...theme, id: "installed-inline" };
    mock
      .mockImplementationOnce((input, init) => original(input, init))
      .mockResolvedValueOnce(Response.json([inline, entry]));
    const catalogue = await request(route + "/preview", { url: entry.url });
    expect(await catalogue.json()).toEqual({ themes: [inline], listings: [entry] });
    const direct = await request(route + "/preview", { url: entry.url });
    expect((await direct.json()).themes[0].design.hash).toBe(entry.sha256);
    for (const change of [{ version: "2" }, { sha256: "0".repeat(64) }, { id: "installed-wrong" }])
      expect((await request(route + "/preview", { entry: { ...entry, ...change } })).status).toBe(400);
    expect((await request(route + "/preview", { entry })).status).toBe(200);
  } finally {
    mock.mockRestore();
  }
});
