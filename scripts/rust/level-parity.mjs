// Every class and every level of each supplied system. The error reporter
// deliberately emits only indexes and public field names, never book content.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { inputs, check, end, summary } from "./rule-comparisons.mjs";
import { advanceDcc } from "../../server/src/dcc-level.ts";
import { manualDccBuild } from "../../server/src/dcc-manual-build.ts";
import { dccLuckyWeaponTypes, dccSpellEntries, spellSettings } from "../../shared/src/index.ts";
const read = async (root, f) => JSON.parse(await readFile(path.join(root, f), "utf8"));
const run = async (root) => {
  const system = await read(root, "system.json");
  const d = system.dccAdvancement;
  if (!d) return;
  const c = d.creation;
  const ids = new Set([c.occupationTable, c.equipmentTable, c.augurTable, ...Object.values(c.languageTables)]);
  const tables = [];
  for (const file of await readdir(path.join(root, "tables")))
    if (file.endsWith(".json"))
      tables.push(...(await read(root, "tables/" + file)).tables.filter((v) => ids.has(v.id)));
  const items = (await read(root, "items.json")).lists;
  const weapons = dccLuckyWeaponTypes(items);
  const legacy = spellSettings();
  const documents = [];
  for (const name of await readdir(path.join(root, "rules")))
    if (name.endsWith(".md")) documents.push(await readFile(path.join(root, "rules", name), "utf8"));
  const md = documents.join("\n\n");
  const books = d.play?.spells.books ?? { arcane: "arcane", divine: "divine" };
  for (const tradition of Object.values(books))
    for (const level of [undefined, 1, 2, 3, 4, 5])
      await check("spellEntries", [md, tradition, level], () => [...dccSpellEntries(md, tradition, level).values()]);
  const alignments = Object.keys(c.alignmentDescriptions);
  let seed = 42989;
  const draws = Array.from({ length: 180 }, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
  for (const [cls, definition] of Object.entries(d.classes)) {
    const classes = [cls];
    const ancestry = definition.promotion.ancestry;
    for (let target = 0; target <= 2; target++) {
      const markdown = target === 2 && definition.rows[0].divineSpells ? md : "";
      const manual = (answers) =>
        check("manual", [d, tables, answers, { level: target, classes, weapons, markdown, legacy }], () =>
          manualDccBuild(d, tables, target, answers, items, markdown, classes)
        );
      const preview = await manual({});
      if (!preview) continue;
      for (let index = 0; index < 3; index++) {
        const answered = Object.fromEntries(
          preview.fields.map((f) => [
            f.key,
            f.options
              ? f.options[index % f.options.length]
              : index === 0
                ? f.min
                : index === 1
                  ? f.max
                  : Math.ceil((f.min + f.max) / 2)
          ])
        );
        await manual(answered);
      }
    }
    for (const [i, row] of definition.rows.entries()) {
      const alignment = alignments[i % alignments.length];
      const sheet = {
        level: i,
        class: i ? cls : "zero",
        xp: d.xp[i],
        hpMax: 12,
        hpCurrent: 7,
        alignment,
        startingLuck: 15,
        initiative: 2,
        fixedLuck: 4,
        actionDice: "1d20",
        ...Object.fromEntries(c.abilityOrder.map((k) => [k, 16]))
      };
      const choice = {
        class: cls,
        alignment,
        ancestry,
        hpRoll: 3,
        luckyWeapon: weapons[0],
        deity: d.deities[alignment].names[0],
        seed: ""
      };
      const trial = (sheet, b = choice, checks = [], gm = false, markdown = "") => {
        let next = 0;
        const draw = (sides) => 1 + ((draws[next++] ?? 0) % sides);
        return check("advance", [d, sheet, b, { checks, draws, gm, legacy, markdown }], () =>
          advanceDcc(d, sheet, b, gm, draw, markdown, checks, () => draw)
        );
      };
      const result = await trial(sheet);
      await trial({
        ...sheet,
        title: "Revised",
        hpMax: "22",
        reflexSave: "+3",
        attack: "notes",
        fortitudeSave: "12+?",
        criticalDie: "custom",
        criticalTable: "old",
        initiative: "none",
        actionDice: "2d16",
        divineSpells: "custom"
      });
      await trial({ ...sheet, level: "?" });
      await trial({ ...sheet, hpMax: null });
      await trial({ ...sheet, spells: "notes", xp: 0 }, choice, [], true);
      await trial({ ...sheet, spells: "notes" });
      await trial({ ...sheet, alignment: alignments[(i + 1) % alignments.length] });
      await trial(sheet, { ...choice, hpRoll: definition.hitDie + 1 });
      if (i === 0) {
        await trial(sheet, { ...choice, ancestry: "wrong" });
        await trial({ ...sheet, level: "", xp: 0 }, { ...choice, survivor: true }, [], true);
        await trial({ ...sheet, level: "", class: cls }, { ...choice, currentLevel: 2 });
        await trial(sheet, { ...choice, wizardStarting: ["invalid"], deity: "wrong" });
      }
      if (result?.wizard?.options[0]?.length && i) {
        const data = { name: result.wizard.options[0][0], rank: 1, modifier: 4 };
        for (const die of [1, 20]) await trial(sheet, choice, [{ ...data, die }]);
      }
      if (row.divineSpells && i) {
        await trial(sheet, { ...choice, divineGrantsByLevel: [[]] });
        if (i === 4) await trial(sheet, choice, [], false, md);
      }
    }
  }
};
try {
  const sample =
    "#### LEVEL 2 Rune SPELLS\n#### Glyph\nLevel: 2 Range: Near\n### Magic · page 34\nGlyph (continued)\n**Manifestation**\nA\n# End\n";
  await check("spellEntries", [sample, "rune", 2], () => [...dccSpellEntries(sample, "rune", 2).values()]);
  for (const root of inputs) await run(root);
} finally {
  end();
}
await summary("advancement, spell entry and manual build");
