import postcss from "postcss";
import { themeColors, type ThemeLook, type StyleGroup } from "@devils-toys/shared";
import { hook } from "./theme-hooks.js";

const states: Record<string, string> = {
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
function selector(input: string) {
  const m =
    /^\[data-ui="([a-z-]+)"\](?:\[data-(state|health|relation|combat|turn|level)="([a-z-]+)"\])?(?::(hover|active|focus-visible|focus-within|disabled|checked))?$/.exec(
      input
    );
  if (!m) throw new Error('Use one semantic selector such as [data-ui="button"]:hover');
  const [, name, key, value, pseudo] = m;
  const suffix =
    key === "state"
      ? Object.hasOwn(states, value)
        ? states[value]
        : undefined
      : key
        ? "[data-" + key + '="' + value + '"]'
        : "";
  if (suffix === undefined) throw new Error("Unknown state: " + value);
  return { name, target: hook(name) + suffix + (pseudo ? ":" + pseudo : "") };
}
const paints = new Set(
  "background background-color background-image background-size background-position background-repeat background-blend-mode color accent-color caret-color scrollbar-color border border-color border-style border-width border-radius border-top border-right border-bottom border-left border-image border-image-source border-image-slice border-image-repeat border-image-width image-rendering text-decoration-color text-decoration-style".split(
    " "
  )
);
const fonts = new Set(
  "font-family font-size font-weight font-style letter-spacing line-height text-transform font-variant-numeric".split(
    " "
  )
);
const functions = new Set(
  "linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient rgb rgba hsl hsla var".split(
    " "
  )
);
const variables = new Set<string>([...themeColors, "health-percent", "resource-percent", "progress"]);
const pixel = /^-?(?:\d+\.?\d*|\.\d+)px$/;

export interface StylingContext {
  image: (file: string, cursor?: boolean) => string;
  families: Map<string, string>;
  constants?: Set<string>;
}
export function compileStyles(sources: string[], ctx: StylingContext, css: ThemeLook["css"] = {}) {
  const constants = ctx.constants ?? new Set<string>();
  let length = 0;
  function emit(group: StyleGroup, target: string, body: string, media: string) {
    const rule = target + "{" + body + "}";
    const text = media ? "@media " + media + "{" + rule + "}" : rule;
    if ((length += text.length) > 256 * 1024) throw new Error("Theme styles exceed 256 KiB.");
    css[group] = (css[group] ?? "") + text;
  }
  function rules(nodes: postcss.ChildNode[], media = "") {
    for (const rule of nodes) {
      if (rule.type === "comment") continue;
      if (
        rule.type === "atrule" &&
        rule.name === "media" &&
        !media &&
        rule.nodes &&
        /^\((?:max|min)-width:\s*\d{2,4}px\)$/.test(rule.params)
      ) {
        rules(rule.nodes, rule.params);
        continue;
      }
      if (rule.type !== "rule")
        throw new Error(
          "Only semantic rules and width media queries are supported. Use the manifest for fonts, motion and imports."
        );
      const { name, target } = selector(rule.selector);
      const groups: Partial<Record<StyleGroup, string>> = {};
      for (const d of rule.nodes) {
        if (d.type === "comment") continue;
        if (d.type !== "decl" || d.important) throw new Error("Nested rules and !important are unsupported.");
        const prop = d.prop;
        let v = d.value;
        const reject = (): never => {
          throw new Error("Unsupported " + prop + " at CSS line " + d.source?.start?.line + ": " + v.slice(0, 100));
        };
        if (v.length > 1500 || prop.length > 64 || /[\x00-\x08\\;{}<>!@]/.test(v)) reject();
        let group: StyleGroup = "base";
        if (/^--theme-[a-z][a-z0-9-]{0,40}$/.test(prop)) {
          if (name !== "application" || !/^#[\da-fA-F]{3,8}$/.test(v)) reject();
          constants.add(prop.slice(2));
        } else if (["stroke", "fill", "stroke-width"].includes(prop)) {
          if (!["icon", "meter-art"].includes(name)) reject();
          if (prop === "stroke-width") {
            if (!/^[1-3]px$/.test(v)) reject();
          } else if (
            !/^(currentColor|#[a-fA-F0-9]{6})$/.test(v) &&
            !themeColors.some((color) => v === "var(--" + color + ")")
          )
            reject();
        } else if (prop === "cursor") {
          const match = /^url\("?([a-zA-Z0-9._/-]+)"?\)\s+(\d{1,2})\s+(\d{1,2}),\s*(pointer|default|auto)$/.exec(v);
          if (!match) return reject();
          v = 'url("' + ctx.image(match[1], true) + '") ' + match[2] + " " + match[3] + ", " + match[4];
          group = "cursors";
        } else if (fonts.has(prop)) {
          group = "fonts";
          if (prop === "font-family") {
            const family = ctx.families.get(v);
            if (!family) return reject();
            v = family;
          } else if (prop === "font-size") {
            if (
              !/^\d+px$/.test(v) ||
              parseFloat(v) < 12 ||
              parseFloat(v) >
                (["display", "heading", "window-title", "dice-result", "countdown"].includes(name) ? 40 : 20)
            )
              reject();
          } else if (prop === "letter-spacing") {
            if (!pixel.test(v) || !(parseFloat(v) >= 0 && parseFloat(v) <= 2)) reject();
          } else if (prop === "line-height") {
            if (!/^1(?:\.\d+)?$/.test(v) || Number(v) < 1.1 || Number(v) > 1.8) reject();
          } else if (!/^(normal|italic|bold|uppercase|lowercase|capitalize|none|tabular-nums|[1-9]00)$/.test(v))
            reject();
        } else if (prop === "transition") {
          if (!/^(color|background-color|border-color|box-shadow) (?:1\d\d|2\d\d|300)ms ease$/.test(v)) reject();
          group = "motion";
        } else {
          if (prop === "text-shadow" || prop === "box-shadow") group = "effects";
          else if (!paints.has(prop)) reject();
          if (prop === "background-blend-mode") group = "graphics";
          if (
            prop.startsWith("border") &&
            !prop.startsWith("border-image") &&
            prop !== "border-radius" &&
            !v
              .split(/\s+/)
              .every((token) =>
                /^(none|solid|dotted|dashed|double|transparent|currentColor|0|[0-6]px|#[\da-fA-F]{3,8}|var\(--[\w-]+\))$/.test(
                  token
                )
              )
          )
            reject();
          if (prop === "border-image" && v.includes("/")) reject();
          if (prop === "border-image-width" && !/^(?:[1-9]|1[0-6])px$/.test(v)) reject();
          // Validate the complete value, including nested functions. Remove only
          // whole, literal local URL tokens; no quotes or escapes survive.
          const urls: string[] = [];
          if (v.includes("DTASSET")) reject();
          v = v.replace(/url\("?([a-zA-Z0-9._/-]+)"?\)/g, (_, file) => {
            if (!["background", "background-image", "border-image", "border-image-source"].includes(prop)) reject();
            return "DTASSET" + (urls.push(ctx.image(file)) - 1) + "Z";
          });
          if (!/^[\w\s.,%#()+/-]+$/.test(v) || v.includes("/*") || v.includes("*/")) reject();
          if ((v.match(/\(/g)?.length ?? 0) > 40 || v.split(",").length > 64) reject();
          for (const m of v.matchAll(/([\w-]*)\(/g)) if (!functions.has(m[1])) reject();
          for (const m of v.matchAll(/--([\w-]+)/g)) if (!variables.has(m[1]) && !constants.has(m[1])) reject();
          if (group === "effects") {
            if (v.split(",").length > 12 || (v.includes("var(") && !/^(?:[^()]|var\(--[\w-]+\))*$/.test(v))) reject();
            for (const part of v.split(/\s+|,/))
              if (
                part &&
                !/^(inset|0|currentColor|transparent|#[\da-fA-F]{3,8}|var\(--[\w-]+\))$/.test(part) &&
                !(pixel.test(part) && Math.abs(parseFloat(part)) <= 16)
              )
                reject();
          }
          if (prop === "background" && /\btext\b/.test(v)) reject();
          if (prop === "background-size" && /(?:^|\s)0?\.\d/.test(v)) reject();
          v = v.replace(/DTASSET(\d+)Z/g, (_, i) => 'url("' + urls[i] + '")');
        }
        groups[group] = (groups[group] ?? "") + prop + ":" + v + "!important;";
      }
      for (const key of Object.keys(groups) as StyleGroup[]) emit(key, target, groups[key]!, media);
    }
  }
  for (const source of sources) {
    if (source.includes("\\") || source.includes("/*#") || source.includes("/*@"))
      throw new Error("CSS escapes and source maps are unsupported.");
    rules(postcss.parse(source, { from: undefined, map: false }).nodes);
  }
  return css;
}
