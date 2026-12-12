import { afterEach, expect, it, vi } from "vitest";
import {
  loadThemeDesign,
  watchActiveTheme,
  parseTheme,
  themeCss,
  themePreferences,
  type InstalledTheme
} from "@devils-toys/shared";
import harbor from "../../fixtures/harbor.theme.json";
import { packagedTexture } from "./dice-texture-assets";
import { meterStyle } from "./theme-state";
import { readPersonalThemeForRole } from "./personal-theme";

const theme: InstalledTheme = {
  ...parseTheme(harbor),
  design: {
    hash: "f".repeat(64),
    version: "1",
    notices: [],
    faces: "@font-face{}",
    looks: [
      { id: "default", name: "Default", css: {} },
      {
        id: "light",
        name: "Light",
        colors: { accent: "#fedcba" },
        css: { motion: "button{transition:color 200ms ease}" }
      }
    ]
  }
};
const texture = ("/api/theme-assets/" + "f".repeat(64)) as `/api/theme-assets/${string}`;
afterEach(() => vi.unstubAllGlobals());
it("restores per-theme preferences without changing another player's room", () => {
  const storage = {
    getItem: (key: string) =>
      key.startsWith("dt-visual:") ? JSON.stringify({ variant: "light", disabled: ["motion", "fonts"] }) : theme.id
  };
  vi.stubGlobal("localStorage", storage);
  expect(readPersonalThemeForRole("player", storage, 12, [theme.id])).toBe(theme.id);
  expect(readPersonalThemeForRole("player", storage, 12, [])).toBeUndefined();
  expect(readPersonalThemeForRole("gm", storage, 12, [theme.id])).toBeUndefined();
  const css = themeCss(theme);
  expect(css).toContain("--accent:#fedcba");
  expect(css).not.toMatch(/transition:|@font-face/);
  expect(css).toContain("data-theme-protected");
  vi.stubGlobal("localStorage", { getItem: () => "{bad" });
  expect(themePreferences(theme.id)).toEqual({});
  expect(themeCss(theme)).not.toContain("--accent:#fedcba");
});
it("bypasses all installed styles and packaged dice images in safe mode", () => {
  expect(packagedTexture(texture)).toBe(texture);
  expect(packagedTexture("/api/theme-assets/../other")).toBeUndefined();
  vi.stubGlobal("location", { search: "?safeTheme=1" });
  expect(themeCss(theme)).toBe("");
  expect(themeCss(parseTheme(harbor))).toBe("");
  expect(packagedTexture(texture)).toBeUndefined();
});
it("shares pending design requests and invalidates them by release and compiler", async () => {
  const design = theme.design!;
  const ref = { hash: design.hash, compiler: 1, version: design.version };
  const next = { ...design, hash: "a".repeat(64) };
  const get = vi
    .fn()
    .mockResolvedValueOnce(Response.json(design))
    .mockResolvedValueOnce(Response.json(design))
    .mockResolvedValueOnce(Response.json(next));
  vi.stubGlobal("fetch", get);
  await Promise.all([loadThemeDesign(theme.id, ref), loadThemeDesign(theme.id, ref)]);
  await loadThemeDesign(theme.id, ref);
  expect(get).toHaveBeenCalledTimes(1);
  await loadThemeDesign(theme.id, { ...ref, compiler: 2 });
  await loadThemeDesign(theme.id, { ...ref, hash: next.hash });
  expect(get.mock.calls.map(([url]) => url)).toEqual(
    [design.hash + "/1", design.hash + "/2", next.hash + "/1"].map(
      (suffix) => "/api/themes/" + theme.id + "/design/" + suffix
    )
  );
});
it("keeps palettes on failure, retries on focus and ignores responses after switching", async () => {
  vi.stubGlobal("window", new EventTarget());
  const design = { ...theme.design!, hash: "b".repeat(64) };
  const summary = {
    ...theme,
    design: undefined,
    designRef: { hash: design.hash, compiler: 1, version: design.version }
  };
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockReturnValueOnce(pending);
  vi.stubGlobal("fetch", get);
  const update = vi.fn();
  const stop = watchActiveTheme(summary, update);
  expect(update.mock.calls[0][0]).toContain("--accent:");
  expect(update.mock.calls[0][0]).toContain("[data-theme-protected]");
  expect(themeCss(parseTheme(harbor))).toContain("[data-theme-protected]");
  await expect(loadThemeDesign(summary.id, summary.designRef)).rejects.toThrow();
  window.dispatchEvent(new Event("focus"));
  expect(get).toHaveBeenCalledTimes(2);
  stop?.();
  finish(Response.json(design));
  await loadThemeDesign(summary.id, summary.designRef);
  expect(update).toHaveBeenCalledTimes(1);
  const release = watchActiveTheme(summary, update);
  await vi.waitFor(() => expect(update.mock.lastCall?.[0]).toContain("@font-face"));
  release?.();
  vi.stubGlobal("location", { search: "?safeTheme=1" });
  watchActiveTheme({ ...summary, designRef: { ...summary.designRef, compiler: 3 } }, update);
  expect(update).toHaveBeenLastCalledWith("");
  expect(get).toHaveBeenCalledTimes(2);
});
it("only supplies meter states for known finite readings and clamps percentages", () => {
  for (const n of [null, undefined, "", NaN, Infinity]) expect(meterStyle(n, 4, true)).toEqual({});
  expect(meterStyle(5, 0)).toEqual({});
  expect(meterStyle(1, 4, true)).toMatchObject({
    "data-health": "critical",
    style: { "--health-percent": "25%", "--progress": 0.25 }
  });
  expect(meterStyle(11, 10)).toMatchObject({ "data-level": "full", style: { "--resource-percent": "100%" } });
  expect(meterStyle(11, 10)["data-health"]).toBeUndefined();
});
