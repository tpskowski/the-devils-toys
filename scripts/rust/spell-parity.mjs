import { inputs, check, end, summary } from "./rule-comparisons.mjs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  spellSettings,
  spellCastingStats,
  spellCastingRules,
  spellResult,
  arcaneFumbleEffect,
  dccSpellEntries,
  resolveMercurial,
  mercurialEffect
} from "../../shared/src/index.ts";
const legacy = spellSettings();
const text = "(1 or less) Trouble. (2-3) Roll. (4) Escape, (5+) Return.";
async function effects(settings) {
  for (const [key, actions] of Object.entries(settings.actions))
    for (const [option] of actions.entries()) {
      const score = Number(key);
      for (const i of [0, 1, 2, 3, 4, 5]) {
        const draws = [];
        const state = i % 2 ? { rifts: 4, burst: 5, condition: 3, dispelled: true } : {};
        const sheet = { fortitudeSave: "-2", willSave: "+1", intelligenceModifier: 2 };
        const args = { score, option, text, rank: (i % 5) + 1, sheet, state, target: 3, expression: "1d8" };
        await check("spell.resolve", [args, { actions: { [key]: actions } }, settings === legacy, draws], () => {
          const expressions = [];
          const draw = (expr) => {
            expressions.push(expr);
            const [, count, sides, bonus] = /^(\d*)d(\d+)([+-]\d+)?$/.exec(expr);
            const face = Math.min(Number(sides), [1, 2, 3, 4, 6, 100][i]);
            const result = (Number(count) || 1) * face + Number(bonus ?? 0);
            draws.push(result);
            return result;
          };
          const result = resolveMercurial(
            score,
            option,
            text,
            args.rank,
            sheet,
            state,
            args.target,
            args.expression,
            draw,
            settings.actions
          );
          return { result, expressions };
        });
      }
    }
}
async function installed(root) {
  const d = JSON.parse(await readFile(path.join(root, "system.json"), "utf8")).dccAdvancement;
  if (!d?.play?.spells) return;
  const spells = d.play.spells;
  await effects(spells);
  const documents = [];
  for (const file of await readdir(path.join(root, "rules")))
    if (file.endsWith(".md")) documents.push(await readFile(path.join(root, "rules", file), "utf8"));
  const md = documents.join("\n\n");
  const name = d.arcaneSpells[0][0];
  for (const cls of Object.keys(d.classes))
    for (const [i, range] of [undefined, 1, "1–4", "bad", "2", "1-9"].entries()) {
      const sheet = {
        class: cls,
        disapprovalRange: range,
        level: i,
        intelligence: 16,
        luck: 14,
        startingLuck: 17,
        personality: 13,
        dccArmorPenalty: -2,
        luckyFirstLevelSpell: name,
        actionDice: "2d16",
        spells: [{ title: name, mercurialState: { ["0-" + spells.dispel]: { dispelled: true } } }]
      };
      const note = [
        "",
        "Mercurial magic: 35",
        "Mercurial magic notes: -3",
        "Mercurial effects: 12, 96.",
        "Mercurial magic: " + spells.dispel,
        "Mercurial magic: 101. Mercurial effects: 3, 2."
      ][i];
      await check("spell.stats", [sheet, d, name, note, legacy], () =>
        spellCastingStats(sheet, d.modifiers, name, note, d)
      );
    }
  const names = [name, d.clericSpells[0], "Unknown", ...Object.values(spells.reverseForms).slice(0, 2)];
  for (const n of names)
    for (const arcane of [true, false]) {
      const note = arcane ? "3rd-level" : "";
      await check("spell.rules", [d, legacy, md, n, note, arcane], () =>
        spellCastingRules(md, n, note, arcane, d.arcaneSpells, d.play)
      );
    }
  for (const book of Object.values(spells.books))
    for (const v of dccSpellEntries(md, book).values()) {
      const contents = v.overview + "\n\n" + v.effects;
      for (const score of [-1, 1, 2, 10, 14, 19, 21, 30, 55])
        await check("spell.result", [contents, score], () => spellResult(contents, score));
    }
  const table = md.slice(md.search(/^#### Table 5-2: Mercurial Magic\s*$/im));
  for (let score = -1; score <= 102; score++)
    await check("spell.effect", [table, score], () => mercurialEffect(table, score));
}
try {
  await effects(legacy);
  for (let score = -1; score < 14; score++)
    await check("spell.fumble", [text, score], () => arcaneFumbleEffect(text, score));
  for (const root of inputs) await installed(root);
} finally {
  end();
}
await summary("spell casting, table and effect");
