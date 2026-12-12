import { compileThemeDesign, themeCompilerRevision, type Asset, type ThemeSource } from "./theme-bundle.js";
import { isDeepStrictEqual } from "node:util";
import { DICE_THEMES, readInstalledTheme, type InstalledTheme, type ThemeDesign } from "@devils-toys/shared";
import { z } from "zod";
import { all, db, one } from "./db.js";

export function hasTheme(id: string) {
  return Boolean(one("SELECT 1 FROM themes WHERE id = ?", id));
}
export function hasDiceTheme(id: string) {
  return Boolean(one("SELECT 1 FROM dice_themes WHERE id = ?", id));
}
export const roomThemeSchema = z.string().refine(hasTheme, "Unknown room theme.");
export const roomDiceSchema = z.string().refine(hasDiceTheme, "Unknown dice theme.");

// Older installations only have compiled CSS. They keep working under revision
// zero until the administrator provides the original package again.
function summary(theme: InstalledTheme, compiler: number): InstalledTheme {
  const { design, ...palette } = theme;
  if (!design) return theme;
  const { hash, version, author, preview } = design;
  return { ...palette, designRef: { hash, version, author, preview, compiler } };
}
export function installedThemes() {
  return all<{ definition: string }>("SELECT definition FROM theme_bundles ORDER BY id").map((row) => {
    const theme = readInstalledTheme(JSON.parse(row.definition));
    if (theme.designRef) theme.designRef.compiler = themeCompilerRevision;
    return summary(theme, 0);
  });
}

// A package hash names the reviewed bytes, while the compiler revision names
// their interpretation. Never serve a different release to a stale tab.
export function installedDesign(id: string, hash: string, compiler: number): ThemeDesign | undefined | null {
  if (compiler === 0) {
    const row = one<{ definition: string }>("SELECT definition FROM theme_bundles WHERE id=?", id);
    const design: ThemeDesign | undefined = row && JSON.parse(row.definition).design;
    return design?.hash === hash ? design : undefined;
  }
  if (compiler !== themeCompilerRevision) return;
  const row = one<{ compiled: string; compiler: number; source: string | null }>(
    "SELECT compiled,compiler,CASE WHEN compiler<>? THEN source END AS source FROM theme_designs WHERE theme_id=? AND hash=?",
    compiler,
    id,
    hash
  );
  if (!row) return;
  const design: ThemeDesign = JSON.parse(row.compiled);
  if (row.source === null) return design;
  // Compile before writing. A newer installation or compiler in the other
  // process must never be overwritten by this read.
  let updated: ThemeDesign;
  try {
    updated = compileThemeDesign(JSON.parse(row.source), hash, design.notices);
  } catch {
    // A stricter compiler may reject old input. Keep the installation intact
    // for replacement and never fall back to serving obsolete CSS.
    return null;
  }
  if (row.compiler < compiler)
    db.prepare("UPDATE theme_designs SET compiled=?,compiler=? WHERE theme_id=? AND hash=? AND compiler=?").run(
      JSON.stringify(updated),
      compiler,
      id,
      hash,
      row.compiler
    );
  return updated;
}

export function diceForRoll(id: string) {
  if (!id.startsWith("installed-")) return DICE_THEMES;
  const row = one<{ definition: string }>("SELECT definition FROM theme_bundles WHERE id = ?", id);
  if (!row) return DICE_THEMES;
  const { name, dice } = readInstalledTheme(JSON.parse(row.definition));
  return dice ? { ...DICE_THEMES, [id]: { name, ...dice } } : DICE_THEMES;
}

// Each foreign key can reference only the palettes that actually exist.
// Dropping either half of a bundle is subject to the same checks as removal.
export class ThemeConflict extends Error {}

export function changeTheme(
  id: string,
  theme?: InstalledTheme,
  expected?: InstalledTheme | string,
  assets: Asset[] = [],
  source?: ThemeSource
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    // Read and compare under the same write lock as the mutation. The browser
    // sends the exact palette the administrator confirmed, including both halves.
    const current = one<{ definition: string }>("SELECT definition FROM theme_bundles WHERE id = ?", id);
    const stored = current && readInstalledTheme(JSON.parse(current.definition));
    if (!isDeepStrictEqual(stored?.designRef?.hash ?? stored?.design?.hash ?? stored, expected) || (!theme && !current))
      throw new ThemeConflict("This theme changed in another session. Review the installed themes and try again.");
    if (!theme) db.prepare("DELETE FROM theme_bundles WHERE id = ?").run(id);
    else {
      const record = summary(theme, themeCompilerRevision);
      db.prepare(
        "INSERT INTO theme_bundles(id,definition) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition"
      ).run(id, JSON.stringify(record));
      db.prepare("DELETE FROM theme_designs WHERE theme_id=?").run(id);
      if (theme.design) {
        if (!source) throw new Error("Missing theme source.");
        db.prepare("INSERT INTO theme_designs(theme_id,hash,compiler,source,compiled) VALUES(?,?,?,?,?)").run(
          id,
          theme.design.hash,
          themeCompilerRevision,
          JSON.stringify(source),
          JSON.stringify(theme.design)
        );
      }
    }
    db.prepare("DELETE FROM theme_assets WHERE theme_id = ?").run(id);
    const save = db.prepare("INSERT OR IGNORE INTO theme_assets(theme_id,hash,mime,bytes) VALUES (?,?,?,?)");
    for (const asset of assets) save.run(id, asset.hash, asset.mime, asset.bytes);
    for (const [table, enabled] of [
      ["themes", theme?.room],
      ["dice_themes", theme?.dice]
    ] as const) {
      if (enabled) db.prepare(`INSERT OR IGNORE INTO ${table} (id) VALUES (?)`).run(id);
      else db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    if (error instanceof Error && /FOREIGN KEY/.test(error.message))
      throw new ThemeConflict("A room still uses this palette. Change its room or dice theme first.");
    throw error;
  }
}
