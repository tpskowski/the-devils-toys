import type { CharacterFieldDefinition, CharacterSheetDefinition } from "./index.js";

const attributeConditions: Readonly<Record<string, { key: string; label: string }>> = {
  brawn: { key: "hurt", label: "Hurt" },
  nerves: { key: "nervous", label: "Nervous" },
  smooth: { key: "like-a-fool", label: "Like a Fool" },
  focus: { key: "distracted", label: "Distracted" },
  crime: { key: "scared", label: "Scared" }
};

export interface CoreRollOption {
  key: string;
  label: string;
  score: number;
}

export interface CoreRollGear {
  index: number;
  label: string;
}

export interface CoreRollWeapon extends CoreRollGear {
  ammo: import("./character-items.js").CoreWeaponAmmo;
  jam: boolean;
  accurate: boolean;
  rapidFire: boolean;
  explosive: boolean;
  singleShot: boolean;
  shortRange: boolean;
  ranges: import("./character-items.js").CoreWeaponRanges;
  fullAutoRanges: readonly import("./character-items.js").CoreCombatRange[];
  bulky: boolean;
}

export interface CoreRollHero {
  id: number;
  name: string;
  attributes: (CoreRollOption & { condition?: string })[];
  skills: CoreRollOption[];
  broken: boolean;
  adrenaline?: number;
  gear?: CoreRollGear[];
  jamWeapons?: (CoreRollGear & { ammo: import("./character-items.js").CoreWeaponAmmo })[];
  weapons?: CoreRollWeapon[];
  coveringFire?: { available: boolean; reactionDice: number };
  aim?: { available: boolean; target?: { id: number; name: string }; weapon?: CoreRollGear; ready?: boolean };
  combatCover?: import("./core-combat.js").CoreCoverOptions;
}

export function coreRollOptions(definition: CharacterSheetDefinition, sheet: Readonly<Record<string, unknown>>) {
  const stats = definition.layout?.kind === "folio" ? definition.layout.stats : [];
  const sections = stats
    .filter((key) => Object.hasOwn(attributeConditions, key))
    .flatMap((key) => definition.sections.filter((section) => section.id === key));
  const enabled = (key: string) => sheet[key] === true;
  function option(field: CharacterFieldDefinition): CoreRollOption | undefined {
    const saved = sheet[field.key] ?? field.defaultValue;
    const score = typeof saved === "string" && saved.trim() ? Number(saved) : saved;
    if (field.kind !== "number" || typeof score !== "number" || !Number.isSafeInteger(score) || score < 0) return;
    return { key: field.key, label: field.label, score };
  }
  const attributes = sections.flatMap((section) => {
    const field = section.fields.find(({ key }) => key === section.id);
    const attribute = field && option(field);
    const condition = attributeConditions[section.id];
    return attribute ? [{ ...attribute, condition: enabled(condition.key) ? condition.label : undefined }] : [];
  });
  const skills = sections.flatMap((section) =>
    section.fields.flatMap((field) => {
      const skill = field.key !== section.id && option(field);
      return skill ? [skill] : [];
    })
  );
  return { attributes, skills, broken: enabled("broken") };
}

export function coreHeroPool(
  hero: CoreRollHero,
  attributeKey: string,
  skillKey: string,
  modifier: number,
  reckless: boolean,
  adrenalineDice = 0,
  clearDistracted = false,
  ignoreNervous = false
) {
  const attribute = hero.attributes.find(({ key }) => key === attributeKey);
  const skill = hero.skills.find(({ key }) => key === skillKey);
  if (!attribute || !skill) return;
  const ignored =
    (clearDistracted && attribute.key === "focus" && attribute.condition === "Distracted") ||
    (ignoreNervous && attribute.key === "nerves" && attribute.condition === "Nervous");
  const condition = ignored ? undefined : attribute.condition;
  const penalties = [condition, hero.broken ? "Broken" : undefined].filter((label): label is string => Boolean(label));
  const raw = attribute.score + skill.score - penalties.length + modifier + Number(reckless) + adrenalineDice;
  return { count: Math.max(2, Math.min(9, raw)), raw, attribute, skill, penalties };
}
