import { themeColors, type InstalledTheme, type ThemeLook, type StyleGroup } from "./themes.js";

export interface ThemePreferences {
  variant?: string;
  disabled?: StyleGroup[];
}
export function themePreferences(id: string): ThemePreferences {
  try {
    const value = JSON.parse(localStorage.getItem("dt-visual:" + id) ?? "{}");
    return { variant: value?.variant, disabled: Array.isArray(value?.disabled) ? value.disabled : [] };
  } catch {
    return {};
  }
}
export function themeSafeMode() {
  return typeof location !== "undefined" && new URLSearchParams(location.search).get("safeTheme") === "1";
}

export function themeCss(theme: InstalledTheme) {
  return themeSafeMode() ? "" : visualCss(theme, themePreferences(theme.id));
}

export function themePaletteCss({ id, room }: InstalledTheme, look?: ThemeLook, selector = ".theme-" + id) {
  if (!room) return "";
  const colors = { ...room.colors, ...look?.colors };
  return (
    selector +
    "{color-scheme:" +
    (look?.scheme ?? room.scheme) +
    ";" +
    themeColors.map((k) => "--" + k + ":" + colors[k] + ";").join("") +
    "}"
  );
}

// Source selectors and values are compiled on the server. Only app-owned
// roots can activate rules. Previews have their own independent scope.
export function visualCss(theme: InstalledTheme, prefs: ThemePreferences, preview = false) {
  const { id, room, design } = theme;
  const look = design?.looks.find((item) => item.id === prefs.variant) ?? design?.looks[0];
  if (!room) return "";
  const root = preview
    ? ".theme-sample"
    : `:is(.workspace,.room-config,.standalone-rules,.tables-app).theme-${id}:not([data-theme-protected])`;
  let css = themePaletteCss(theme, look, preview ? root : undefined);
  const boundaries =
    "[data-theme-protected], [role=alertdialog], dialog, .danger-button, .danger-zone, .danger-text, .rc-danger, .rc-confirm-destructive, .wiki-danger, .library-delete-confirm, .character-entry-confirm, .tables-account, .modal:has(.danger-button,.appearance-settings,.room-destroy,.theme-options,[data-theme-protected]), .management-workspace";
  const scope = `@scope (${root}) to (${boundaries})`;
  // Scope limits stop selectors. Reset inherited styles and palette values too.
  if (!preview)
    css += `${root} :is(${boundaries}){
 --bg:#171717;--surface:#202020;--text:#eee;--muted:#ccc;--line:#777;--accent:#eea871;--button-text:#181818;--rail:#121212;--accent-soft:#56232a;--friendly:#83dfc2;--hostile:#ffa799;
 color-scheme:dark;color:var(--text);background:var(--surface);font:14px/1.45 Inter,system-ui,sans-serif;cursor:auto;text-shadow:none;letter-spacing:normal;text-transform:none
 }`;
  if (!design || !look) return css;
  const enabled = (key: StyleGroup) => !prefs.disabled?.includes(key);
  const styles = look.css;
  const effects = enabled("effects");
  const motion = effects && enabled("motion");
  if (motion)
    css += `@keyframes dt-theme-pulse{0%,100%{box-shadow:inset 0 0 0 1px var(--dt-glow)}50%{box-shadow:inset 0 0 8px 1px var(--dt-glow)}}`;
  css += `@media not (forced-colors:active){${enabled("fonts") ? design.faces : ""}${scope}{
 ${styles.base ?? ""}
 ${enabled("fonts") ? (styles.fonts ?? "") : ""}
 ${enabled("cursors") ? (styles.cursors ?? "") : ""}
 ${effects ? (styles.effects ?? "") : ""}
 ${effects && enabled("graphics") ? (styles.graphics ?? "") : ""}
 ${motion ? `@media (prefers-reduced-motion:no-preference){${styles.motion ?? ""}}` : ""}
 }}`;
  return css;
}
