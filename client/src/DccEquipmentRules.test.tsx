import { RoomRules } from "./PlayRules";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it } from "vitest";
import { DccEquipmentBook, DccPossessionRules } from "./DccEquipmentRules";

function renderToStaticMarkup(element: React.ReactNode) {
  const equipmentRules = Object.fromEntries(items.map(([id]) => [id, "Fixture item rule"]));
  return render(
    <RoomRules.Provider
      value={{
        system: "fixture",
        advancement: { play: { equipmentRules } } as unknown as import("@devils-toys/shared").DccAdvancement
      }}
    >
      {element}
    </RoomRules.Provider>
  );
}
const items = [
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
];
it.each(items)("shows a rules icon for %s in the shop and on the sheet", (id, label) => {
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

it("shows ordinary damage on a funnel sheet and identifies the thief alternative", () => {
  const value = "Knife (as dagger, 1d4/1d10) × 2";
  expect(renderToStaticMarkup(<DccPossessionRules weapons value={value} />)).toContain("Knife (as dagger, 1d4) × 2");
  expect(
    renderToStaticMarkup(<DccPossessionRules weapons backstabWeapons={{ dagger: "1d10" }} value={value} />)
  ).toContain("1d4, backstab 1d10");
});
