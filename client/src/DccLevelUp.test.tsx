import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dccStartingStock, type CharacterItem } from "@devils-toys/shared";
import { DccLevelButton, DccXpTarget } from "./DccLevelUp";
import { DccWizardSpellPicker } from "./DccWizardSpellPicker";
import { RoomRules } from "./PlayRules";
import { DccClericSpellList } from "./DccClericSpellList";
import { DccAbilityTable } from "./DccAbilityTable";

function header(sheet: Record<string, unknown>, gm = false, editable = true) {
  const xp = [10, 50, 110, 190, 290, 410, 550, 710, 890, 1090];
  return (
    renderToStaticMarkup(createElement(DccXpTarget, { sheet, thresholds: xp })) +
    renderToStaticMarkup(
      createElement(DccLevelButton, {
        sheet,
        gm,
        editable,
        busy: false,
        onOpen() {},
        rules: { creation: { survivorPromotion: true }, xp }
      })
    )
  );
}
describe("DCC sheet advancement", () => {
  it("keeps the original Luck visible after burning and bounds the play controls", () => {
    const luckRow = (sheet: Record<string, unknown>) =>
      renderToStaticMarkup(
        createElement(DccAbilityTable, {
          order: ["luck"],
          sheet,
          onAdjustLuck() {}
        })
      );
    expect(luckRow({ luck: 8 })).toContain("8 / 8");
    expect(luckRow({ luck: 8 })).toMatch(/<button[^>]*disabled[^>]*>Recover<\/button>/);
    expect(luckRow({ luck: 0, startingLuck: 8 })).toContain("0 / 8");
    expect(luckRow({ luck: 0, startingLuck: 8 })).toMatch(/disabled="" title="Burn 1 Luck"/);
    expect(luckRow({ luck: 4, startingLuck: 8 })).not.toMatch(/<button[^>]*disabled[^>]*>(?:Burn|Recover)<\/button>/);
  });
  it("shows a handwritten modifier in preference to the score table", () => {
    const table = renderToStaticMarkup(
      createElement(DccAbilityTable, {
        sheet: { stamina: 9, staminaModifier: "+1" },
        order: ["stamina"],
        modifiers: Array(16).fill(0)
      })
    );
    expect(table).toContain("<td>+1</td>");
  });
  it("shows cumulative progress and enables the next level at its threshold", () => {
    expect(header({ level: 1, xp: 42 })).toMatch(/\/50<\/span>.*disabled/);
    expect(header({ level: 1, xp: 50 })).not.toContain("disabled");
    expect(header({ level: 1, xp: 550 })).toContain(">/50<");
  });
  it("offers the explicit survivor exception only to the judge", () => {
    expect(header({ class: "zero", xp: 2 })).toContain("disabled");
    expect(header({ class: "zero", xp: 2 }, true)).toContain("Promote funnel survivor");
    expect(header({ class: "zero", xp: 10 }, true)).not.toContain("Promote funnel survivor");
  });
  it("lets a legacy class sheet supply its level and ends core advancement at ten", () => {
    expect(header({ class: "elf", level: "", xp: 42 })).not.toContain("disabled");
    expect(header({ class: "elf", level: 10, xp: 2000 })).not.toContain("<button");
    expect(header({ class: "elf", level: 10, xp: 2000 })).toContain("End of core progression");
    expect(header({ level: 1, xp: 80 }, false, false)).not.toContain("<button");
  });
});

it("offers only priced items approved for starting purchases, even in a mixed equipment list", () => {
  const gear = (id: string, cost: string): CharacterItem => ({
    id,
    name: id,
    label: id,
    cost,
    category: "Equipment",
    spec: "",
    detail: "",
    bulky: false,
    weapon: false
  });
  const candle = gear("dcc/candle", "1 cp");
  const ring = gear("dcc/enchanted-ring", "1 cp");
  const unknownPrice = gear("dcc/barding", "varies");
  const rules = { startingPurchaseIds: [candle.id, unknownPrice.id], coinValues: { cp: 1 } };
  expect(dccStartingStock({ equipment: [candle, ring, unknownPrice], magic: [ring] }, rules)).toEqual([candle]);
});

it("shows the cleric version of a spell with its continued results and expands only selected grants", () => {
  const markdown = [
    "#### Darkness",
    "Arcane version.",
    "#### LEVEL 1 DIVINE SPELLS",
    "#### Darkness",
    "**General** Divine darkness.",
    "**Manifestation** Shadows.",
    "### Magic · page 258",
    "Darkness (continued)",
    "**20+** A greater shadow.",
    "#### Blessing",
    "**General** Bless an ally.",
    "#### LEVEL 2 DIVINE SPELLS",
    "#### Banish",
    "Higher-level rules."
  ].join("\n\n");
  const render = (choosing: boolean) =>
    renderToStaticMarkup(
      createElement(DccClericSpellList, {
        markdown,
        names: ["Blessing", "Darkness"],
        selected: ["Darkness"],
        choosing,
        limit: 4,
        onChange() {}
      })
    );
  const chosen = render(true);
  expect(chosen).toContain("Divine darkness.");
  expect(chosen).toContain("A greater shadow.");
  expect(chosen).not.toMatch(/Arcane version|Higher-level rules|Darkness \(continued\)/);
  expect(chosen).toContain('data-expanded="true"');
  expect(chosen).toContain('data-expanded="false"');
  expect(chosen).not.toContain('type="checkbox"');
  expect(chosen).toContain('aria-pressed="true"');
  expect(chosen).toContain('aria-pressed="false"');
  expect(chosen.indexOf("Blessing")).toBeLessThan(chosen.indexOf("Darkness"));
  const random = render(false);
  expect(random).toContain("Darkness");
  expect(random).not.toContain("Blessing");
  expect(random).not.toContain('type="checkbox"');
  expect(random.match(/data-selected="true"/g)).toHaveLength(1);
  expect(random).toContain('data-expanded="true" data-selected="true"');
  expect(random).toContain('aria-label="Selected at random"');
});

