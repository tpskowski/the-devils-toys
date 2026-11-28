import { findRuleExcerpt } from "./rules";

const keyForRule = (value: string) => value.trim().toLowerCase().replace(/’/g, "'");
const plainText = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/[*_]/g, "")
    .trim();

export function startingGearLabel(label: string) {
  return label
    .replace(/\b1\$\s*/g, "")
    .replace(/^One item of your choice$/i, "Item of your choice")
    .replace(/^item/, "Item");
}

export function coreHeroRules(markdown: string) {
  const sections = new Map<string, string>();
  function section(title: string) {
    const key = keyForRule(title);
    const cached = sections.get(key);
    if (cached !== undefined) return cached;
    const [heading, ...lines] = findRuleExcerpt(markdown, title).split(/\r?\n/);
    const text = keyForRule(heading.replace(/^#+\s+/, "")) === key ? plainText(lines.join("\n")) : "";
    sections.set(key, text);
    return text;
  }

  function summary(title: string) {
    return (
      section(title)
        .split(/\n\s*\n/)[0]
        ?.replace(/\s+/g, " ") ?? ""
    );
  }

  const attributes = ["Brawn", "Nerves", "Smooth", "Focus", "Crime"];
  const attributeRules = new Map<string, string>();
  const skillRules = new Map<string, string>();
  for (const attribute of attributes) {
    const text = section("Core Attribute — " + attribute);
    attributeRules.set(attribute, text.split(/\n\s*\n/)[0] ?? "");
    for (const match of text.matchAll(/^-\s+([^:\n]+):\s*(.+)$/gm)) {
      skillRules.set(match[1], match[2]);
    }
  }

  function rows(title: string) {
    return section(title)
      .split("\n")
      .filter((line) => line.startsWith("|"))
      .map((line) =>
        line
          .split("|")
          .slice(1, -1)
          .map((cell) => cell.trim())
      );
  }

  const toolEffects = rows("Gear Prices").filter(([price]) => /^\d+\$$/.test(price));
  const gunEffects = rows("Guns and Ammunition").filter(([price]) => /^\d+\$$/.test(price));
  const gearHelp = "An item can also grant Help when it makes a task easier, at the Director’s discretion.";
  const gearSacrifice = "Relevant gear can be sacrificed for +1 on a roll.";

  function gear(name: string, rideSpeed?: number) {
    if (rideSpeed !== undefined) {
      return "Starting Speed " + rideSpeed + ". Speed contributes to your crew’s starting Speed in a chase.";
    }
    if (/^\d+ Mags?\s+\(/.test(name)) return "Spare ammunition. Spend a spare Mag for that weapon when reloading.";
    const item = keyForRule(name);
    const lookup = item === "knife" || item === "sword" ? "knife/sword" : item;
    const [, , toolEffect] = toolEffects.find(([, label]) => keyForRule(label) === lookup) ?? [];
    if (toolEffect) return toolEffect.replace(/[.!?]$/, "") + ". " + gearSacrifice;
    const silentPistol = item === "pistol with silencer";
    const lookupGun = silentPistol ? "pistol" : item;
    const [, , featList, melee, close, medium, long] =
      gunEffects.find(([, label]) => {
        const key = keyForRule(label);
        return lookupGun === key || lookupGun.startsWith(key + " (");
      }) ?? [];
    if (melee !== undefined) {
      return (
        (silentPistol
          ? "Gun Feat: Silent."
          : featList === "No Feat"
            ? "No Gun Feats."
            : "Gun Feats: " + featList + ".") +
        "\nRange modifiers: Melee " +
        melee +
        ", Close " +
        close +
        ", Medium " +
        medium +
        ", Long " +
        long +
        ". X means unavailable. G means Gamble."
      );
    }
    const [, , ammunition] = gunEffects.find(([, label]) => keyForRule(label) === lookup) ?? [];
    if (ammunition) return ammunition.replace(/[.!?]$/, "") + ".";
    return "This item has no listed Core stat block or fixed bonus. " + gearHelp + " " + gearSacrifice;
  }

  return {
    summary,
    feat: section,
    attribute: (name: string) =>
      attributeRules.get(name) || "Add an Attribute and a Skill to determine your starting dice pool.",
    skill: (name: string) =>
      skillRules.get(name) || "Use a Skill with an Attribute to determine your starting dice pool.",
    gear
  };
}

export const coreHeroReviewRules = {
  name: "Personal Data records your Hero’s name, job, age, catchphrase, and flaw.",
  job: "Your job can give you access to information, contacts, or specialized knowledge.",
  catchphrase:
    "Your catchphrase guides how you play your Hero. The Director can use it when deciding whether to award a Spotlight.",
  flaw: "Your flaw is a recurring complication. The Director can invoke it to impose −1 on a relevant roll.",
  experience:
    "An Old Hero can start with one Experience. Once per Shot, a relevant Experience can help or hinder a meaningful action.",
  adult: "Adult Heroes use the standard starting resources and choose two Role Feats.",
  young: "Young Heroes choose one Role Feat, gain Too Young to Die, and start with 2 Adrenaline.",
  old: "Old Heroes choose one extra Role or Trope Feat, start with 2 Lethal Bullets, and may start with one Experience.",
  adrenaline:
    "Spend Adrenaline for bonus dice or to activate certain Feats. Most Heroes start with 1. Young Heroes start with 2.",
  spotlight:
    "Spend a Spotlight for an Extreme Success, to remove a Condition, or to save a Hero. Start with 1 Spotlight.",
  cash: "Spend Cash on goods and services during a mission. Start with 1 Cash, or 3 if you have Cash Flow.",
  lethalBullets: "Lethal Bullets fill chambers in Death Roulette. Heroes start with 1, or 2 if they are Old."
};
