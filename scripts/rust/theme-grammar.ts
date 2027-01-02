// Shared allowlist for TypeScript and the native theme compiler.
import { themeColors } from "@devils-toys/shared";

export const themeCompilerRevision = 1;

export const states: Record<string, string> = {
  active: ":is(.active,:active,[data-state=active],[aria-pressed=true])",
  selected:
    ":is(.selected,.is-current,.room-active,.active,[data-filled=true],[aria-selected=true],[aria-pressed=true],[data-state=selected],:checked)",
  disabled: ":is(:disabled,[aria-disabled=true])",
  warning: ":is([data-state=warning],.form-error,.room-config-error,[role=alert])",
  critical: "[data-state=critical]",
  success: "[data-state=success]",
  failure: "[data-state=failure]",
  loading: ":is([aria-busy=true],[data-state=loading])"
};
export const paints = new Set(
  "background background-color background-image background-size background-position background-repeat background-blend-mode color accent-color caret-color scrollbar-color border border-color border-style border-width border-radius border-top border-right border-bottom border-left border-image border-image-source border-image-slice border-image-repeat border-image-width image-rendering text-decoration-color text-decoration-style".split(
    " "
  )
);
export const fonts = new Set(
  "font-family font-size font-weight font-style letter-spacing line-height text-transform font-variant-numeric".split(
    " "
  )
);
export const functions = new Set(
  "linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient rgb rgba hsl hsla var".split(
    " "
  )
);
export const variables = new Set<string>([...themeColors, "health-percent", "resource-percent", "progress"]);