it("offers higher-level cleric spells with their rules and excludes spells already known", () => {
  const markdown = [
    "#### LEVEL 1 DIVINE SPELLS",
    "#### Blessing",
    "First-level rules.",
    "#### LEVEL 2 DIVINE SPELLS",
    "#### Banish",
    "Banishment rules.",
    "#### Binding",
    "Binding rules."
  ].join("\n\n");
  const picker = renderToStaticMarkup(
    createElement(DccClericSpellList, {
      markdown,
      level: 2,
      known: ["binding"],
      selected: [],
      choosing: true,
      limit: 1,
      onChange() {}
    })
  );
  expect(picker).toContain("Banishment rules.");
  expect(picker).not.toMatch(/First-level rules|Binding rules/);
});

it("shows the wizard shortlist and learning DC", () => {
  const markdown = ["#### LEVEL 1 ARCANE SPELLS", "#### Sleep", "Slumber rules.", "#### Cantrip", "Trick rules."].join(
    "\n\n"
  );
  const html = renderToStaticMarkup(
    createElement(DccWizardSpellPicker, {
      data: {
        starting: [],
        remaining: 1,
        candidates: [["Sleep"]],
        options: [["Sleep", "Cantrip"]],
        checks: [],
        modifier: 3
      },
      starting: false,
      markdown,
      busy: false,
      pair: ["Patron Bond", "Invoke Patron"],
      dependent: "Patron Spell",
      setPicks() {},
      async attempt() {}
    })
  );
  expect(html).toContain("DC 11");
  expect(html).toContain("Slumber rules.");
  expect(html).not.toContain("Trick rules.");
  expect(html).toContain("Roll learning check");
});

it("keeps the elf's free patron pair distinct from its starting spell choices", () => {
  const html = renderToStaticMarkup(
    createElement(
      DccWizardSpellPicker,
      {
        data: { starting: ["Sleep"], remaining: 0, candidates: [], options: [["Sleep"]], checks: [], modifier: 1 },
        starting: true,
        markdown: [
          "#### LEVEL 1 ARCANE SPELLS",
          "#### Sleep",
          "Slumber rules.",
          "#### Patron Bond",
          "Bond rules.",
          "#### Invoke Patron",
          "Invocation rules."
        ].join("\n\n"),
        busy: false,
        pair: ["Patron Bond", "Invoke Patron"],
        dependent: "Patron Spell",
        freePair: true,
        setPicks() {},
        async attempt() {}
      },
      createElement("label", null, "Lucky first-level spell (optional)")
    )
  );
  expect(html).toMatch(
    /Lucky first-level spell[\s\S]*starting spell slots[\s\S]*Slumber rules\.[\s\S]*Patron spell rules[\s\S]*Bond rules\.[\s\S]*Invocation rules\./
  );
  expect(html).toContain("Lucky first-level spell");
  expect(html.match(/data-selected="true"/g)).toHaveLength(1);
});

it("puts rolled reversible spells first and shows two unmarked choices until a form is picked", () => {
  const render = (values: Record<string, string>) =>
    renderToStaticMarkup(
      <RoomRules.Provider
        value={{
          system: "fixture",
          advancement: {
            creation: {},
            play: { spells: { reverseForms: { Mending: "Tear", "Read Magic": "Obfuscate Magic" } } }
          } as unknown as import("@devils-toys/shared").DccAdvancement
        }}
      >
        {createElement(DccClericSpellList, {
          markdown: "",
          tradition: "arcane",
          selected: ["Sleep", "Mending", "Read Magic"],
          choosing: false,
          limit: 3,
          onChange() {},
          forms: { values, choose() {} }
        })}
      </RoomRules.Provider>
    );
  const initial = render({});
  expect(initial).toMatch(
    /Mending learned form[\s\S]*Tear[\s\S]*Read Magic learned form[\s\S]*Obfuscate Magic[\s\S]*Sleep/
  );
  expect(initial.match(/aria-pressed="false"/g)).toHaveLength(4);
  expect(initial.match(/aria-label="Selected at random"/g)).toHaveLength(2); // Desktop and mobile titles for Sleep only.
  expect(render({ Mending: "Tear" })).toMatch(/aria-pressed="true"><strong>Tear/);
});
