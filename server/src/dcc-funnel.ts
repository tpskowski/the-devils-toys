import type { ManualDccChoices } from "./dcc-manual-choices.js";
import { occupationWeaponLabel } from "./dcc-occupation-weapon.js";
import { randomInt } from "node:crypto";
import {
  defaultAncestry,
  occupationAncestry,
  dccCopper,
  dccTrainingWeaponName,
  dccInteger,
  dccSheetModifier,
  dccAbilityModifier,
  type DccAlignment,
  type DccAncestry,
  type DccAdvancement,
  type RollTable
} from "@devils-toys/shared";

function startingLanguages(advancement: DccAdvancement, tables: RollTable[], sheet: Record<string, unknown>) {
  const rules = advancement.creation;
  const race = occupationAncestry(advancement, sheet.occupation) ?? defaultAncestry(rules);
  const eligible = (dccInteger(sheet.intelligence) ?? 0) >= rules.languageMinimum;
  const augur = tables
    .find((table) => table.id === rules.augurTable)
    ?.rows.find((row) => row.cells[0] === sheet.luckyRoll);
  const luck =
    dccInteger(sheet.birthAugurModifier) ?? dccAbilityModifier(sheet.startingLuck, advancement.modifiers) ?? 0;
  const bonus = augur && rules.augurs.languages.some((n) => n >= augur.min && n <= augur.max) ? luck : 0;
  return {
    race,
    native: eligible ? rules.ancestries[race].language : "",
    extra: eligible ? Math.max(0, (dccSheetModifier(sheet, "intelligence", advancement.modifiers) ?? 0) + bonus) : 0
  };
}

export function finishFunnelLanguages(
  advancement: DccAdvancement,
  tables: RollTable[],
  sheet: Record<string, unknown>,
  originalRace: DccAncestry,
  alignment: DccAlignment,
  die = (sides: number) => randomInt(1, sides + 1),
  manual?: ManualDccChoices
) {
  const rules = advancement.creation;
  const pending = startingLanguages(advancement, tables, sheet);
  const oldNative = rules.ancestries[originalRace].language;
  const languages = String(sheet.languages ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name && (name !== oldNative || name === pending.native));
  if (pending.native && !languages.includes(pending.native)) languages.push(pending.native);
  const tongue = rules.tongues[alignment];
  const pool = tables
    .find((table) => table.id === rules.languageTables[pending.race])
    ?.rows.flatMap((row) =>
      Array<string>(row.max - row.min + 1).fill(row.cells[0] === "Alignment tongue" ? tongue : row.cells[0])
    );
  if (!pool?.length) throw new Error("Missing starting language table for " + pending.race);
  for (let i = 0; i < pending.extra; i++) {
    const available = pool.filter((language) => !languages.includes(language));
    if (!available.length) break;
    languages.push(manual?.pick("Bonus language " + (i + 1), available) ?? available[die(available.length) - 1]);
  }
  return languages.join(", ");
}

