import { creationEntryFrom, type ResolvedCreationDefinition } from "@devils-toys/shared";
import { findRuleExcerpt } from "./rules";

export const pasionId = "pasion-de-las-pasiones";
export const twinBook = "El Gemelo";

export type RoomStar = {
  id: number;
  activeBy: readonly unknown[];
  poolRoomId: number | null;
  creation: unknown;
  sheet: Record<string, unknown>;
};

// The character list can include a player's library from other rooms.
export function occupiedPlaybooks(cast: readonly RoomStar[], roomId: number, self: number) {
  const occupied = new Map<string, string>();
  for (const star of cast) {
    const book = star.sheet.playbook;
    if (star.id === self || typeof book !== "string" || (!star.activeBy.length && star.poolRoomId !== roomId)) continue;
    if (!star.creation || !occupied.has(book)) occupied.set(book, star.creation ? "In progress" : "Taken");
  }
  return occupied;
}
export const castProfiles = new Map([
  ["La Belleza", { portrait: 26, moves: 2, feature: "", prompt: "What do you want the attention for?" }],
  ["El Caballero", { portrait: 27, moves: 2, feature: "", prompt: "Who remembers the trouble you used to get into?" }],
  [
    "La Doña",
    {
      portrait: 28,
      moves: 2,
      feature: "Your Network",
      prompt:
        "Name two Schemes and their targets. Choose from Bring Them Together, Keep Them Apart, Opportunity, Protection and Seize Property."
    }
  ],
  [
    "La Empleada",
    {
      portrait: 29,
      moves: 1,
      feature: "Your Suitors",
      prompt: "Name the two people courting you. Which one is your Love?"
    }
  ],
  [
    twinBook,
    {
      portrait: 0,
      moves: 1,
      feature: "",
      prompt: "Who agreed to be your twin? Is the resemblance a secret? What do they have that you want?"
    }
  ],
  [
    "El Jefe",
    {
      portrait: 30,
      moves: 1,
      feature: "Thugs",
      prompt: "Name four to six Thugs. Which of them still follows orders without question?"
    }
  ]
]);

export const scriptFields = {
  name: "$name",
  pronouns: "pronouns",
  look: "look",
  feature: "feature",
  role: "role",
  relationships: "relationships",
  backstory: "backstory",
  "last-time-on": "recapLog"
} as const;

export type ScriptField = keyof typeof scriptFields;

// The resolved packet is also the source of the exact strings accepted by the grant.
export function pasionBooks(definition: ResolvedCreationDefinition) {
  const steps = new Map(definition.steps.map((item) => [item.step.id, item]));
  const packet = steps.get("playbook");
  const cards = steps.get("starting-cards")?.step;
  if (
    packet?.step.kind !== "packet" ||
    packet.step.into?.field !== "playbook" ||
    packet.step.dice ||
    packet.options?.length !== castProfiles.size ||
    cards?.kind !== "grant" ||
    cards.entryInto?.field !== "cards" ||
    cards.reviewFrom?.join() !== "playbook" ||
    cards.items?.length ||
    cards.roll?.length ||
    steps.get("session-zero")?.step.kind !== "rules" ||
    steps.get("curtain-up")?.step.kind !== "rules" ||
    definition.steps.some(
      ({ step }) =>
        !step.optional &&
        !(step.id in scriptFields) &&
        !["session-zero", "playbook", "starting-cards", "curtain-up"].includes(step.id)
    )
  )
    return;
  for (const [id, field] of Object.entries(scriptFields)) {
    const step = steps.get(id)?.step;
    if (step?.kind !== "text" || step.field !== field) return;
  }
  const books = [];
  for (const option of packet.options) {
    const profile = castProfiles.get(option.name);
    if (!profile || option.tables.length) return;
    const entries = option.gear.map((raw) => ({ raw, ...creationEntryFrom(raw) }));
    const required = ["Your Question", "Last Time On", profile.feature].filter(Boolean);
    const fixed = entries.filter((entry) => required.includes(entry.title));
    const moves = entries.filter((entry) => !required.includes(entry.title));
    if (new Set(fixed.map((c) => c.title)).size !== required.length || moves.length < profile.moves) return;
    const question = fixed.find((c) => c.title === "Your Question")!.text.split("?")[0] + "?";
    books.push({
      name: option.name,
      profile,
      fixed,
      moves,
      question,
      intro: (option.prose ?? "").split(" Choose ")[0]
    });
  }
  return books;
}

export type PasionBooks = NonNullable<ReturnType<typeof pasionBooks>>;

export function playbookPrompts(markdown: string, book: string) {
  const lines = (heading: string) =>
    findRuleExcerpt(markdown, heading + " for " + book)
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean);
  return {
    connections: lines("Relationships")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2)),
    recaps: lines("Last Time On").filter((line) => /^\d+\. /.test(line))
  };
}
