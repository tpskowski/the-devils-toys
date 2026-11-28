import type { GroupAssetDefinition, GroupPageDefinition } from "./index.js";

export const GROUP_ASSET_PROFILE_KEY = "$profile";

/** A profile changes the controls and their meaning, never the saved numbers. */
export function groupAssetSheet(definition: GroupAssetDefinition, values: Readonly<Record<string, unknown>>) {
  if (!definition.profiles?.length) {
    if (values[GROUP_ASSET_PROFILE_KEY] !== undefined)
      throw new Error("Choose an enabled rules profile for this asset.");
    return definition.sheet;
  }
  const id = values[GROUP_ASSET_PROFILE_KEY] ?? definition.defaultProfile;
  const profile = definition.profiles.find((profile) => profile.id === id);
  if (!profile) throw new Error("Choose an enabled rules profile for this asset.");
  return profile.sheet;
}

export function startingGroupAssetSheet(definition: GroupAssetDefinition, values: Record<string, unknown> = {}) {
  const next = { ...values };
  if (definition.profiles?.length && next[GROUP_ASSET_PROFILE_KEY] === undefined && definition.defaultProfile)
    next[GROUP_ASSET_PROFILE_KEY] = definition.defaultProfile;
  const sheet = groupAssetSheet(definition, next);
  for (const field of sheet.sections.flatMap((section) => section.fields))
    if (!(field.key in next) && field.defaultValue !== undefined) next[field.key] = field.defaultValue;
  return next;
}

/** Explicit shared asset kinds, with the legacy starship declaration kept readable. */
export function groupAssetDefinitions(definition: GroupPageDefinition | undefined): GroupAssetDefinition[] {
  if (definition?.groupAssets?.length) return [...definition.groupAssets];
  if (!definition?.starshipSheet) return [];
  return [
    {
      kind: "starship",
      label: "Starships",
      singularLabel: "Starship",
      emptyHint: "The party has no ship yet.",
      rulesQuery: "Starships",
      sheet: definition.starshipSheet
    }
  ];
}
