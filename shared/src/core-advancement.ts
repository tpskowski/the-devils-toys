import type { CharacterEntry } from "./index.js";
import type { CoreHeroCreation } from "./core-hero-creation.js";

export const CORE_MILESTONES = ["turning-point", "showdown", "between-campaigns"] as const;
export type CoreMilestone = (typeof CORE_MILESTONES)[number];
export const CORE_MILESTONE_LABELS: Record<CoreMilestone, string> = {
  "turning-point": "Turning Point",
  showdown: "Showdown",
  "between-campaigns": "Between campaigns"
};

export interface CoreAdvancementGrant {
  id: number;
  characterId: number;
  milestone: CoreMilestone;
  label: string;
}

type FeatSwap = { index: number; expected: string; feat: string };
export type CoreAdvancementChoice =
  | { type: "advance"; skills: string[]; feat: string }
  | { type: "refine"; remove: string[]; add: string[]; swap?: FeatSwap }
  | { type: "campaign-change"; identity?: { field: "role" | "trope"; value: string }; swap?: FeatSwap };

export function coreAdvancementFeats(value: unknown): CharacterEntry[] {
  if (typeof value === "string") return value.trim() ? [{ title: "", text: value }] : [];
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === "string") return entry.trim() ? [{ title: "", text: entry }] : [];
    if (!entry || typeof entry !== "object") return [];
    const { title, text, catalogueId } = entry as Record<string, unknown>;
    return [
      {
        title: typeof title === "string" ? title : "",
        text: typeof text === "string" ? text : "",
        ...(typeof catalogueId === "string" ? { catalogueId } : {})
      }
    ];
  });
}

export function coreFeatReference(entry: CharacterEntry) {
  return entry.catalogueId ?? (entry.title || entry.text).trim();
}

export function coreAdvancementChange(
  definition: CoreHeroCreation,
  sheet: Readonly<Record<string, unknown>>,
  milestone: CoreMilestone,
  choice: CoreAdvancementChoice,
  catalogue: readonly CharacterEntry[]
) {
  const count = sheet.advancements ?? 0;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 3)
    throw new Error("Correct the Hero’s advancement count before applying a milestone.");
  const expected = milestone === "between-campaigns" ? "campaign-change" : count < 3 ? "advance" : "refine";
  if (choice.type !== expected) throw new Error("The Hero’s advancement options have changed. Review the sheet.");

  const patch: Record<string, unknown> = {};
  const summary: string[] = [];
  const feats = coreAdvancementFeats(sheet.feats);
  const findFeat = (id: string) => {
    const feat = catalogue.find(({ catalogueId }) => catalogueId === id);
    if (!feat || id === definition.youngFeat) throw new Error("Choose an available Core Feat.");
    if (feats.some((entry) => entry.catalogueId === id || entry.title.toLowerCase() === feat.title.toLowerCase()))
      throw new Error("This Hero already has that Feat.");
    return feat;
  };
  const skill = (key: string, delta: number) => {
    const field = definition.skills.find((option) => option.key === key);
    if (!field) throw new Error("Choose a Core Skill.");
    const prior = patch[key] ?? sheet[key] ?? 1;
    if (typeof prior !== "number" || !Number.isInteger(prior) || prior + delta < 1 || prior + delta > 3)
      throw new Error(`${field.label} must stay between 1 and 3.`);
    patch[key] = prior + delta;
  };
  const reward = () => {
    const before = sheet.adrenaline ?? 1;
    if (typeof before !== "number" || !Number.isInteger(before) || before < 0 || before > 6)
      throw new Error("Correct the Hero’s Adrenaline before applying a reward.");
    patch.adrenaline = Math.min(6, before + 1);
    summary.push(before < 6 ? "Gained 1 Adrenaline" : "Adrenaline already full");
  };
  if (choice.type === "advance") {
    if (choice.skills.length !== 2) throw new Error("Assign both Skill points.");
    choice.skills.forEach((key) => skill(key, 1));
    const feat = findFeat(choice.feat);
    patch.advancements = count + 1;
    patch.feats = [...feats, feat];
    summary.push(`Learned ${feat.title}`);
    reward();
  } else {
    if (choice.type === "refine" && (choice.remove.length || choice.add.length)) {
      if (
        choice.remove.length !== 2 ||
        choice.add.length !== 2 ||
        choice.remove.some((key) => choice.add.includes(key))
      )
        throw new Error("Move exactly two points between different Skills.");
      choice.remove.forEach((key) => skill(key, -1));
      choice.add.forEach((key) => skill(key, 1));
    }
    if (choice.swap) {
      const { index, expected, feat: replacement } = choice.swap;
      const original = feats[index];
      if (!original || coreFeatReference(original) !== expected) throw new Error("The Feat to replace has changed.");
      const feat = findFeat(replacement);
      patch.feats = feats.map((entry, position) => (position === index ? feat : entry));
      summary.push(`Replaced ${original.title || "an existing Feat"} with ${feat.title}`);
    }
    if (choice.type === "refine" && !choice.remove.length && !choice.swap) reward();
    if (choice.type === "campaign-change" && choice.identity) {
      const { field, value } = choice.identity;
      const picked = (field === "role" ? definition.roles : definition.tropes).find(({ id }) => id === value);
      if (!picked || sheet[field] === value || sheet[field] === picked.label)
        throw new Error("Choose a different Role or Trope.");
      patch[field] = value;
      summary.push(`Changed ${field === "role" ? "Role" : "Trope"} to ${picked.label}`);
    }
  }
  for (const { key, label } of definition.skills) if (patch[key] !== undefined) summary.push(`${label} ${patch[key]}`);
  return { patch, summary };
}
