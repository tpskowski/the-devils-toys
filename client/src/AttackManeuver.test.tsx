import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { attackBonusRules, maneuverResult } from "@devils-toys/shared";
import { ManeuverChoice, ManeuverResult } from "./AttackManeuver";

const rules = { title: "Signature move", label: "Move", minimum: 3, help: ["Choose before rolling."] };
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
it("offers a preview, no declaration and a required custom description", () => {
  const choice = (name: string) =>
    renderToStaticMarkup(
      <ManeuverChoice
        rules={rules}
        name={name}
        options={options}
        description=""
        choose={() => {}}
        describe={() => {}}
      />
    );
  expect(choice("")).toContain("No Move");
  expect(choice("Custom")).toContain("required");
  expect(choice("Pushbacks")).toContain("As above plus seven");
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
