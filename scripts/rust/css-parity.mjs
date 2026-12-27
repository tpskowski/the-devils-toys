// Replay identical, already decoded assets through both theme compilers.
// This makes every byte of the CSS, design JSON and HTML comparable despite
// the services' different image encoders.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import path from "node:path";
import { zipSync } from "fflate";
import { compileThemeDesign, readThemeBundle, themeCompilerRevision } from "../../server/src/theme-bundle.ts";
import { themeHooks } from "../../server/src/theme-hooks.ts";
import { paints, fonts, states } from "../../server/src/theme-grammar.ts";
import { themeSample } from "../../shared/src/theme-sample.ts";

const fixture = "fixtures/visual-theme";
const files = {};
for (const p of await readdir(fixture)) files[p] = await readFile(path.join(fixture, p));
const { theme, source } = await readThemeBundle(Buffer.from(zipSync(files)));
const { hash, notices } = theme.design;
const child = spawn(path.resolve(process.argv[2]), ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const closed = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let checked = 0,
  accepted = 0;
function equal(label, a, b) {
  if (a === b) return;
  let i = 0;
  while (i < a.length && a[i] === b?.[i]) i++;
  throw Error(
    label +
      " at " +
      i +
      ": " +
      JSON.stringify([a.slice(Math.max(0, i - 12), i + 60), b?.slice(Math.max(0, i - 12), i + 60)])
  );
}
async function test(input, variant, want) {
  const label = "Stylesheet " + ++checked;
  let design, preview, failure;
  try {
    design = compileThemeDesign(input, hash, notices);
    preview = themeSample({ ...theme, room: input.manifest.room, design }, { variant });
  } catch (e) {
    failure = e.message;
  }
  if (want !== undefined) assert.equal(!failure, want, "Test setup for " + label + ": " + failure);
  child.stdin.write(JSON.stringify(["theme.compile", [input, hash, notices, variant]]) + "\n");
  const next = await lines.next();
  assert(!next.done, "Native process stopped on " + label);
  const { value, error } = JSON.parse(next.value);
  assert.equal(error, failure, label + " rejection");
  if (!failure) {
    accepted++;
    assert.equal(value.revision, themeCompilerRevision);
    equal(label + " design", JSON.stringify(design), JSON.stringify(value.design));
    equal(label + " HTML", preview, value.preview);
  }
}
const copy = () => structuredClone(source);
async function css(sheet, want) {
  const next = copy();
  next.sheets["theme.css"] = sheet;
  await test(next, "orchid", want);
}
const rule = (body, ui = "button") => '[data-ui="' + ui + '"]{' + body + "}";
try {
  for (const variant of [undefined, "orchid", "missing"]) await test(source, variant, true);
  const diceOnly = copy();
  delete diceOnly.manifest.room;
  await test(diceOnly, undefined, true);
  for (const k of Object.keys(themeHooks)) await css(rule("color:#abcd", k), true);
  for (const k of [...Object.keys(states), "unknown"])
    await css('[data-ui="button"][data-state="' + k + '"]:hover{color:blue}', k !== "unknown");
  for (const key of ["health", "relation", "combat", "turn", "level"])
    for (const suffix of ["active", "disabled", "focus-visible", "checked", "focus-within"])
      await css('[data-ui="button"][data-' + key + '="active"]:' + suffix + "{color:#eee}", true);
  for (const prop of [
    ...paints,
    ...fonts,
    "stroke",
    "stroke-width",
    "fill",
    "cursor",
    "text-shadow",
    "transition",
    "box-shadow",
    "position",
    "display"
  ])
    await css(rule(prop + ":var(--text)"));
  for (const body of [
    "color:var(--accent)",
    "background: url(tile.png) no-repeat #aaaaaa",
    'background-image: url("tile.png"),url(pointer.png)',
    "background-blend-mode:multiply",
    "border:solid 3px currentColor",
    "border-image-width:16px",
    "cursor:url(pointer.png) 3 15, auto",
    'cursor:url("pointer.png") 0 0,pointer',
    "letter-spacing:0.5px;font-size:12px;line-height:1.8;font-weight:900;font-style:italic",
    "font-family:Readout; font-variant-numeric:tabular-nums; text-transform:capitalize",
    "transition:color 100ms ease",
    "transition:box-shadow 300ms ease",
    "box-shadow: inset -16px 0 1px var(--accent), #123 .5px 1px",
    "text-shadow:currentColor 0 0 1px",
    "background-size:1.25px",
    "background:linear-gradient(to right,var(--accent),rgba(1,2,3,0.5))",
    "/* a */color:red; /* b */ color:blue;",
    "font-size:20px",
    "border:0",
    "background-position: 0 0; background-color:var(--progress)"
  ])
    await css(rule(body), true);
  for (const ui of ["display", "heading", "countdown"]) await css(rule("font-size:40px", ui), true);
  for (const ui of ["icon", "meter-art"])
    await css(rule("fill:var(--line);stroke:currentColor;stroke-width:3px", ui), true);
  await css(rule("--theme-ok:#abc", "application") + rule("color:var(--theme-ok)"), true);
  await css("@media (max-width: 640px) {" + rule("color:red;letter-spacing:0px") + "}", true);
  for (const raw of [
    "@import 'other';",
    "/*# sourceMappingURL=other */",
    "body{color:red}",
    "@font-face{src:url(file)}",
    "@keyframes blink{}",
    '[data-ui="bad"]{color:red}',
    '[data-ui="button"][value="abc"]{color:red}',
    "@media screen{" + rule("color:red") + "}",
    "@media (min-width:200px){@media (max-width:400px){}}",
    rule("color:red").repeat(4300),
    rule("a{color:red}"),
    rule("color;"),
    "/* unclosed",
    '[data-ui="button"]{color:red'
  ])
    await css(raw, false);
  for (const body of [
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
    "background:url(missing.png)",
    "font-family:local",
    "font-size:120px",
    "line-height:2",
    "font-size:11px",
    "background-size:.5px",
    "background:text",
    "color:DTASSET0Z",
    "color:url(tile.png)",
    "box-shadow:17px 0 0 #fff",
    "letter-spacing:-.2px",
    "border:7px solid red",
    "transition:background-color 50ms ease",
    "border-image:url(tile.png) / 10px",
    "border-image-width:17px",
    "--theme-x:#fff",
    "fill:currentColor",
    "stroke-width:3px",
    "color:var(--theme-x)",
    "color:var(--anything)",
    "color:" + "x".repeat(1501),
    "color:rgb(" + "x(".repeat(41) + ")",
    "color:red".padEnd(60, ";") + "unknown:0",
    "background:rgba(" + Array(65).fill("1").join(",") + ")",
    "text-shadow:0 0 rgba(0,0,0,.2)"
  ])
    await css(rule(body), false);
  for (const [valid, change] of [
    [true, (m) => (m.icons = { book: "tile.png", dice: "tile.png" })],
    [true, (m) => (m.typography.application = "Readout")],
    [true, (m) => (m.effects = { pulse: "#123456", corners: "plain", segments: 3, scanlines: 0.09, vignette: 0.25 })],
    [true, (m) => (m.preview = "tile.png")],
    [false, (m) => (m.typography.heading = "Unknown")],
    [false, (m) => (m.preview = "missing.png")],
    [false, (m) => (m.fonts[0].path = "tile.png")],
    [false, (m) => (m.variants[0].id = "default")],
    [false, (m) => (m.stylesheets = ["missing.css"])],
    [false, (m) => (m.stylesheets = ["wrong.txt"])]
  ]) {
    const next = copy();
    change(next.manifest);
    await test(next, "orchid", valid);
  }
  for (const constant of ["edge", "missing"]) {
    const next = copy();
    next.manifest.variants[0].stylesheets = ["extra.css"];
    next.sheets["extra.css"] = rule("color:var(--theme-" + constant + ")");
    await test(next, "orchid", constant === "edge");
  }
  console.log(
    "Compared",
    checked,
    "theme designs including",
    accepted,
    "byte-identical designs and previews and",
    checked - accepted,
    "rejections."
  );
} finally {
  child.stdin.end();
  await closed;
}
