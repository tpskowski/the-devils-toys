import { createHash } from "node:crypto";
import sharp from "sharp";
import { parseTheme, type InstalledTheme, type ThemeLook } from "@devils-toys/shared";
import { unzipBounded } from "./zip-memory.js";
import { refuseUnsafePaths } from "./zip-safety.js";
import { manifestSchema, themeApi, type ThemeManifest } from "./theme-manifest.js";
import { compileStyles } from "./theme-css.js";
import { hook } from "./theme-hooks.js";

export const themeLimit = 8 * 1024 * 1024;
export const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export interface Asset {
  hash: string;
  mime: string;
  bytes: Buffer;
  width?: number;
  height?: number;
}
// Keep the declarative inputs for recompilation. Binary data lives only in theme_assets.
export interface ThemeSource {
  manifest: ThemeManifest;
  sheets: Record<string, string>;
  assets: [string, Omit<Asset, "bytes">][];
}
export interface ThemePackage {
  source: ThemeSource;
  theme: InstalledTheme;
  assets: Asset[];
}
function check(pass: unknown, message: string): asserts pass {
  if (!pass) throw new Error(message);
}
// fflate does not expose Unix mode bits. Accept single-disk, ordinary ZIP
// files only. The streaming reader also verifies local names and actual sizes.
function preflight(bytes: Buffer) {
  check(bytes.length <= themeLimit, "Theme ZIP exceeds 8 MiB.");
  let end = bytes.length - 22;
  while (
    end >= Math.max(0, bytes.length - 65557) &&
    (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)
  )
    end--;
  check(end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end + 4) === 0, "Invalid theme ZIP.");
  const count = bytes.readUInt16LE(end + 10);
  check(count <= 128 && count === bytes.readUInt16LE(end + 8), "Theme ZIP must contain at most 128 entries.");
  let p = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && bytes.readUInt32LE(p) === 0x02014b50, "Invalid ZIP directory.");
    const kind = bytes.readUInt32LE(p + 38) >>> 28;
    check(
      [0, 4, 8].includes(kind) && !(bytes.readUInt16LE(p + 8) & 1),
      "Links, special files and encryption are forbidden."
    );
    check(bytes.readUInt32LE(p + 24) <= 4 * 1024 * 1024, "Theme file exceeds 4 MiB.");
    p += 46 + bytes.readUInt16LE(p + 28) + bytes.readUInt16LE(p + 30) + bytes.readUInt16LE(p + 32);
  }
  check(p === end, "Malformed theme directory.");
}

export async function imageAsset(bytes: Buffer, ext?: string): Promise<Asset> {
  const raster =
    bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
    bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) ||
    (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP");
  check(raster, "Expected a PNG, JPEG or WebP image.");
  const image = sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: "warning" });
  const { format, width, height, pages } = await image.metadata();
  check(
    ["png", "jpeg", "webp"].includes(format) &&
      (!ext || format === (ext === "jpg" ? "jpeg" : ext)) &&
      width <= 4096 &&
      height <= 4096 &&
      (pages ?? 1) === 1,
    "Use a static PNG, JPEG or WebP up to 4096 × 4096."
  );
  // Decode and re-encode to strip extra payloads, animation and metadata.
  const clean = await image.toFormat(format).toBuffer();
  return { hash: digest(clean), mime: "image/" + format, bytes: clean, width, height };
}
function fontAsset(bytes: Buffer, ext: string): Asset {
  const w2 = ext === "woff2",
    size = w2 ? 48 : 44;
  check(
    bytes.length >= size &&
      bytes.toString("latin1", 0, 4) === (w2 ? "wOF2" : "wOFF") &&
      bytes.readUInt32BE(8) === bytes.length &&
      [0x10000, 0x4f54544f].includes(bytes.readUInt32BE(4)) &&
      bytes.readUInt16BE(14) === 0,
    "Invalid WOFF header."
  );
  const tables = bytes.readUInt16BE(12),
    expanded = bytes.readUInt32BE(16);
  check(
    tables > 0 &&
      tables <= 128 &&
      expanded >= 12 + tables * 16 &&
      expanded <= 12 * 1024 * 1024 &&
      bytes.length >= size + tables * (w2 ? 2 : 20),
    "Invalid font table count or size."
  );
  if (w2)
    check(bytes.readUInt32BE(20) > 0 && bytes.readUInt32BE(20) <= bytes.length - size, "Invalid WOFF2 stream size.");
  else
    for (let n = 0; n < tables; n++) {
      const pos = size + 20 * n,
        offset = bytes.readUInt32BE(pos + 4),
        length = bytes.readUInt32BE(pos + 8),
        raw = bytes.readUInt32BE(pos + 12);
      check(
        offset >= size + tables * 20 &&
          length > 0 &&
          length <= raw &&
          raw <= expanded &&
          offset + length <= bytes.length,
        "Invalid WOFF table."
      );
    }
  return { hash: digest(bytes), mime: "font/" + ext, bytes };
}

