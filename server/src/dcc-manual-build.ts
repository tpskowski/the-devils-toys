import {
  dccLuckyWeaponTypes,
  defaultAncestry,
  occupationAncestry,
  type CharacterItem,
  type DccAdvancement,
  type DccMercurialRoll,
  type DccLevelChoices,
  type DccStudyCheck,
  type RollTable
} from "@devils-toys/shared";
import { rollFunnelCharacter } from "./dcc-funnel.js";
import { advanceDcc } from "./dcc-level.js";
import { ManualDccChoices } from "./dcc-manual-choices.js";

export function manualDccBuild(
  rules: DccAdvancement,
  tables: RollTable[],
  target: 0 | 1 | 2,
  answers: Record<string, string | number>,
  items: Record<string, CharacterItem[]>,
  markdown: string,
  enabledClasses?: string[]
) {
  const mercurial: (DccMercurialRoll & { level: number })[] = [];
  const manual = new ManualDccChoices(answers);
  const alignment = manual.pick("Alignment", Object.keys(rules.creation.alignmentDescriptions));
  // Random candidates that do not become sheet data (e.g. the study shortlist) need no roll.
  const first = () => 1;
  const classes = Object.keys(rules.classes).filter((cls) => !enabledClasses || enabledClasses.includes(cls));
  if (target && !classes.length) throw new Error("Enable a character class in this room to build above level 0.");
  const ancestries = new Set(classes.map((cls) => rules.classes[cls].promotion.ancestry));
  const ancestryFor = (occupation: unknown) => occupationAncestry(rules, occupation) ?? defaultAncestry(rules.creation);
  const availableTables =
    target && enabledClasses
      ? tables.map((table) =>
          table.id === rules.creation.occupationTable
            ? { ...table, rows: table.rows.filter((row) => ancestries.has(ancestryFor(row.cells[0]))) }
            : table
        )
      : tables;
  const sheet: Record<string, unknown> = rollFunnelCharacter(rules, availableTables, alignment, first, manual);
  sheet.dccBuildLevel = target;
  const ancestry = ancestryFor(sheet.occupation);
  if (target && rules.creation.levelOneStart.omitRandomEquipment) {
    sheet.equipment = String(sheet.equipment).split("\n").slice(1).join("\n");
    manual.fields.delete("0:Starting equipment");
  }
  if (target && rules.creation.levelOneStart.replaceStartingPurse) {
    sheet.treasure = String(sheet.treasure).split(" + ").slice(1).join(" + ");
    manual.fields.delete("0:Starting copper");
  }
  for (let level = 1; level <= target; level++) {
    manual.level = level;
    const cls =
      level === 1
        ? manual.pick(
            "Class",
            classes.filter((c) => rules.classes[c].promotion.ancestry === ancestry)
          )
        : String(sheet.class);
    const definition = rules.classes[cls];
    sheet.xp = rules.xp[level - 1];
    const choices: DccLevelChoices = {
      class: cls,
      alignment,
      ancestry,
      seed: "",
      hpRoll: manual.number("Class HP die", 1, definition.hitDie)
    };
    if (level === 1 && definition.promotion.luckyWeapon)
      choices.luckyWeapon = manual.pick("Lucky weapon", dccLuckyWeaponTypes(items));
    if (level === 1 && definition.rows[0].divineSpells)
      choices.deity = manual.pick("Deity", rules.deities[alignment].names);
    const checks: DccStudyCheck[] = [];
    const calculate = () => advanceDcc(rules, sheet, choices, false, first, markdown, checks, () => first, manual);
    let result = calculate();
    if (level === 1 && definition.promotion.luckySpell && result.spells.length) {
      const lucky = manual.pick("Lucky spell", ["None", ...result.spells]);
      if (lucky !== "None") {
        choices.luckySpell = lucky;
        result = calculate();
      }
    }
    while (level > 1 && result.wizard?.remaining) {
      const wizard = result.wizard;
      const options = wizard.options.flatMap((group, i) => group.map((name) => ({ name, rank: i + 1 })));
      if (!options.length) break;
      const attempt = checks.length + 1;
      const name = manual.pick("Study spell " + attempt, ["Skip study", ...options.map((o) => o.name)]);
      const option = options.find((o) => o.name === name);
      if (!option) break;
      checks.push({ ...option, die: manual.number("Study check " + attempt, 1, 20), modifier: wizard.modifier });
      result = calculate();
    }
    mercurial.push(...result.mercurial.map((row) => ({ ...row, level })));
    Object.assign(sheet, result.patch);
    if (level === target) {
      const dice = definition.startingGold;
      if (!dice) throw new Error("Missing starting gold rules.");
      let gold = manual.number("Starting gold roll", dice.count, dice.count * dice.sides);
      if (target === 2) {
        const bonus = dice.levelTwoBonus;
        if (bonus === undefined) throw new Error("Missing level 2 starting gold rules.");
        gold +=
          typeof bonus === "number"
            ? bonus
            : manual.number("Bonus gold roll (×" + bonus.multiplier + ")", bonus.count, bonus.count * bonus.sides) *
              bonus.multiplier;
      }
      sheet.treasure = [gold + " " + rules.creation.levelOneStart.goldUnit, sheet.treasure].filter(Boolean).join(" + ");
    }
  }
  return { fields: [...manual.fields.values()], sheet, mercurial };
}
