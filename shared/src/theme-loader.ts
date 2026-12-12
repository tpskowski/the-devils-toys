import type { InstalledTheme, ThemeDesign, ThemeDesignRef } from "./themes.js";
import { themeCss, themeSafeMode } from "./theme-styles.js";

// Share in-flight previews and room loads. Limit memory even in a very large catalogue.
const designs = new Map<string, Promise<ThemeDesign>>();
export function loadThemeDesign(id: string, ref: ThemeDesignRef) {
  const path = "/api/themes/" + encodeURIComponent(id) + "/design/" + ref.hash + "/" + ref.compiler;
  const existing = designs.get(path);
  if (existing) return existing;
  const pending = fetch(path)
    .then(async (response) => {
      if (!response.ok) throw new Error("Theme design unavailable.");
      const design: ThemeDesign = await response.json();
      if (design.hash !== ref.hash) throw new Error("Theme release changed.");
      return design;
    })
    .catch((error) => {
      if (designs.get(path) === pending) designs.delete(path);
      throw error;
    });
  if (designs.size >= 8) designs.delete(designs.keys().next().value!);
  designs.set(path, pending);
  return pending;
}

// Only the active room needs styles. Keep the palette while loading and
// ignore late responses from a room or release that has been switched out.
export function watchActiveTheme(theme: InstalledTheme | undefined, update: (css: string) => void) {
  if (!theme?.room || themeSafeMode()) {
    update("");
    return;
  }
  let active = true;
  let design = theme.design;
  const render = () => update(themeCss({ ...theme, design }));
  const load = () => {
    if (!theme.designRef || design) return;
    loadThemeDesign(theme.id, theme.designRef).then(
      (value) => {
        if (!active) return;
        design = value;
        render();
      },
      () => {
        /* Keep the local palette. A later focus or reconnect can retry. */
      }
    );
  };
  render();
  load();
  window.addEventListener("theme-preferences", render);
  window.addEventListener("storage", render);
  window.addEventListener("focus", load);
  window.addEventListener("themes-updated", load);
  return () => {
    active = false;
    window.removeEventListener("theme-preferences", render);
    window.removeEventListener("storage", render);
    window.removeEventListener("focus", load);
    window.removeEventListener("themes-updated", load);
  };
}