// Only validated numbers and a hex colour enter these application-owned rules.
function addEffects(css: ThemeLook["css"], fx: NonNullable<ThemeManifest["effects"]>) {
  if (fx.corners === "cut")
    css.effects = (css.effects ?? "") + hook("window") + "{border-radius:9px!important;corner-shape:bevel!important}";
  if (fx.corners === "round") css.effects = (css.effects ?? "") + hook("window") + "{border-radius:10px!important}";
  if (fx.segments) {
    const step = 100 / fx.segments;
    css.effects =
      (css.effects ?? "") +
      `
      :is(.theme-progress,.combat-tracker-hp[data-health])::after {
        content:''; display:block; pointer-events:none; height:5px;
        background:repeating-linear-gradient(90deg,transparent 0 calc(${step}% - 2px),var(--rail) 0 ${step}%),
          linear-gradient(to right,var(--friendly) var(--health-percent,0%),var(--rail) 0);
      }`;
  }
  if (fx.pulse)
    css.motion =
      (css.motion ?? "") +
      `
      :is([data-health=critical],[data-state=warning],[data-state=critical]) {
        --dt-glow:${fx.pulse}; animation:dt-theme-pulse 3s ease-in-out infinite;
      }`;
  if (fx.scanlines || fx.vignette) {
    const header = ":is(.theme-example-window,.table-header,.tables-header)";
    css.graphics =
      (css.graphics ?? "") +
      `
      ${header}{position:relative}
      ${header}::after {
        content:''; position:absolute; inset:0; pointer-events:none; z-index:2;
        background:repeating-linear-gradient(0deg,rgb(0 0 0 / ${fx.scanlines ?? 0}) 0 1px,transparent 1px 4px),
          radial-gradient(ellipse,transparent 55%,rgb(0 0 0 / ${fx.vignette ?? 0}));
      }`;
  }
}

