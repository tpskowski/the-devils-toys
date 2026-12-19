import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  combatAugur,
  equipmentAttack,
  readGear,
  onlyTwoHandedWeapons,
  initializeDccInventory,
  shieldConflict,
  offhandGear,
  gearPatch,
  gearLabel,
  newGear,
  replaceGear,
  validInventory,
  weaponProfile,
  spellCastingStats,
  spellCastingRules,
  spellSettings,
  resolveMercurial,
  prepareDccCheck,
  type DccAdvancement,
  type GearArmor,
  type GearWeapon,
  type CharacterItem
} from "@devils-toys/shared";
import { DccCheckDialog } from "./DccCheckDialog";
import { DccGearList } from "./DccInventory";

const rules = {
  combat: {
    dice: [14, 16, 20, 24],
    baseDie: 20,
    weaponFamilies: {},
    backstabWeapons: {},
    missileWeapons: [],
    closeStrengthWeapons: [],
    untrainedFromLevel: 1
  },
  inventory: {
    unarmoredFumble: "1d4",
    armor: { mail: { ac: 6, speed: -5, penalty: -6, shield: false, fumble: "1d16" } }
  },
  creation: {
    ancestries: { human: { speed: 30, prefixes: [] }, dwarf: { speed: 20, prefixes: ["dwarf"] } },
    augurNames: { speed: ["wild child"], armorClass: ["charmed house"] },
    speedLuckMultiplier: 5,
    baseArmorClass: 10
  },
  occupations: [],
  modifiers: []
} as unknown as DccAdvancement;
const stock = [
  { id: "mail", name: "Banded mail", category: "Armor", label: "Banded mail (+6 AC, d16 fumble)" },
  { id: "arrow", name: "Arrow, silver-tipped", label: "Arrow, silver-tipped", category: "Ammunition" }
] as CharacterItem[];
describe("DCC equipment", () => {
  it("uses the same initiative die before and after converting a legacy weapon", () => {
    const heavy = { ...rules, combat: { ...rules.combat!, twoHandedWeapons: ["battleaxe"] } };
    const axe = { id: "axe", name: "Battleaxe", weapon: true, damage: "1d10" } as CharacterItem;
    const sheet = { weapons: "Battleaxe" };
    const html = renderToStaticMarkup(
      <DccCheckDialog
        stat="initiative"
        rules={heavy}
        stock={[axe]}
        sheet={{ ...sheet, initiative: 2 }}
        modifiers={[]}
        close={() => {}}
        roll={async () => {}}
      />
    );
    expect(html).toContain("1d16+2");
    expect(onlyTwoHandedWeapons(sheet, heavy, [axe])).toBe(true);
    expect(onlyTwoHandedWeapons({ weapons: "Battleaxe (1d10)" }, heavy, [axe])).toBe(true);
    expect(onlyTwoHandedWeapons({ ...sheet, dccInventory: readGear(sheet, [axe], heavy) }, heavy)).toBe(true);
    expect(onlyTwoHandedWeapons({ ...sheet, dccInventory: [] }, heavy, [axe])).toBe(false);
    expect(onlyTwoHandedWeapons({ weapons: "Battleaxe\nKnife (1d4)" }, heavy, [axe])).toBe(false);
    const dagger = { id: "dagger", name: "Dagger", weapon: true, damage: "1d4" } as CharacterItem;
    const catalogue = [axe, dagger];
    for (const legacy of [{ ...sheet, equipment: "Dagger" }, { equipment: "Battleaxe" }]) {
      const converted = { dccInventory: readGear(legacy, catalogue, heavy) };
      expect(onlyTwoHandedWeapons(legacy, heavy, catalogue)).toBe(onlyTwoHandedWeapons(converted, heavy));
    }
  });
  it("fills missing unarmored totals on import and preserves manual values", () => {
    const human = { agility: 10, dccInventory: [] };
    initializeDccInventory(human, rules);
    expect(human).toMatchObject({ armorClass: 10, speed: "30 ft", fumbleDie: "1d4", dccArmorPenalty: 0 });
    const dwarf = {
      ancestry: "dwarf",
      agilityModifier: 2,
      dccInventory: readGear({ equipment: "Banded mail" }, stock, rules)
    };
    initializeDccInventory(dwarf, rules);
    expect(dwarf).toMatchObject({ armorClass: 12, speed: "20 ft", fumbleDie: "1d4", dccArmorPenalty: 0 });
    const adjusted = { dccInventory: [], armorClass: 13, speed: "35 ft", fumbleDie: "1d6" };
    initializeDccInventory(adjusted, rules);
    expect(adjusted).toMatchObject({ armorClass: 13, speed: "35 ft", fumbleDie: "1d6" });
  });
  it("keeps imported legacy notes visible even with nonstandard headings", () => {
    const sheet = {
      dccInventory: [
        { ...newGear("legacy", "1", " Equipment "), notes: "Family ring" },
        { ...newGear("legacy", "2", "Heirlooms"), notes: "Signet" }
      ]
    };
    expect(initializeDccInventory(sheet, rules)).toBeUndefined();
    const html = renderToStaticMarkup(<DccGearList rows={sheet.dccInventory} field="equipment" />);
    expect(html).toContain("Family ring");
    expect(html).toContain("Heirlooms");
    expect(html).toContain("Signet");
  });
  it("keeps the catalogue properties and the occupation alias on conversion", () => {
    const dart = { id: "dart", name: "Dart", category: "Weapons", weapon: true, damage: "1d4" } as CharacterItem;
    const alias = readGear({ weapons: "Quill (as dart, 1d4)" }, [dart], {
      ...rules,
      combat: { ...rules.combat!, missileWeapons: ["dart"], closeStrengthWeapons: ["dart"] }
    })[0];
    expect(alias).toMatchObject({ name: "Quill (as dart)", source: "dart", mode: "missile", closeStrength: true });
  });
  it("accounts for birth Luck without double-counting a worn shield", () => {
    const shield = { ...newGear("armor", "s", "Shield"), shield: true, ac: 1, equipped: true } as GearArmor;
    const blade = { ...newGear("weapon", "b", "Blade"), twoHanded: true } as GearWeapon;
    const sheet = {
      dccInventory: [shield, blade],
      armorClass: 10,
      agilityModifier: 0,
      luckyRoll: "Charmed house: Armor Class",
      birthAugurModifier: -1
    };
    expect(initializeDccInventory(sheet, rules)).toBeUndefined();
    expect(sheet.armorClass).toBe(10);
    expect(gearPatch(sheet, [shield, blade], [blade], rules).armorClass).toBe(9);
    expect(shieldConflict(sheet.dccInventory, blade)).toBe(true);
    expect(shieldConflict([{ ...shield, equipped: false }], blade)).toBe(false);
  });
  it("keeps manual adjustments and never stacks imported armor on repeated normalization", () => {
    const mail = readGear({ armor: "Banded mail" }, stock, rules);
    const sheet = { dccInventory: mail, armorClass: 18, speed: "20 ft" };
    initializeDccInventory(sheet, rules);
    initializeDccInventory(sheet, rules);
    expect(sheet).toMatchObject({ armorClass: 18, speed: "20 ft", fumbleDie: "1d16", dccArmorPenalty: -6 });
    expect(initializeDccInventory({ dccInventory: [{ name: "Boots" }] }, rules)).toContain("dccInventory");
  });
  it("retains training through edits and keeps the untrained die available", () => {
    const sheet = {
      level: 2,
      actionDice: "1d20",
      weapons:
        "Antlers • deed die +1 attack • 1d8 + deed die damage\nHooves • deed die +1 attack • 1d6 + deed die damage"
    };
    const rows = readGear(sheet, stock, rules);
    const renamed = { ...rows[0], name: "Crown", notes: "New description" } as GearWeapon;
    const reloaded = readGear(
      JSON.parse(JSON.stringify(gearPatch(sheet, rows, replaceGear(rows, renamed), rules))),
      stock,
      rules
    );
    const profile = (item: GearWeapon) => weaponProfile(gearLabel(item), sheet, stock, "", rules.combat!, item);
    expect(profile(reloaded[0] as GearWeapon)).toMatchObject({ sides: 20, damage: "1d8" });
    expect(profile(reloaded[1] as GearWeapon)).toMatchObject({ sides: 20, damage: "1d6" });
    expect(profile({ ...renamed, training: "untrained" }).sides).toBe(16);
  });
  it("normalizes damage suffixes without losing the starting weapon bonus", () => {
    const rows = readGear(
      { weapons: "Dagger (1d4+1)\nAntlers (d8)\nQuill (as dart, d4-1)\nGarrote (1/3d4)" },
      stock,
      rules
    );
    expect(rows.map(gearLabel)).toEqual([
      "Dagger (1d4+1)",
      "Antlers (d8)",
      "Quill (as dart) (d4-1)",
      "Garrote (1/3d4)"
    ]);
    expect(
      combatAugur({ luckyRoll: "Hunter", trainedWeapon: "Dagger", birthAugurModifier: 2 }, gearLabel(rows[0]), [], {
        ...rules.combat!,
        augurEffects: { Hunter: "startingWeapon" }
      }).weapon
    ).toBe(2);
  });
  it("only counts converted armor bonuses once and honors unadjusted totals", () => {
    const sheet = { armor: "Old hide (custom)", armorClass: 13, speed: "25 ft" };
    const prior = readGear(sheet, stock, rules);
    const hide = {
      ...(newGear("armor", prior[0].id, "Hide") as GearArmor),
      equipped: true,
      totalsIncluded: true,
      ac: 3,
      speed: -5
    };
    expect(gearPatch({}, prior, [hide], rules)).toMatchObject({ armorClass: 13, speed: "25 ft" });
    const patch = gearPatch(sheet, prior, [hide], rules);
    expect(patch).toMatchObject({ armorClass: 13, speed: "25 ft" });
    expect(gearPatch({ ...sheet, ...patch }, [hide], [], rules)).toMatchObject({ armorClass: 10, speed: "30 ft" });
    expect(gearPatch(sheet, prior, [{ ...hide, totalsIncluded: false }], rules)).toMatchObject({
      armorClass: 16,
      speed: "20 ft"
    });
  });
  it("grants the package attack only for a matching class and worn item", () => {
    const combat = {
      ...rules.combat!,
      equipmentAttacks: {
        scout: { name: "Rush", requires: "shield" as const, sides: 16, damage: "1d5", oncePerRound: true }
      }
    };
    const shield = { ...(newGear("armor", "s", "Buckler") as GearArmor), shield: true, equipped: true };
    expect(equipmentAttack(combat, { class: "scout" }, [shield])?.item).toMatchObject({
      id: "s",
      name: "Rush",
      damage: "1d5"
    });
    expect(equipmentAttack(combat, { class: "scout" }, [{ ...shield, equipped: false }])).toBeUndefined();
    expect(equipmentAttack(combat, { class: "other" }, [shield])).toBeUndefined();
  });
  it("keeps signed natural attack totals relative to the sheet bonus after conversion", () => {
    const sheet = {
      meleeAttack: 1,
      weapons: ["+1", "+5", "-2"].map((n) => `Antlers • deed die ${n} attack • 1d8 + deed die damage`).join("\n")
    };
    const rows = readGear(sheet, stock, rules);
    const saved = gearPatch(sheet, rows, rows, rules);
    expect(saved.dccLegacyPossessions).toMatchObject({ weapons: sheet.weapons });
    expect(readGear(saved, stock, rules).map((item) => item.kind === "weapon" && item.attack)).toEqual([0, 4, -3]);
  });
  it("pairs by inventory identity and allows a second copy from a stack", () => {
    const first = newGear("weapon", "a", "Twin") as GearWeapon;
    const second = { ...first, id: "b" };
    const heavy = { ...first, id: "c", twoHanded: true };
    expect(offhandGear([first, second, heavy], first)).toEqual([second]);
    expect(offhandGear([first, second, heavy], heavy)).toEqual([]);
    const stack = { ...first, quantity: 2 };
    expect(offhandGear([stack], stack)).toEqual([stack]);
  });
  it("preserves an ambiguous block and never splits a catalog name on a comma", () => {
    const sheet = { equipment: "Arrow, silver-tipped\nScroll, torn and stained", weapons: "An old description" };
    const rows = readGear(sheet, stock, rules);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ source: "arrow", kind: "item" });
    expect(rows[2]).toMatchObject({ kind: "legacy", notes: "Scroll, torn and stained" });
    const html = renderToStaticMarkup(<DccGearList field="equipment" rows={rows} />);
    expect(html).toContain("Scroll, torn and stained");
    expect(html).not.toContain("button");
  });
  it("swaps armor without stacking speed penalties or losing Luck and AC adjustments", () => {
    const sheet = {
      occupation: "Dwarf",
      speed: "15 ft",
      luckyRoll: "Wild child: Speed",
      birthAugurModifier: -1,
      armorClass: 13,
      armor: "",
      agilityModifier: 1
    };
    const mail = readGear({ armor: "Banded mail" }, stock, rules)[0] as GearArmor;
    const worn = { ...sheet, ...gearPatch(sheet, [], [mail], rules) };
    expect(worn).toMatchObject({ speed: "10 ft", armorClass: 19, fumbleDie: "1d16" });
    const custom = {
      ...newGear("armor", "ice", "Ice"),
      ac: 2,
      equipped: true,
      speed: 0,
      penalty: -1,
      fumble: "1d8"
    } as GearArmor;
    const swap = replaceGear([mail], custom);
    expect(swap[0]).toMatchObject({ equipped: false });
    expect(gearPatch(worn, [mail], swap, rules)).toMatchObject({ speed: "15 ft", armorClass: 15, fumbleDie: "1d8" });
    expect(gearPatch(worn, [mail], [], rules)).toMatchObject({ speed: "15 ft", armorClass: 13, fumbleDie: "1d4" });
    expect(validInventory([mail, custom])).toBe(false);
    expect(validInventory([{ ...custom, fumble: "bad" }])).toBe(false);
  });
  it("only applies the armor penalty to arcane magic and selected physical checks", () => {
    const sheet = { class: "wizard", baseSpellCheck: 5, spellCheck: 5, dccArmorPenalty: -3, agilityModifier: 1 };
    const casting = {
      ...rules,
      classes: {
        wizard: { promotion: { castingAbility: "intelligence" }, rows: [{ spellCapacity: 1 }] },
        cleric: { promotion: { castingAbility: "personality" }, rows: [{ divineSpells: [1] }] }
      }
    } as unknown as DccAdvancement;
    expect(spellCastingStats(sheet, [], "", "", casting).bonus).toBe(2);
    expect(spellCastingStats({ ...sheet, class: "cleric" }, [], "", "", casting).bonus).toBe(5);
    expect(prepareDccCheck(sheet, [], { key: "agility", applyArmor: true })?.formula).toBe("1d20-2");
    expect(prepareDccCheck(sheet, [], { key: "agility" })?.formula).toBe("1d20+1");
  });
  it("preserves legacy spell mechanics only when play rules are absent", () => {
    const sheet = { class: "wizard" };
    const casting = {
      ...rules,
      classes: { wizard: { promotion: { castingAbility: "intelligence" }, rows: [{ spellCapacity: 1 }] } }
    } as unknown as DccAdvancement;
    const note = "Mercurial Magic: 5";
    expect(spellCastingStats(sheet, [], "Test", note, casting).die).toBe(16);
    expect(spellCastingRules("", "Find Familiar", "", true, []).minimum).toBe(10);
    const legacy = spellSettings();
    expect(resolveMercurial(73, 1, "", 1, sheet, {}, 0, "", () => 3, legacy.actions).adjustment).toBe(-3);
    const play = {
      spells: { ...legacy, dieShifts: {}, minimumBurn: {}, actions: {} }
    } as unknown as import("@devils-toys/shared").PlayRules;
    expect(spellCastingStats(sheet, [], "Test", note, { ...casting, play }).die).toBe(20);
    expect(spellCastingRules("", "Find Familiar", "", true, [], play).minimum).toBe(0);
  });
});
