// Compiled with the client. The native preview fills fixed slots in the
// application's own preview markup, with no installed HTML or scripting.
import { themeSample, themeColors, type InstalledTheme, type ThemeLook } from "@devils-toys/shared";
import { themeHooks, hook } from "../../server/src/theme-hooks.js";
import { states, paints, fonts, functions, variables } from "../../server/src/theme-grammar.js";
import { themeCompilerRevision } from "../../server/src/theme-manifest.js";

export function themeGrammar() {
  const empty = { id: "installed-preview", name: "Preview" };
  type Room = NonNullable<InstalledTheme["room"]>;
  const colors = Object.fromEntries(themeColors.map((k) => [k, "@@color-" + k + "@@"])) as Room["colors"];
  const css: ThemeLook["css"] = {
    base: "@@base@@",
    effects: "@@effects@@",
    graphics: "@@graphics@@",
    fonts: "@@fonts@@",
    motion: "@@motion@@",
    cursors: "@@cursors@@"
  };
  const html = themeSample({
    ...empty,
    room: { scheme: "light", colors },
    design: {
      hash: "",
      version: "1",
      notices: [],
      faces: "@@faces@@",
      looks: [{ id: "default", name: "Default", css }]
    }
  }).replace("color-scheme:light;", "color-scheme:@@scheme@@;");
  for (const k of ["scheme", "faces", ...Object.keys(css), ...themeColors.map((k) => "color-" + k)]) {
    if (!html.includes("@@" + k + "@@")) throw Error("Update native theme preview slot " + k);
  }
  return {
    revision: themeCompilerRevision,
    preview: html,
    blank: themeSample(empty),
    hooks: Object.fromEntries(Object.keys(themeHooks).map((k) => [k, hook(k)])),
    states,
    paints: [...paints],
    fonts: [...fonts],
    functions: [...functions],
    variables: [...variables],
    colors: themeColors
  };
}
