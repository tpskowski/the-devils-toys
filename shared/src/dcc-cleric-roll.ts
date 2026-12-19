import { spellSettings } from "./dcc-legacy-spells.js";
export { spellSettings };
import { inferSpellBooks, dccSpellEntries, spellKey } from "./dcc-spell-entries.js";
import {
  type DccAdvancement,
  classProfile,
  dccInteger,
  dccSheetModifier,
  usesDccArcanePicker
} from "./dcc-advancement.js";

export const clericDice = [3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 30];
export function spellCastingStats(
  sheet: Record<string, unknown>,
  modifiers?: readonly number[],
  name = "",
  note = "",
  rules?: DccAdvancement
) {
  const level = dccInteger(sheet.casterLevel) ?? dccInteger(sheet.level) ?? 1;
  const profile = classProfile(rules, sheet.class);
  const settings = spellSettings(rules?.play);
  const arcane = usesDccArcanePicker(sheet.class, rules);
  const dice = rules?.combat?.dice ?? clericDice;
  const normal = rules?.combat?.baseDie ?? 20;
  const ability = profile?.promotion.castingAbility ?? (arcane ? "intelligence" : "personality");
  const abilityModifier = dccSheetModifier(sheet, ability, modifiers) ?? 0;
  const bonus =
    (dccInteger(arcane ? sheet.baseSpellCheck : sheet.spellCheck) ?? level + abilityModifier) +
    (arcane ? (dccInteger(sheet.dccArmorPenalty) ?? 0) : 0);
  const luckySpell =
    profile?.promotion.luckySpell && name && String(sheet.luckyFirstLevelSpell).toLowerCase() === name.toLowerCase()
      ? (dccInteger(sheet.birthAugurModifier) ??
        dccSheetModifier({ luck: sheet.startingLuck ?? sheet.luck }, "luck", modifiers) ??
        0)
      : 0;
  const die = Number(/d(\d+)/i.exec(String(sheet.actionDice))?.[1]) || normal;
  const range = Number(/^(?:1\s*[-–—]\s*)?(\d+)$/.exec(String(sheet.disapprovalRange || 1).trim())?.[1]);
  const mercurial = arcane ? Number(/mercurial magic[^:\n]*:\s*(-?\d+)/i.exec(note)?.[1]) : NaN;
  const extra = /Mercurial effects: ([-\d, ]+)\./i.exec(note);
  const effects = arcane && extra ? extra[1].split(",").map(Number) : [mercurial];
  const shifts = settings.dieShifts ?? {};
  const dieShift = effects.reduce((sum, score) => sum + (shifts[score] ?? 0), 0);
  const dieIndex = dice.indexOf(dice.includes(die) ? die : normal);
  const known =
    Array.isArray(sheet.spells) && sheet.spells.find((s) => spellKey(String(s?.title ?? s)) === spellKey(name));
  const freed = effects.find(
    (score, i) => settings.dispelledDice[score] && known?.mercurialState?.[i + "-" + score]?.dispelled
  );
  return {
    level,
    bonus,
    mercurial,
    effects,
    ability,
    abilityModifier,
    luckySpell,
    arcane,
    die:
      freed !== undefined
        ? settings.dispelledDice[freed]
        : dice[Math.min(dice.length - 1, Math.max(0, dieIndex + dieShift))],
    range,
    luck: dccSheetModifier(sheet, "luck", modifiers) ?? 0
  };
}

export function spellCastingRules(
  markdown: string,
  name: string,
  note: string,
  arcane: boolean,
  catalogue: string[][],
  settings?: DccAdvancement["play"]
) {
  const spells = spellSettings(settings);
  const forms = Object.entries(spells.reverseForms).find((pair) =>
    pair.some((form) => form && spellKey(form) === spellKey(name))
  );
  const key = spellKey(forms?.[0] ?? name);
  const books = settings?.spells.books ?? inferSpellBooks(markdown, catalogue);
  const primary = dccSpellEntries(markdown, arcane ? books.arcane : books.divine).get(key);
  const entry = primary ?? dccSpellEntries(markdown, arcane ? books.divine : books.arcane).get(key);
  const printed = Number(/Level:\s*([1-5])/i.exec(entry?.overview ?? "")?.[1]);
  const rank =
    Number(/^([1-5])(?:st|nd|rd|th)-level/i.exec(note)?.[1]) ||
    (arcane && catalogue.findIndex((names) => names.some((n) => spellKey(n) === key)) + 1) ||
    printed ||
    1;
  const borrowed = arcane && !primary && !!entry;
  const minimum = spells.minimumBurn[key] ?? 0;
  return {
    forms,
    key,
    entry,
    rank,
    borrowed,
    minimum,
    borrowedPenalty: borrowed && printed && printed !== rank ? spells.borrowedPenalty : 0
  };
}

export function mercurialEffect(markdown: string, score: number) {
  if (!Number.isFinite(score)) return;
  const section = markdown
    .split(/^#### Table 5-2: Mercurial Magic\s*$/im)[1]
    ?.split(/^#### (?!Table 5-2: Mercurial Magic, continued)/im)[0];
  return section && spellResult(section.replace(/^\*\*00\*\*/gm, "**100**"), Math.min(100, Math.max(1, score)))?.text;
}

/** Result paragraphs may span a printed page or several terrain/target descriptions. */
export function spellResult(text: string, total: number) {
  text = text.replace(/^(\d+(?:[-–—]\d+|\+)?):[ \t]+/gm, "**$1** ");
  text = text
    .replace(/^\*\*(\d+)-\d+ and \d+-(\d+)\*\*/gm, "**$1-$2**")
    .replace(/^\| (\d+(?:-\d+|\+)?) \| (.+?) \|$/gm, "**$1** $2")
    .replace(/^\|  \| (.+?) \|$/gm, "$1")
    .replace(/^(\d+(?:-\d+|\+)?) (?=\d+ (?:round|turn|hour|day)|instantaneous)/gim, "**$1** ");
  const rows = [...text.matchAll(/^\*\*(\d+)(?:[-–—](\d+)|(\+))?\*\*[ \t]+/gm)];
  const score = Math.max(1, total);
  const i = rows.findIndex((row) => score >= Number(row[1]) && (row[3] || score <= Number(row[2] ?? row[1])));
  if (i < 0) return;
  const row = rows[i];
  return {
    band: row[0].replace(/\*/g, "").trim(),
    text: text
      .slice(row.index! + row[0].length, rows[i + 1]?.index)
      .split(/^#{1,4} /m)[0]
      .trim()
  };
}

export { arcaneFumbleEffect } from "./dcc-spell-entries.js";

export function mercurialReminder(markdown: string, scores: number[]) {
  return scores
    .map((score) => mercurialEffect(markdown, score))
    .filter(Boolean)
    .join(" · ");
}
