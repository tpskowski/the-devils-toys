import { z } from "zod";
import { themeColors } from "@devils-toys/shared";
export { themeCompilerRevision } from "./theme-grammar.js";
export { THEME_API as themeApi } from "@devils-toys/shared";
const file = z
  .string()
  .max(150)
  .regex(/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$/);
const id = z.string().regex(/^installed-[a-z][a-z0-9-]{0,47}$/);
const name = z.string().trim().min(1).max(64);
const version = z.string().regex(/^\d{1,6}(?:\.\d{1,6}){0,3}$/);
const url = z
  .string()
  .url()
  .max(2048)
  .regex(/^https:\/\//);
const color = z.string().regex(/^#[a-fA-F0-9]{6}$/);
const colors = z
  .object(
    Object.fromEntries(themeColors.map((key) => [key, color])) as Record<(typeof themeColors)[number], typeof color>
  )
  .strict();
const scheme = z.enum(["light", "dark"]);
const metadata = {
  id,
  name,
  version,
  description: z.string().max(1024).optional(),
  author: z.string().max(200).optional(),
  license: z.string().max(200).optional(),
  minApi: z.number().int().positive().optional()
};
export const listingSchema = z
  .object({
    ...metadata,
    url,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    preview: url.optional(),
    releaseNotes: z.string().max(2048).optional()
  })
  .strict();
export const fontRoles = [
  "application",
  "heading",
  "body",
  "button",
  "menu-item",
  "display",
  "condensed",
  "numeric",
  "mono",
  "dice-result",
  "label",
  "multilingual"
] as const;
const family = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,31}$/);
const look = {
  stylesheets: z.array(file).max(8).optional(),
  typography: z.record(z.enum(fontRoles), family).optional(),
  icons: z.record(z.enum(["dice", "menu", "book", "add", "save", "search"]), file).optional(),
  effects: z
    .object({
      scanlines: z.number().min(0).max(0.09).optional(),
      vignette: z.number().min(0).max(0.25).optional(),
      pulse: color.optional(),
      corners: z.enum(["cut", "round", "plain"]).optional(),
      segments: z.number().int().min(2).max(40).optional()
    })
    .strict()
    .optional()
};
export const manifestSchema = z
  .object({
    format: z.literal(1),
    ...metadata,
    ...look,
    homepage: url.optional(),
    source: url.optional(),
    copyright: z.string().max(512).optional(),
    preview: file.optional(),
    notices: z.array(file).max(16).optional(),
    room: z.object({ scheme, colors }).strict().optional(),
    dice: z
      .object({
        body: color,
        ink: color,
        accent: color,
        finish: z.enum(["matte", "satin", "gloss"]),
        texture: file.optional()
      })
      .strict()
      .optional(),
    assets: z
      .array(
        z
          .object({ path: file, license: z.string().max(512).optional(), credit: z.string().max(512).optional() })
          .strict()
      )
      .max(96)
      .optional(),
    fonts: z
      .array(
        z
          .object({
            family,
            path: file,
            weight: z.number().int().min(100).max(900).optional(),
            style: z.enum(["normal", "italic"]).optional(),
            fallback: z.enum(["serif", "sans-serif", "monospace", "system-ui"]).optional()
          })
          .strict()
      )
      .max(24)
      .optional(),
    variants: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
            name,
            colors: colors.partial().optional(),
            scheme: scheme.optional(),
            ...look
          })
          .strict()
      )
      .max(8)
      .optional()
  })
  .strict();
export type ThemeManifest = z.infer<typeof manifestSchema>;
