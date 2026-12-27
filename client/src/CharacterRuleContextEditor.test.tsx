import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CharacterRuleContextEditor, type CharacterContextChoices } from "./CharacterRuleContextEditor";

const choices: CharacterContextChoices = {
  profiles: [{ id: "basic", label: "Basic", mechanics: {} }],
  variants: []
};

function render(
  sheetOptions?: CharacterContextChoices["sheetOptions"],
  modules: string[] = [],
  requiredModules: string[] = []
) {
  return renderToStaticMarkup(
    <CharacterRuleContextEditor
      context={{ profile: "basic", resolutions: {}, modules }}
      requiredModules={requiredModules}
      choices={{ ...choices, sheetOptions }}
      busy={false}
      onSave={async () => {}}
    />
  );
}

const option = { group: "Guilds", label: "Climbing", id: "climb" };

it("omits an empty picker and offers enabled fields without selecting them on a blank sheet", () => {
  expect(render([])).toBe("");
  const html = render([option]);
  expect(html).toContain("Guilds · Manage fields");
  expect(html).toContain("Apply fields");
  expect(html).toContain('type="checkbox"');
  expect(html).not.toContain("checked");
});

it("keeps automatic dependencies checked while letting the player release manual selections", () => {
  const active = render([option], [], ["climb"]);
  expect(active).toMatch(/<input[^>]*disabled[^>]*>/);
  expect(active).toContain("Climbing · in use");
  const manual = render([option], ["climb"], ["climb"]);
  expect(manual).toMatch(/<input[^>]*checked[^>]*>/);
  expect(manual).not.toMatch(/<input[^>]*disabled/);
});
