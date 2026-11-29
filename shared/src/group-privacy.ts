import type { GroupPageDefinition, RoomRole } from "./index.js";

/** Reserved in group-state storage, even if the originating module is disabled. */
export const DIRECTOR_GROUP_PREFIX = "$director.";

export function groupStateForReader(state: Readonly<Record<string, unknown>>, role: RoomRole) {
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => role === "gm" || !key.startsWith(DIRECTOR_GROUP_PREFIX))
  );
}

export function groupDefinitionForReader(definition: GroupPageDefinition, role: RoomRole): GroupPageDefinition {
  return {
    ...definition,
    sections: definition.sections.filter((section) => role === "gm" || section.visibility !== "gm")
  };
}
