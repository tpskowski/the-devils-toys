// Minimal synthetic advancement and combat data for Toybox. Each record
// exercises a schema branch. Labels and progression are test inputs only.
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { copyToybox } from "./toybox.mjs";
const sequence = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const keyed = (keys, fn) => Object.fromEntries(keys.map((k) => [k, fn(k)]));
const abilities = ["strength", "agility", "stamina", "personality", "intelligence", "luck"];
const skills = [
  "sneakSilently",
  "hideInShadows",
  "pickPocket",
  "climbSheerSurfaces",
  "pickLock",
  "findTrap",
  "disableTrap",
  "forgeDocument",
  "disguiseSelf",
  "readLanguages",
  "handlePoison"
];
function table(name, columns, cells) {
  const line = (values) => "| " + values.join(" | ") + " |";
  return [
    "",
    "### " + name + " (d6)",
    "",
    line(["d6", ...columns]),
    line(["d6", ...columns].map(() => "---")),
    ...sequence(6, (i) => line([i + 1, ...cells(i + 1)]))
  ];
}
function play() {
  const roll = (label) => ({ label, steps: [{ op: "roll", label: "Test", sides: 4, count: 1 }] });
  const spells = {
    studyBase: 10,
    studySides: 20,
    studyWeeks: 1,
    swapDivisor: 2,
    burnCritical: 20,
    extraThreshold: 99,
    extraHigh: 100,
    extraDice: [2, 20],
    extraRolls: 2,
    burnHelp: [],
    studyHelp: "Study",
    grantHelp: "Grant",
    actions: {
      10: [roll("Duration")],
      11: [{ ...roll("Target"), target: "Will" }],
      19: [roll("Loss"), roll("Cost")],
      73: [roll("Gain"), roll("Spend")]
    },
    books: { arcane: "Alpha", divine: "Beta" },
    targets: {},
    splitDie: 35,
    karma: 73,
    loss: 19,
    persistentCondition: 32,
    burst: 84,
    variableDie: 38,
    dispel: 30,
    randomElement: 93,
    reverseForms: {},
    descriptions: {},
    patrons: [],
    minimumBurn: {},
    borrowedPenalty: -2,
    borrowedLossMax: 11,
    borrowedFumble: ["Fail", "Other"],
    fumbleTrigger: "Fumble",
    fumbleSides: 6,
    fumbleHeadings: ["Outcome"],
    failedBurn: "Failed.",
    burstEnd: 4,
    burstEndLabel: "Done",
    dieShifts: {},
    dispelledDice: {},
    reverseSteps: -1,
    disapprovalSides: 4,
    criticalFace: 20,
    fumbleFace: 1
  };
  return {
    initiativeTies: [],
    powers: [],
    abilitySections: [],
    equipmentRules: {},
    aliases: {},
    showAllDice: true,
    occupationDamage: { blade: "1d6" },
    citations: {},
    checks: {
      base: 20,
      untrained: 10,
      partialBonus: 2,
      twoHanded: 16,
      skillDice: [12, 14, 16, 20],
      skillClasses: ["scout"]
    },
    portraits: {},
    captions: {},
    abilityHeadings: {},
    abilityOverrides: {},
    abilityChapters: {},
    abilityHelp: {},
    luckHelp: {},
    luckLinks: {},
    spells
  };
}
function advance() {
  const row = {
    attack: "+1",
    criticalDie: "1d6",
    criticalTable: "hit",
    actionDice: "1d20",
    reflexSave: 1,
    fortitudeSave: 0,
    willSave: 0
  };
  const build = (fields = {}, promotion = {}, hitDie = 8) => ({
    promotion: { ancestry: "local", ...promotion },
    hitDie,
    startingGold: { count: 2, sides: 6, levelTwoBonus: 3 },
    rows: sequence(3, (i) => ({ ...row, ...fields, willSave: i })),
    titles: { blue: ["Test", "Next", "Last"] }
  });
  const stats = [
    "languages",
    "hp",
    "speed",
    "reflexSave",
    "fortitudeSave",
    "willSave",
    "armorClass",
    "initiative",
    "meleeAttack",
    "missileAttack",
    "meleeDamage",
    "missileDamage"
  ];
  return {
    play: play(),
    inventory: { unarmoredFumble: "1d4", armor: {} },
    combat: {
      dice: [4, 6, 8, 10, 12, 14, 16, 20, 24, 30],
      baseDie: 20,
      fumbleFace: 1,
      untrainedFromLevel: 1,
      weaponFamilies: {},
      reuseDeedClasses: ["guard"],
      mightyDeeds: [{ name: "Trip", effects: ["Unsteady", "Prone"] }],
      maneuver: {
        title: "Trick",
        label: "Trick",
        minimum: 3,
        help: [],
        dialog: {
          title: "Choose",
          helpLabel: "Help",
          groupLabel: "Options",
          chooseLabel: "Choose",
          backLabel: "Back",
          rollLabel: "Roll",
          pairedLabel: "Both",
          unreachable: "Too low",
          instructions: { new: "Roll", reuse: "Reuse", automatic: "Automatic" },
          columns: 2,
          width: 480,
          buttonHeight: 48,
          iconSize: 32,
          colors: keyed("paper ink line button metal active contrast accent roll".split(" "), () => "#ABCDEF"),
          choices: [
            { value: "", label: "Skip" },
            { value: "Trip", label: "Trip", previews: ["Unsteady", "Prone"], input: { label: "How?", required: true } },
            { value: "Custom", label: "Other" }
          ]
        }
      },
      equipmentAttacks: {
        guard: { requires: "shield", name: "Block", sides: 14, damage: "1d4", oncePerRound: true }
      },
      backstabWeapons: {},
      backstabClasses: [],
      backstabCritical: true,
      missileWeapons: [],
      closeStrengthWeapons: [],
      ammunition: [],
      classWeapons: {},
      augurEffects: {},
      fumbleTable: "fail",
      tables: { fail: [{ text: "Drop it." }], hit: [{ text: "Hit." }] }
    },
    modifiers: sequence(16, (i) => Math.floor((i - 7) / 3)),
    xp: [10, 20, 30],
    creation: {
      minimumHpGain: 1,
      survivorPromotion: true,
      statAbilities: { meleeAttack: "strength", armorClass: "agility", initiative: "agility" },
      abilityOrder: abilities,
      levelOneStart: { replaceStartingPurse: true, omitRandomEquipment: false, goldUnit: "gp" },
      coinValues: { cp: 1, gp: 100 },
      changeCoins: ["gp", "cp"],
      mercurial: { sides: 100, luckMultiplier: 1 },
      luckyWeaponHelp: "",
      notes: { lowIntelligence: "Note", divine: "Training" },
      spellNotes: { divine: "Prayer", arcane: "Magic" },
      ancestries: { local: { prefixes: [], speed: 30, language: "", note: "" } },
      commonLanguage: "Common",
      literacyMinimum: 7,
      languageMinimum: 6,
      baseArmorClass: 10,
      speedLuckMultiplier: 1,
      baseCombat: { actionDice: "1d20", criticalDie: "1d4", criticalTable: "hit", attack: "+0" },
      fumbleDice: { 0: "1d4" },
      cropOccupation: "Grower",
      livestock: ["Pet"],
      cart: "Cart",
      ammunition: [],
      augurNames: {},
      thiefChecks: keyed(skills, (k) => ({ help: k, presets: [{ label: "Test", dc: 10 }] })),
      skillAbilities: { pickLock: "agility" },
      pairedSpells: ["Alpha", "Gamma"],
      dependentSpell: "Echo",
      abilityDice: [3, 6],
      hpDie: 4,
      copperDice: [2, 6],
      augurTable: "sign",
      occupationTable: "trade",
      equipmentTable: "gear",
      languageTables: { local: "tongue" },
      tongues: { blue: "Blue" },
      instafunnel: { monster: ["Rat"], trap: ["Hole"], event: ["Rain"] },
      alignmentDescriptions: { blue: "Blue" },
      crops: ["Corn"],
      animals: ["Dog"],
      loads: ["Tool"],
      armor: {},
      augurs: keyed(stats, () => [])
    },
    classes: {
      guard: build(),
      scout: build({ luckDie: "1d4" }),
      scribe: build({ spellCapacity: 2, maxSpellLevel: 1 }, { castingAbility: "intelligence" }, 4),
      priest: build({ divineSpells: [1, 0, 0, 0, 0] }, { castingAbility: "personality" }, 6)
    },
    magic: sequence(16, () => ({ extra: 0, maximum: 2 })),
    skills: { blue: keyed(skills, () => [1, 2, 3]) },
    deities: { blue: { names: ["Cloud"], weapons: "Blade" } },
    languages: {},
    occupations: ["Worker"],
    arcaneSpells: sequence(5, (i) => sequence(5, (j) => "Signal " + (i + 1) + "-" + (j + 1))),
    clericSpells: ["Rise", "Bend"]
  };
}
export async function createDcc(root) {
  const s = await copyToybox(root, "testlevels", "Synthetic Levels");
  const bundle = path.join(root, "tables/toybox.json");
  const lines = [
    ...table("trade", ["Trade", "Weapon", "Goods"], (i) => ["Worker " + i, "Blade", "Key"]),
    ...table("gear", ["Gear"], (i) => ["Tool " + i]),
    ...table("sign", ["Sign"], (i) => ["Sign " + i]),
    ...table("tongue", ["Language"], (i) => ["Code " + i])
  ];
  // These headings are part of the legacy parser's input format.
  lines.push("", "#### Table 5-2: Mercurial Magic", "", "**1-100** Test effect. A light flashes.");
  lines.push(
    "",
    "#### LEVEL 1 BETA SPELLS",
    "",
    "#### Rise",
    "",
    "Level: 1 Range: near",
    "",
    "**Manifestation** Light.",
    "",
    "**1+** Example result."
  );
  await appendFile(path.join(root, "rules/Toybox.md"), "\n## Tests\n" + lines.join("\n") + "\n");
  execFileSync(process.execPath, ["--import", "tsx", "scripts/tables-md-to-json.ts", "--repo", root], {
    stdio: "pipe"
  });
  const rebuilt = JSON.parse(await readFile(bundle, "utf8")).tables;
  const tableId = (k) => rebuilt.find((v) => v.name === k + " (d6)").id;
  s.characterSheet.sections.push({
    id: "skills",
    label: "Skills",
    fields: skills.map((k) => ({ key: k, label: k, kind: "number" }))
  });
  s.characterSheet.layout.left.push("skills");
  const items = path.join(root, "items.json");
  const stock = JSON.parse(await readFile(items, "utf8"));
  stock.lists.equipment = [
    {
      name: "Tool",
      label: "Tool",
      detail: "",
      spec: "",
      bulky: false,
      weapon: false,
      id: "testlevels/tool",
      category: "Equipment",
      cost: "1 cp"
    }
  ];
  await writeFile(items, JSON.stringify(stock));
  s.characterSheet.lists.push({ key: "equipment", label: "Equipment", slots: ["1", "2"] });
  s.characterSheet.layout.right.lists.push("equipment");
  s.dccAdvancement = advance();
  const creation = s.dccAdvancement.creation;
  for (const k of ["augurTable", "occupationTable", "equipmentTable"]) creation[k] = tableId(creation[k]);
  creation.languageTables.local = tableId("tongue");

  await writeFile(path.join(root, "system.json"), JSON.stringify(s));
  return root;
}
