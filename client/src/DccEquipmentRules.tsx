import { Fragment, type ReactNode } from "react";
import { DccRuleBook } from "./DccRuleBook";
import { InlineMarkdown } from "./InlineMarkdown";
import "./DccEquipmentRules.css";

const equipmentRules: Record<string, string> = {
  backpack: "Finding an item in a backpack during combat takes one action.",
  crowbar: "A cooper's starting crowbar counts as a club.",
  "holy-symbol":
    "A cleric wields their holy symbol to turn unholy creatures. Roll a spell check using Personality and caster level.",
  "holy-water-1-vial": "One vial deals 1d4 damage to undead creatures and to some demons and devils.",
  lantern: "Lighting a lantern takes one action. One flask of oil fuels it for six hours.",
  "oil-1-flask":
    "Lit and thrown, oil deals 1d6 damage. A DC 10 Reflex save puts out the fire. Otherwise it deals another 1d6 each round. One flask fuels a lantern for six hours.",
  "thieves-tools":
    "A thief needs these tools to pick locks, find and disable traps, climb sheer surfaces, forge documents, and handle poisons.",
  "torch-each": "Lighting a torch takes one action.",
  "donkey-or-mule":
    "Travels 24 miles per day at 3 mph. In combat, moves 30 feet, has AC 11 and 2d8 hit dice, and bites at -1 for 1d2 damage.",
  pony: "Travels 32 miles per day at 4 mph. In combat, moves 40 feet, has AC 11 and 1d8+2 hit dice, and kicks at -2 for 1d2 damage.",
  "horse-regular":
    "Travels 32 miles per day at 4 mph. In combat, moves 60 feet, has AC 14 and 3d8 hit dice, and kicks at +2 for 1d4+2 damage. It spooks when wounded. If it attacks or spooks, the rider makes a DC 10 Agility check to stay mounted, rolling d20 if trained or d10 otherwise.",
  "horse-warhorse":
    "Travels 40 miles per day at 5 mph. In combat, moves 60 feet, has AC 14 and 4d8 hit dice, and kicks at +5 for 1d6+3 damage. It can attack with its own action die while mounted. It spooks the first time it falls below half HP."
};

const aliases: Record<string, string> = {
  "holy-water": "holy-water-1-vial",
  oil: "oil-1-flask",
  torch: "torch-each",
  donkey: "donkey-or-mule",
  mule: "donkey-or-mule",
  horse: "horse-regular",
  "regular-horse": "horse-regular",
  warhorse: "horse-warhorse",
  "war-horse": "horse-warhorse"
};

export function DccEquipmentBook({ label, itemId }: { label: string; itemId?: string }) {
  const name = label
    .trim()
    .replace(/\s+[×x]\s*\d+$/i, "")
    .replace(/\s*\(as club\)$/i, "")
    .trim();
  const slug = name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-$/, "");
  const key = itemId?.replace(/^dcc\//, "") ?? aliases[slug] ?? slug;
  const rule = Object.hasOwn(equipmentRules, key) ? equipmentRules[key] : undefined;
  return rule ? (
    <DccRuleBook label={name}>
      <p>{rule}</p>
    </DccRuleBook>
  ) : null;
}

export function DccPossessionRules({
  value,
  markdown = false,
  attack
}: {
  value: string;
  markdown?: boolean;
  attack?: (line: string) => ReactNode;
}) {
  if (attack)
    return (
      <>
        {value.split(/\r?\n/).map((line, index) => (
          <div className="dcc-weapon-row" key={index}>
            <span>
              {line}
              <DccEquipmentBook label={line} />
            </span>
            {attack(line)}
          </div>
        ))}
      </>
    );
  return (
    <>
      {value.split(/\r?\n/).map((line, index) => (
        <Fragment key={index}>
          {index > 0 && <br />}
          {markdown ? <InlineMarkdown>{line}</InlineMarkdown> : line}
          <DccEquipmentBook label={line} />
        </Fragment>
      ))}
    </>
  );
}
