import { useId } from "react";
import { clericPowers } from "./DccClericReview";
import { DccRuleBook } from "./DccRuleBook";
import { RulesMarkdown } from "./RulesMarkdown";

const sources: Record<string, string> = {
  mightyDeedsOfArms: "Mighty Deed of Arms",
  shieldBashActionDie: "Sword and board",
  infravision: "Infravision",
  undergroundSkills: "Underground Skills",
  fixedLuck: "Luck",
  luckyWeapon: "Luck",
  deedDie: "Attack modifier",
  initiativeBonus: "Initiative",
  criticalThreatRange: "Critical hits",
  luckyFirstLevelSpell: "Luck",
  ironVulnerability: "Vulnerabilities",
  heightenedSenses: "Heightened Senses",
  invokePatronUses: "Supernatural patrons",
  patrons: "Supernatural patrons",
  familiar: "Familiars",
  corruption: "CORRUPTION",
  spellburn: "SPELLBURN",
  patronTaint: "Supernatural patrons",
  stealth: "Stealth",
  lucky: "Good luck charm",
  twoWeaponFighting: "Two-weapon Fighting",
  nightlyLuck: "Good luck charm",
  luckDie: "Luck and Wits",
  backstab: "Backstab",
  sneakSilently: "Sneak silently",
  hideInShadows: "Hide in shadows",
  pickPocket: "Pick pocket",
  climbSheerSurfaces: "Climb sheer surfaces",
  pickLock: "Pick lock",
  findTrap: "Find trap and disable trap",
  disableTrap: "Find trap and disable trap",
  forgeDocument: "Forge document",
  disguiseSelf: "Disguise self",
  readLanguages: "Read languages",
  handlePoison: "Handle poison",
  castSpellFromScroll: "Cast spell from scroll",
  scrollCheckModifier: "Cast spell from scroll",
  layOnHands: "Lay on hands",
  turnUnholy: "Turn unholy",
  divineAid: "Divine aid"
};

export function isClassAbility(section: string, key: string) {
  return (
    ["cleric", "thief", "warrior", "wizard", "dwarf", "elf", "halfling"].includes(section) &&
    Object.hasOwn(sources, key)
  );
}

export function classAbilityRules(markdown: string, section: string, key: string) {
  const power = clericPowers.find((power) => power.key === key);
  if (power) return power.entry.exec(markdown)?.[1]?.trim();
  if (key === "patronTaint")
    return "When a spell result calls for patron taint, use the taint rules for the wizard’s patron. Follow the spell’s result for a caster without a patron.";
  const source = section === "thief" && key === "nightlyLuck" ? "Luck and Wits" : sources[key];
  if (key === "corruption" || key === "spellburn") {
    return markdown
      .split(new RegExp("^#### " + source + "[ \\t]*\\r?$", "m"))[1]
      ?.split(/^#{1,4} /m)[0]
      .trim();
  }
  const chapter = key === "familiar" ? "wizard" : section;
  const pages = markdown.split(/^### (.+?) · page \d+[ \t]*\r?$/gm);
  let text = "";
  for (let i = 1; i < pages.length; i += 2) {
    if (pages[i].toLowerCase() === chapter) text += pages[i + 1];
  }
  // Some abilities continue past the class name printed at a page break.
  text = text.replace(/^#### [A-Z ]+\r?$/gm, "");
  const match = new RegExp("^(?:#### " + source + "\\s*$|" + source + ":)[ \\t]*", "im").exec(text);
  return (
    match &&
    text
      .slice(match.index + match[0].length)
      .split(/^(?:#{1,4} |[A-Z][\w ’’-]{0,36}:)/m)[0]
      .trim()
  );
}

function AbilityText({
  markdown,
  section,
  fieldKey,
  loading
}: {
  markdown: string;
  section: string;
  fieldKey: string;
  loading: boolean;
}) {
  const id = useId();
  const rules = classAbilityRules(markdown, section, fieldKey);
  return rules ? (
    <RulesMarkdown markdown={rules} idPrefix={id} />
  ) : (
    <p>{loading ? "Loading rules…" : "Ability rules unavailable."}</p>
  );
}

export function DccClassAbility({
  section,
  fieldKey,
  label,
  value,
  markdown,
  loading,
  requestRules,
  party
}: {
  section: string;
  fieldKey: string;
  label: string;
  value: unknown;
  markdown: string;
  loading: boolean;
  requestRules: () => void;
  party?: boolean;
}) {
  const Name = party ? "dt" : "span";
  const Detail = party ? "dd" : "span";
  const text = String(value ?? "").trim();
  return (
    <div className="dcc-class-ability wide">
      <Name className="dcc-class-ability-name">{label}</Name>
      <Detail className="dcc-class-ability-detail">
        {text && text !== "—" && text !== "-" && <span>{text}</span>}
        <span onMouseEnter={requestRules} onFocus={requestRules} onClick={requestRules}>
          <DccRuleBook label={label}>
            <AbilityText markdown={markdown} section={section} fieldKey={fieldKey} loading={loading} />
          </DccRuleBook>
        </span>
      </Detail>
    </div>
  );
}