export async function readThemeBundle(bytes: Buffer): Promise<ThemePackage> {
  preflight(bytes);
  const files = unzipBounded(bytes, 20 * 1024 * 1024, 128, (names) => {
    refuseUnsafePaths(names, "theme");
    for (const path of names)
      check(
        path.length <= 150 && /^(?:[A-Za-z0-9_-]+\/)*(?:[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*)?$/.test(path) && path,
        "Invalid theme path: " + path
      );
  });
  const used = new Set<string>();
  function read(path: string, limit = 128 * 1024) {
    const data = files[path];
    check(data && data.length <= limit, "Missing or oversized theme file: " + path);
    used.add(path);
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  }
  const m = manifestSchema.parse(JSON.parse(read("theme.json", 65536)));
  check((m.minApi ?? 1) <= themeApi, "This bundle needs theme API " + m.minApi);
  const hash = digest(bytes);
  const { texture, ...dice } = m.dice ?? ({} as NonNullable<ThemeManifest["dice"]>);
  const theme = parseTheme({ id: m.id, name: m.name, room: m.room, dice: m.dice ? dice : undefined });
  const assets = new Map<string, Asset>();
  const notices: string[] = [];
  let size = 0;
  let pixels = 0;
  for (const a of m.assets ?? []) {
    const data = files[a.path];
    check(
      !assets.has(a.path) && data && data.length <= 4 * 1024 * 1024,
      "Missing, repeated or oversized asset: " + a.path
    );
    used.add(a.path);
    const ext = a.path.split(".").pop()!;
    const asset = ["woff", "woff2"].includes(ext)
      ? fontAsset(Buffer.from(data), ext)
      : await imageAsset(Buffer.from(data), ext);
    pixels += (asset.width ?? 0) * (asset.height ?? 0);
    check(pixels <= 32 * 1024 * 1024, "Theme images exceed 32 megapixels in total.");
    size += asset.bytes.length;
    check(size <= 20 * 1024 * 1024, "Decoded theme assets exceed 20 MiB.");
    assets.set(a.path, asset);
    if (a.credit || a.license) notices.push([a.path, a.credit, a.license].filter(Boolean).join(" · "));
  }
  for (const path of new Set([
    ...(m.notices ?? []),
    ...Object.keys(files).filter((n) => /^(LICENSE|THIRD-PARTY-NOTICES)(\.(md|txt))?$/.test(n))
  ])) {
    check(/(\.(md|txt)$|^LICENSE$|^THIRD-PARTY-NOTICES$)/.test(path), "Notices must be text.");
    notices.push(path + "\n" + read(path, 65536));
  }
  const sheets = new Set([...(m.stylesheets ?? []), ...(m.variants ?? []).flatMap((v) => v.stylesheets ?? [])]);
  const source: ThemeSource = {
    manifest: m,
    sheets: Object.fromEntries([...sheets].map((path) => [path, read(path)])),
    assets: [...assets].map(([path, { bytes, ...asset }]) => [path, asset])
  };
  for (const path of Object.keys(files))
    check((path.endsWith("/") && !files[path].length) || used.has(path), "Unexpected file: " + path);
  if (texture && theme.dice) {
    const a = assets.get(texture);
    check(a?.width && a.width === a.height && a.width <= 1024, "Dice need a square image up to 1024px.");
    theme.dice.texture = assetUrl(a);
  }
  theme.design = compileThemeDesign(source, hash, notices);
  return { theme, assets: [...assets.values()], source };
}

const assetUrl = (asset: Pick<Asset, "hash">): `/api/theme-assets/${string}` => `/api/theme-assets/${asset.hash}`;

// Bump when the hook adapter, CSS validation, or generated effects change.
export { themeCompilerRevision } from "./theme-manifest.js";
export function compileThemeDesign(source: ThemeSource, hash: string, notices: string[]) {
  const m = manifestSchema.parse(source.manifest);
  check((m.minApi ?? 1) <= themeApi, "Unsupported theme API.");
  const assets = new Map(source.assets);
  function image(file: string, cursor = false) {
    const a = assets.get(file);
    check(a?.width && a.height, "Undeclared image: " + file);
    if (cursor) check(a.mime === "image/png" && a.width <= 64 && a.height <= 64, "Cursors must be PNG up to 64 × 64.");
    return assetUrl(a);
  }
  const families = new Map<string, string>();
  let faces = "";
  for (const f of m.fonts ?? []) {
    const asset = assets.get(f.path);
    check(asset && asset.mime.startsWith("font/"), "Undeclared font: " + f.path);
    const name = "dt-" + hash.slice(0, 20) + "-" + f.family;
    faces +=
      "@font-face{font-family:" +
      name +
      ';src:url("' +
      assetUrl(asset) +
      '");font-style:' +
      (f.style ?? "normal") +
      ";font-weight:" +
      (f.weight ?? 400) +
      ";font-display:swap}";
    families.set(f.family, name + "," + (f.fallback ?? "system-ui"));
  }
  const looks: ThemeLook[] = [];
  const constants = new Set<string>();
  function stylesheet(path: string) {
    check(path.endsWith(".css"), "Stylesheets must end in .css.");
    check(Object.hasOwn(source.sheets, path), "Missing stylesheet: " + path);
    return source.sheets[path];
  }
  const base = compileStyles((m.stylesheets ?? []).map(stylesheet), { image, families, constants });
  for (const variant of [
    { id: "default", name: "Default" } as NonNullable<ThemeManifest["variants"]>[number],
    ...(m.variants ?? [])
  ]) {
    check(!looks.some((l) => l.id === variant.id), "Duplicate variant id.");
    const css = compileStyles(
      (variant.stylesheets ?? []).map(stylesheet),
      { image, families, constants: new Set(constants) },
      { ...base }
    );
    for (const [role, family] of Object.entries({ ...m.typography, ...variant.typography })) {
      check(families.has(family), "Unknown font family: " + family);
      const target =
        role === "application"
          ? ":is(button,input,textarea,select,label,p,li,td,th,span,a,div,section,article)"
          : hook(role);
      css.fonts = (css.fonts ?? "") + target + "{font-family:" + families.get(family) + "!important}";
    }
    for (const [icon, file] of Object.entries({ ...m.icons, ...variant.icons })) {
      css.base =
        (css.base ?? "") +
        hook("icon-" + icon) +
        '{background:center/contain no-repeat url("' +
        image(file) +
        '")!important;stroke:transparent!important}';
    }
    addEffects(css, { ...m.effects, ...variant.effects });
    looks.push({ id: variant.id, name: variant.name, scheme: variant.scheme, colors: variant.colors, css });
  }
  const design = {
    hash,
    version: m.version,
    description: m.description,
    author: m.author,
    license: m.license,
    homepage: m.homepage,
    source: m.source,
    copyright: m.copyright,
    notices,
    preview: m.preview ? image(m.preview) : undefined,
    faces,
    looks
  };
  check(Buffer.byteLength(JSON.stringify(design)) <= 768 * 1024, "Compiled theme exceeds 768 KiB.");
  return design;
}
