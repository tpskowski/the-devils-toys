import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { attackBonusRules, maneuverResult } from "@devils-toys/shared";
import { ManeuverChoice, ManeuverResult } from "./AttackManeuver";

const legacy = { title: "Signature move", label: "Move", minimum: 3, help: ["Choose before rolling."] };
const rules = {
  ...legacy,
  dialog: {
    title: "Pick a move",
    helpLabel: "Info",
    groupLabel: "Moves",
    chooseLabel: "Select",
    backLabel: "Return",
    rollLabel: "Try {roll}",
    pairedLabel: "Both",
    unreachable: "Too low",
    instructions: { new: "Roll {die}", reuse: "Reuse your last {die} result", automatic: "One {die} roll per round" },
    columns: 1,
    width: 420,
    buttonHeight: 48,
    iconSize: 30,
    colors: {
      paper: "#ffffff",
      ink: "#000000",
      line: "#cccccc",
      button: "#dddddd",
      metal: "#999999",
      active: "#333333",
      contrast: "#ffffff",
      accent: "#111111",
      roll: "#222222"
    },
    choices: [
      { value: "", label: "No Move" },
      { value: "Pushbacks", label: "Shove" },
      { value: "Custom", label: "Free", detail: "GM decides" }
    ]
  }
};
const handlers = { description: "", describe: () => {}, choose: () => {} };
it("retains the dropdown and required custom description for legacy systems", () => {
  const html = renderToStaticMarkup(
    <ManeuverChoice rules={legacy} name="Custom" options={options} die="d4" {...handlers} />
  );
  expect(html).toContain("<select");
  expect(html).toMatch(/<textarea[^>]*required/);
});
const effects = ["Three", "Four", "Five", "As above plus six", "As above plus seven"];
const options = [{ name: "Pushbacks", effects, contextStart: [0, 1, 2, 2, 2] }];
function render(outcome: string, total: number, resolved = false) {
  return renderToStaticMarkup(
    <ManeuverResult
      outcome={outcome}
      total={total}
      pendingDamage={!resolved}
      maneuver={maneuverResult(rules, "Pushbacks", undefined, options[0], total)}
    />
  );
}
it("uses the package class list, die and effect scale", () => {
  const combat = { reuseDeedClasses: ["scout"], mightyDeeds: options, maneuver: { ...rules, minimum: 5 } };
  expect(attackBonusRules(combat, "scout", "d6").options).toEqual(options);
  expect(attackBonusRules(combat, "scout", "").reuse).toBe(false);
  expect(attackBonusRules(combat, "other", "d6").options).toBeUndefined();
  expect(maneuverResult(combat.maneuver, "Pushbacks", undefined, options[0], 4).effect).toBeUndefined();
  expect(maneuverResult(combat.maneuver, "Pushbacks", undefined, options[0], 5).effect).toBe("Three");
});
it("opens a Custom-only dialog for an eligible class with an empty standard table", () => {
  const dialog = { ...rules.dialog, choices: rules.dialog.choices.filter((c) => c.value !== "Pushbacks") };
  const combat = { reuseDeedClasses: ["scout"], mightyDeeds: [], maneuver: { ...rules, dialog } };
  expect(attackBonusRules(combat, "scout", "d6").options).toEqual([]);
  expect(attackBonusRules({ ...combat, maneuver: legacy }, "scout", "d6").options).toBeUndefined();
});
it("shows only reachable previews and accepts Custom without a description", () => {
  const choice = (name: string, die = "d4") =>
    renderToStaticMarkup(<ManeuverChoice rules={rules} name={name} options={options} die={die} {...handlers} />);
  expect(choice("")).toContain("No Move");
  expect(choice("")).not.toContain("Three");
  expect(choice("Custom")).toContain("GM decides");
  expect(choice("Custom")).not.toContain("textarea");
  expect(choice("Pushbacks")).toContain("d4");
  expect(choice("Pushbacks")).toContain("Four");
  expect(choice("Pushbacks")).toContain("<details><summary>Effects by move roll</summary>");
  expect(choice("Pushbacks")).not.toContain("Five");
  expect(choice("Pushbacks", "d7+3")).not.toContain("Three");
  expect(choice("Pushbacks", "d7+3")).toContain("As above plus seven");
});
it("explains reuse and round tracking without asking for another roll", () => {
  const choice = (mode: "reuse" | "automatic") =>
    renderToStaticMarkup(<ManeuverChoice rules={rules} name="" options={options} die="d4" mode={mode} {...handlers} />);
  expect(choice("reuse")).toContain("Reuse your last d4 result");
  expect(choice("automatic")).toContain("One d4 roll per round");
  expect(choice("reuse")).not.toContain("and roll");
  expect(choice("automatic")).not.toContain("and roll");
});
it("keeps abbreviated previews separate from chat effects", () => {
  const option = options[0];
  const compact = {
    ...rules,
    dialog: {
      ...rules.dialog,
      choices: rules.dialog.choices.map((c) =>
        c.value === option.name ? { ...c, previews: ["Short", "B", "C", "D", "E"] } : c
      )
    }
  };
  const html = renderToStaticMarkup(
    <ManeuverChoice rules={compact} options={[option]} die="d3" name={option.name} {...handlers} />
  );
  expect(html).toContain("Short");
  expect(html).not.toContain("Effects by");
  expect(html).not.toContain("Three");
  expect(maneuverResult(rules, option.name, undefined, option, 3).effect).toBe("Three");
});
it("shows only successful effects, including critical hits and 7+ references", () => {
  expect(render("Hit", 2)).toContain("Failed");
  expect(render("Hit", 3)).toContain("Three");
  expect(render("Critical hit", 4)).toContain("Four");
  expect(render("Miss", 4)).not.toContain("Four");
  expect(render("Fumble", 3)).not.toContain("Three");
  expect(render("Hit", 10)).toContain("As above plus seven");
  expect(render("Hit", 10)).toContain("Five");
});
it("treats unresolved attacks as conditional until damage or a miss", () => {
  expect(render("", 3)).toContain("On a hit");
  expect(render("Critical threat", 3)).toContain("On a hit");
  expect(render("", 3, true)).toContain("Success");
  expect(render("Miss", 3, true)).toContain("Failed");
});
