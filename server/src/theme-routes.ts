import express from "express";
import multer from "multer";
import { z } from "zod";
import { parseTheme, type InstalledTheme } from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { config } from "./config.js";
import { fetchThemeBytes } from "./system-sources.js";
import { changeTheme, ThemeConflict } from "./themes.js";
import { broadcastThemesChanged } from "./realtime.js";
import { digest, imageAsset, readThemeBundle, themeLimit, type Asset, type ThemeSource } from "./theme-bundle.js";
import { listingSchema, themeApi } from "./theme-manifest.js";
import { stageTheme, stagedTheme, forgetPreview } from "./theme-preview.js";

export const themeRouter = express.Router();
themeRouter.use(requireAuth, (req: AuthedRequest, res, next) => {
  if (!req.account!.isAdmin) return res.status(403).json({ error: "Only admins can manage themes." });
  next();
});
function invalid(res: express.Response, error: unknown) {
  const message =
    error instanceof z.ZodError
      ? error.issues.map((i) => i.path.join(".") + " " + i.message).join("; ")
      : (error as Error).message;
  res.status(400).json({ error: message.slice(0, 1000) });
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fields: 0, fileSize: themeLimit }
}).single("bundle");
themeRouter.post(
  "/preview",
  (req, res, next) => upload(req, res, (error) => (error ? invalid(res, error) : next())),
  async (req: AuthedRequest, res) => {
    try {
      const entry = req.body?.entry ? listingSchema.parse(req.body.entry) : undefined;
      if (entry && (entry.minApi ?? 1) > themeApi) throw new Error("This theme needs API " + entry.minApi);
      const url = entry?.url ?? req.body?.url ?? config.themeCatalogUrl;
      if (!req.file && (typeof url !== "string" || !url || url.length > 2048)) throw new Error("Provide a theme URL.");
      const data = req.file?.buffer ?? (await fetchThemeBytes(url, themeLimit));
      if (entry && digest(data) !== entry.sha256) throw new Error("Theme SHA-256 mismatch. Refresh the catalogue.");
      if (entry || req.file || data[0] === 80) {
        const bundle = await readThemeBundle(data);
        if (entry && (entry.id !== bundle.theme.id || entry.version !== bundle.theme.design!.version))
          throw new Error("Catalogue id or version differs from the bundle.");
        stageTheme(req.account!.id, bundle);
        return res.json({ themes: [bundle.theme] });
      }
      if (data.length > 512 * 1024) throw new Error("Theme JSON exceeds 512 KiB.");
      const json = JSON.parse(data.toString("utf8"));
      const themes: InstalledTheme[] = [],
        listings: z.infer<typeof listingSchema>[] = [];
      const ids = new Set<string>();
      for (const item of Array.isArray(json) ? json : [json]) {
        if (item?.url) listings.push(listingSchema.parse(item));
        else themes.push(parseTheme(item));
        if (ids.has(item.id) || ids.size >= 200) throw new Error("Use up to 200 distinct theme ids.");
        ids.add(item.id);
      }
      res.json({ themes, listings });
    } catch (error) {
      invalid(res, error);
    }
  }
);

themeRouter.post("/image", async (req, res) => {
  try {
    const url = z.string().url().max(2048).parse(req.body?.url);
    const image = await imageAsset(await fetchThemeBytes(url, 1024 * 1024));
    res.set("X-Content-Type-Options", "nosniff").type(image.mime).send(image.bytes);
  } catch (error) {
    invalid(res, error);
  }
});

function manageTheme(req: AuthedRequest, res: express.Response) {
  let theme: InstalledTheme | undefined, expected: InstalledTheme | string | undefined;
  let assets: Asset[] = [];
  let source: ThemeSource | undefined;
  try {
    if (req.method !== "POST")
      expected =
        typeof req.body?.expected === "string"
          ? z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .parse(req.body.expected)
          : parseTheme(req.body?.expected);
    if (req.method !== "DELETE") {
      if (req.body?.bundle)
        ({ theme, assets, source } = stagedTheme(req.account!.id, z.string().parse(req.body.bundle)));
      else theme = parseTheme(expected ? req.body?.theme : req.body);
    }
  } catch (error) {
    return invalid(res, error);
  }
  const id = String(req.params.id ?? theme?.id);
  if ((theme && theme.id !== id) || (expected && typeof expected !== "string" && expected.id !== id))
    return res.status(400).json({ error: "The theme id must match the installed theme." });
  try {
    changeTheme(id, theme, expected, assets, source);
  } catch (error) {
    if (error instanceof ThemeConflict) return res.status(409).json({ error: error.message });
    throw error;
  }
  if (theme?.design) forgetPreview(req.account!.id, theme.design.hash);
  broadcastThemesChanged();
  return theme ? res.json({ theme }) : res.sendStatus(204);
}
themeRouter.post("/", manageTheme);
themeRouter.put("/:id", manageTheme);
themeRouter.delete("/:id", manageTheme);
