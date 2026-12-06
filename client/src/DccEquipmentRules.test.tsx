import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DccEquipmentBook, DccPossessionRules } from "./DccEquipmentRules";

it.each([
  ["backpack", "Backpack"],
  ["crowbar", "Crowbar"],
  ["holy-symbol", "Holy symbol"],
  ["holy-water-1-vial", "Holy water, 1 vial"],
  ["lantern", "Lantern"],
  ["oil-1-flask", "Oil, 1 flask"],
  ["thieves-tools", "Thieves’ tools"],
  ["torch-each", "Torch, each"],
  ["donkey-or-mule", "Donkey or mule"],
  ["pony", "Pony"],
  ["horse-regular", "Horse, regular"],
  ["horse-warhorse", "Horse, warhorse"]
])("shows a rules icon for %s in the shop and on the sheet", (id, label) => {
  const shop = renderToStaticMarkup(<DccEquipmentBook itemId={"dcc/" + id} label={label} />);
  const sheet = renderToStaticMarkup(<DccPossessionRules value={label + " × 2"} />);
  expect(shop).toContain(`aria-label="Show ${label} rules"`);
  expect(sheet).toContain(`aria-label="Show ${label} rules"`);
});

it("handles occupation variants and keeps silver-tipped arrows and other gear as plain entries", () => {
  const sheet = renderToStaticMarkup(
    <DccPossessionRules value={"Crowbar (as club)\nArrow, silver-tipped\nChalk, 1 piece"} />
  );
  expect(sheet).toContain("Crowbar (as club)");
  expect(sheet).toContain("Show Crowbar rules");
  expect(sheet.match(/<button/g)).toHaveLength(1);
  expect(renderToStaticMarkup(<DccEquipmentBook itemId="dcc/arrow-silver-tipped" label="Arrow, silver-tipped" />)).toBe(
    ""
  );
});