export function rollFunnelCharacter(
  advancement: DccAdvancement,
  tables: RollTable[],
  alignment?: DccAlignment,
  die = (sides: number) => randomInt(1, sides + 1),
  manual?: ManualDccChoices
) {
  const rules = advancement.creation;
  function rollTableDie(table: RollTable) {
    const match = /^1?d([1-9]\d*)$/i.exec(table.dice);
    if (!match) throw new Error("Expected a single die for " + table.name);
    return die(Number(match[1]));
  }
  function row(id: string, total?: number, label?: string) {
    const table = tables.find((t) => t.id === id);
    if (!table?.rows.length) throw new Error("Missing character creation table: " + id);
    if (manual && label) {
      const selected = manual.pick(
        label,
        table.rows.map((row) => row.cells[0])
      );
      return table.rows.find((row) => row.cells[0] === selected)!.cells;
    }
    const value = total ?? rollTableDie(table);
    const match = table.rows.find((r) => r.min <= value && value <= r.max);
    if (!match) throw new Error("Missing DCC creation table result: " + id + " " + total);
    return match.cells;
  }
  const dice = (count: number, sides: number) =>
    Array.from({ length: count }, () => die(sides)).reduce((a, b) => a + b);
  const ability: Record<string, number> = {};
  for (const key of rules.abilityOrder) {
    const score =
      manual?.number(
        key[0].toUpperCase() + key.slice(1),
        rules.abilityDice[0],
        rules.abilityDice[0] * rules.abilityDice[1],
        Math.round((rules.abilityDice[0] * (rules.abilityDice[1] + 1)) / 2)
      ) ?? dice(...rules.abilityDice);
    ability[key] = score;
    ability[key + "Modifier"] = dccAbilityModifier(score, advancement.modifiers)!;
  }
  const luck = ability.luckModifier;
  const augurTable = tables.find((t) => t.id === rules.augurTable);
  if (!augurTable?.rows.length) throw new Error("Missing birth augur table.");
  const selectedSign = manual?.pick(
    "Lucky sign",
    augurTable.rows.map((r) => r.cells[0])
  );
  const augur =
    selectedSign === undefined
      ? rollTableDie(augurTable)
      : augurTable.rows.find((r) => r.cells[0] === selectedSign)!.min;
  const bonus = (key: string) => (rules.augurs[key].includes(augur) ? luck : 0);
  const startingStat = (key: string) => {
    const stat = rules.statAbilities[key];
    return (stat ? ability[stat + "Modifier"] : 0) + bonus(key);
  };
  const [profession, weapon, goods] = row(rules.occupationTable, undefined, "Occupation");
  const trainedWeapon = dccTrainingWeaponName(weapon);
  let occupation = profession;
  let tradeGood = goods;
  const notes: string[] = [];
  if (profession === rules.cropOccupation) {
    const crops = rules.crops;
    occupation = (manual?.pick("Crop", crops) ?? crops[die(crops.length) - 1]) + " " + profession.toLowerCase();
  }
  if (rules.livestock.includes(goods)) {
    const animals = rules.animals;
    notes.push(
      "If this is a duplicate farmer or herder in the party, replace the starting animal with a " +
        (manual?.pick("Alternate livestock", animals) ?? animals[die(animals.length) - 1]) +
        "."
    );
  }
  if (goods === rules.cart) {
    const loads = rules.loads;
    tradeGood += " (contents: " + (manual?.pick("Cart contents", loads) ?? loads[die(loads.length) - 1]) + ")";
  }
  const ammunition = rules.ammunition.find((rule) => trainedWeapon.toLowerCase().includes(rule.contains));
  let weapons = occupationWeaponLabel(weapon, advancement.play?.occupationDamage);
  if (ammunition) {
    const count = manual?.number("Starting ammunition", 1, ammunition.sides) ?? die(ammunition.sides);
    weapons += ammunition.label ? "\n" + count + " " + ammunition.label : " × " + count;
  }
  const race = occupationAncestry(advancement, profession) ?? defaultAncestry(rules);
  const traits = rules.ancestries[race];
  if (traits.note) notes.push(traits.note);
  if (ability.intelligence < rules.literacyMinimum) notes.push("Cannot read or write.");
  const luckyRoll = row(rules.augurTable, augur)[0];
  const background = { ...ability, occupation, luckyRoll, birthAugurModifier: luck };
  const pending = startingLanguages(advancement, tables, background);
  const known = [rules.commonLanguage, pending.native].filter(Boolean).join(", ");
  const starting = alignment
    ? finishFunnelLanguages(
        advancement,
        tables,
        { ...background, languages: known },
        pending.race,
        alignment,
        die,
        manual
      )
    : known;
  const hp = Math.max(
    rules.minimumHpGain,
    (manual?.number("HP die", 1, rules.hpDie) ?? die(rules.hpDie)) + startingStat("hp")
  );
  const armorBonus = Object.hasOwn(rules.armor, goods) ? rules.armor[goods] : 0;
  const equipment = [row(rules.equipmentTable, undefined, "Starting equipment")[0]];
  const startingCopper =
    manual?.number("Starting copper", rules.copperDice[0], rules.copperDice[0] * rules.copperDice[1]) ??
    dice(...rules.copperDice);
  const coins = goods.trim() && dccCopper(goods, rules) !== undefined;
  const treasure = [startingCopper + " " + rules.changeCoins[rules.changeCoins.length - 1]];
  if (coins) treasure.push(goods);
  else if (!armorBonus) equipment.push(tradeGood);
  return {
    ...ability,
    class: "zero",
    level: 0,
    xp: 0,
    alignment: alignment ?? "",
    ...(!alignment && { dccPendingAlignment: pending }),
    occupation,
    trainedWeapon,
    tradeGood,
    dccTradeGoodIssued: true,
    occupationNotes: notes.join("\n"),
    startingLuck: ability.luck,
    birthAugurModifier: luck,
    luckyRoll,
    hpCurrent: hp,
    hpMax: hp,
    languages: starting,
    speed: traits.speed + rules.speedLuckMultiplier * bonus("speed") + " ft",
    reflexSave: startingStat("reflexSave"),
    fortitudeSave: startingStat("fortitudeSave"),
    willSave: startingStat("willSave"),
    armorClass: rules.baseArmorClass + armorBonus + startingStat("armorClass"),
    initiative: String(startingStat("initiative")),
    ...rules.baseCombat,
    fumbleDie: rules.fumbleDice[armorBonus],
    meleeAttack: startingStat("meleeAttack"),
    missileAttack: startingStat("missileAttack"),
    meleeDamage: startingStat("meleeDamage"),
    missileDamage: startingStat("missileDamage"),
    weapons,
    armor: armorBonus ? goods : "",
    equipment: equipment.join("\n"),
    treasure: treasure.join(" + ")
  };
}
