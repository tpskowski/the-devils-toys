import { readFileSync, readdirSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { expect, it } from "vitest";
import { readThemeBundle } from "./theme-bundle.js";
import { compileStyles } from "./theme-css.js";
import { visualCss, themeSample } from "@devils-toys/shared";
import { projectFile } from "./paths.js";
const dir = projectFile("fixtures", "visual-theme");
const fixture = Object.fromEntries(readdirSync(dir).map((file) => [file, readFileSync(projectFile(dir, file))]));
const pack = (changes: Record<string, Uint8Array> = {}) => Buffer.from(zipSync({ ...fixture, ...changes }));
const manifest = JSON.parse(fixture["theme.json"].toString());
const withManifest = (change: object) => pack({ "theme.json": strToU8(JSON.stringify({ ...manifest, ...change })) });

it("compiles scoped, self-contained variants and honors disabled effects", async () => {
  const { theme, assets } = await readThemeBundle(pack());
  const css = visualCss(theme, {});
  expect(css).toContain("@scope");
  expect(css).toContain("radial-gradient");
  expect(css).toContain("prefers-reduced-motion");
  expect(css).toContain("pointer-events:none");
  expect(css).toContain("@font-face");
  expect(css).toContain("cursor:url(");
  expect(css).toContain("/api/theme-assets/");
  expect(theme.design?.notices.join("")).toContain("SIL Open Font License");
  expect(assets.find((a) => a.mime === "font/woff2")?.bytes).toEqual(fixture["readout.woff2"]);
  expect(visualCss(theme, { variant: "orchid" })).toContain("--accent:#d9a8f8");
  expect(visualCss(theme, { variant: "gone" })).toBe(css);
  const disabled = visualCss(theme, { disabled: ["motion", "fonts", "effects", "cursors"] });
  for (const prop of ["@font-face", "cursor:url(", "animation:", "pointer-events:none", "box-shadow:"])
    expect(disabled).not.toContain(prop);
  expect(themeSample(theme)).toContain("default-src 'none'");
});
it("allows a variant to reuse base constants and reference a local frame", async () => {
  const dirFiles = {
    "theme.json": strToU8(
      JSON.stringify({ ...manifest, variants: [{ id: "framed", name: "Framed", stylesheets: ["variants/frame.css"] }] })
    ),
    "variants/frame.css": strToU8(
      '[data-ui="window"]{border-image-source:url(tile.png);border-image-slice:3;color:var(--theme-edge)}'
    )
  };
  const { theme } = await readThemeBundle(pack(dirFiles));
  expect(visualCss(theme, {})).not.toContain("border-image-source");
  expect(visualCss(theme, { variant: "framed" })).toContain('border-image-source:url("/api/theme-assets/');
});
it("accepts independent, asset-free room or dice packages", async () => {
  for (const section of [{ room: manifest.room }, { dice: { ...manifest.dice, texture: undefined } }]) {
    const input = { format: 1, version: "1", id: manifest.id, name: manifest.name, ...section };
    const result = await readThemeBundle(Buffer.from(zipSync({ "theme.json": strToU8(JSON.stringify(input)) })));
    expect(result.assets).toHaveLength(0);
    expect(result.theme.room).toEqual(section.room);
    expect(result.theme.dice).toEqual(section.dice);
  }
});

it("refuses dangerous archives, missing assets, oversized files and incompatible manifests", async () => {
  const link = pack();
  const offset = link.readUInt32LE(link.length - 6);
  link.writeUInt32LE(0xa1ff0000, offset + 38);
  for (const bytes of [
    link,
    pack({ "../bad": strToU8("escape") }),
    pack({ "client.js": strToU8("js") }),
    pack({ "tile.png": strToU8("<svg/>") }),
    pack({ "readout.woff2": Buffer.alloc(100) }),
    pack({ "extra.png": Buffer.alloc(4194305) }),
    withManifest({ minApi: 2 }),
    withManifest({ preview: "missing.png" }),
    withManifest({ script: "bad" })
  ]) {
    await expect(readThemeBundle(bytes)).rejects.toThrow();
  }
});
it.each([
  "@import 'bad';",
  "body{color:red}",
  '[data-ui="button"][value="abc"]{color:red}',
  "@font-face{src:url(file)}",
  "@keyframes blink{}",
  ...[
    "position:fixed",
    "display:none",
    "color:red!important",
    "background:image-set('bad' 1x)",
    "background:url(https://other.example/file)",
    "background:URL(/api/private)",
    "background:var(--private)",
    "background:attr(value)",
    "filter:url(#x)",
    "color:red; & span{color:red}",
    "background:u\\72l(bad)",
    "background: url(missing.png)",
    "font-family:local",
    "font-size:120px"
  ].map((p) => '[data-ui="button"]{' + p + "}")
])("refuses %s", (source) => {
  expect(() =>
    compileStyles([source], {
      image() {
        throw new Error("unknown asset");
      },
      families: new Map()
    })
  ).toThrow();
});
