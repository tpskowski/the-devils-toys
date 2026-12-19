import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  checkProfile,
  type DccAdvancement,
  thiefResult,
  dccSaves,
  prepareDccCheck,
  type DccCheck
} from "@devils-toys/shared";
import { DccCheckDialog } from "./DccCheckDialog";

describe("DCC sheet checks", () => {
  it("uses the installed class and check profiles for an unfamiliar class", () => {
    const rules = {
      classes: { scout: { promotion: { initiativePerLevel: true } } },
      play: {
        checks: {
          base: 12,
          untrained: 8,
          partialBonus: 3,
          twoHanded: 10,
          skillDice: [12],
          skillClasses: ["scout"]
        }
      }
    } as unknown as DccAdvancement;
    const sheet = { class: "scout", level: 3, agilityModifier: 1 };
    const profile = checkProfile(rules, sheet);
    expect(profile.skills).toBe(true);
    expect(checkProfile(rules, { class: "thief" }).skills).toBe(false);
    expect(prepareDccCheck(sheet, [], { key: "initiative", twoHanded: true }, undefined, profile)?.formula).toBe(
      "1d10+4"
    );
    expect(prepareDccCheck(sheet, [], { key: "agility", training: "Partial" }, undefined, profile)?.formula).toBe(
      "1d8+4"
    );
  });
  it("uses the sheet skill once, offers DC presets and supports a second action die", () => {
    const sheet = {
      class: "thief",
      sneakSilently: "+5",
      agilityModifier: 2,
      dccArmorPenalty: -2,
      actionDice: "1d20+1d14"
    };
    const thiefChecks = { sneakSilently: { help: "Move quietly", armor: true, presets: [{ dc: 10, label: "Stone" }] } };
    const html = renderToStaticMarkup(
      <DccCheckDialog
        profile={{ skills: true }}
        stat="sneakSilently"
        sheet={sheet}
        modifiers={[]}
        thiefChecks={thiefChecks}
        close={() => {}}
        roll={async () => {}}
      />
    );
    expect(html).toContain("Stone");
    expect(html).toContain("1d20+3");
    expect(html).toContain("d14");
    expect(html).not.toContain("Training");
    const options = { key: "sneakSilently" as const, actionSides: 14, applyArmor: false, dc: 12 };
    expect(prepareDccCheck(sheet, [], options, thiefChecks, { skills: true })?.result(7)).toContain("Success");
    expect(prepareDccCheck({ ...sheet, class: "warrior" }, [], options, thiefChecks)).toBeUndefined();
    expect(prepareDccCheck(sheet, [], { ...options, actionSides: 16 }, thiefChecks, { skills: true })).toBeUndefined();
  });
  it("preserves a natural-one trap trigger after Luck and revises poison failure", () => {
    const rule = { help: "Traps", presets: [], naturalOne: "Trap triggered" };
    const check = prepareDccCheck(
      { class: "thief", disableTrap: 4 },
      [],
      { key: "disableTrap", dc: 10 },
      { disableTrap: rule },
      { skills: true }
    )!;
    expect(check.result(1)).toContain("Trap triggered");
    expect(check.result(2)).not.toContain("Trap triggered");
    expect(thiefResult({ total: 12, dc: 10, trigger: rule.naturalOne })).toBe("12 vs DC 10 · Trap triggered");
    expect(
      prepareDccCheck(
        { class: "thief", disableTrap: 12 },
        [],
        { key: "disableTrap", dc: 10 },
        { disableTrap: rule },
        { skills: true }
      )!.result(1)
    ).toBe("13 vs DC 10 · Trap triggered");
    expect(thiefResult({ total: 9, dc: 10, failure: "Poisoned" })).toContain("Poisoned");
    expect(thiefResult({ total: 10, dc: 10, failure: "Poisoned" })).toBe("10 vs DC 10 · Success");
  });
  it.each(dccSaves)("uses the complete %s bonus exactly once", (key) => {
    const check = prepareDccCheck({ [key]: "+3", agilityModifier: 2, staminaModifier: 2, personalityModifier: 2 }, [], {
      key,
      dc: 15,
      adjustment: -1
    })!;
    expect(check.formula).toBe("1d20+2");
    expect(check.result(13)).toBe("15 vs DC 15 · Success");
    expect(check.result(12)).toContain("Failure");
  });
  it("uses training and a handwritten modifier, with no verdict for a hidden DC", () => {
    const sheet = { strength: 16, strengthModifier: -1 };
    const check = prepareDccCheck(sheet, [], { key: "strength" })!;
    expect(check.formula).toBe("1d20-1");
    expect(check.result(10)).toBe("9");
    expect(prepareDccCheck(sheet, [], { key: "strength", training: "Untrained" })?.formula).toBe("1d10-1");
    expect(prepareDccCheck(sheet, [], { key: "strength", training: "Partial" })?.formula).toBe("1d10+1");
    expect(prepareDccCheck({}, [], { key: "strength" })).toBeUndefined();
  });
  it("tests current Luck, including ties, without a bonus", () => {
    const check = prepareDccCheck({ luck: 8, startingLuck: 14, luckModifier: 1 }, [], {
      key: "luck",
      adjustment: 2,
      dc: 15
    })!;
    expect(check.formula).toBe("1d20");
    expect(check.result(8)).toBe("8 vs Luck 8 · Success");
    expect(check.result(9)).toContain("Failure");
  });
  it("adds warrior level on either die when the sheet has no precomputed total", () => {
    const warrior = { class: "warrior", level: 3, agilityModifier: 2 };
    expect(prepareDccCheck(warrior, [], { key: "initiative" }, undefined, { initiativePerLevel: true })?.formula).toBe(
      "1d20+5"
    );
    expect(
      prepareDccCheck(warrior, [], { key: "initiative", twoHanded: true }, undefined, { initiativePerLevel: true })
        ?.formula
    ).toBe("1d16+5");
    expect(prepareDccCheck({ ...warrior, class: "elf" }, [], { key: "initiative", twoHanded: true })?.formula).toBe(
      "1d16+2"
    );
    expect(prepareDccCheck({ ...warrior, initiative: "+5" }, [], { key: "initiative", twoHanded: true })?.formula).toBe(
      "1d16+5"
    );
  });
  it("uses the sheet initiative once and returns a total without a DC", () => {
    const sheet = { initiative: "+4", agilityModifier: 2, initiativeBonus: 2 };
    const normal = prepareDccCheck(sheet, [], { key: "initiative", dc: 15 })!;
    expect(normal.formula).toBe("1d20+4");
    expect(normal.result(10)).toBe("14");
    const alternate = prepareDccCheck(sheet, [], { key: "initiative", twoHanded: true, adjustment: -1 })!;
    expect(alternate.formula).toBe("1d16+3");
    expect(alternate.result(12)).toBe("15");
  });
  it("offers training for skills only and excludes DC for Luck", () => {
    const dialog = (stat: DccCheck) =>
      renderToStaticMarkup(
        createElement(DccCheckDialog, {
          stat,
          sheet: { luck: 8, agility: 3, willSave: 0, initiative: "+2" },
          modifiers: [-3],
          close() {},
          async roll() {}
        })
      );
    expect(dialog("agility").match(/<svg/g)).toHaveLength(4);
    expect(dialog("willSave").match(/<svg/g)).toHaveLength(1);
    expect(dialog("agility")).toContain("Training");
    expect(dialog("agility")).toContain("1d20-3");
    expect(dialog("willSave")).not.toContain("Training");
    expect(dialog("willSave")).toContain("DC (optional)");
    expect(dialog("initiative")).toContain("Two-handed weapon (d16)");
    expect(dialog("initiative")).toContain("1d20+2");
    expect(dialog("initiative")).not.toMatch(/Training|DC \(optional\)/);
    expect(dialog("luck")).not.toContain("DC (optional)");
  });
});
