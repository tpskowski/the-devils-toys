export interface CharacterDraft {
  name: string;
  sheet: Record<string, unknown>;
}

/** Keep edits made since the request started, and take saved values for untouched fields. */
export function rebaseCharacterDraft(
  baseline: CharacterDraft,
  draft: CharacterDraft,
  saved: CharacterDraft
): CharacterDraft {
  const sheet = { ...saved.sheet };
  let gearConflict = false;
  const keys = new Set([...Object.keys(baseline.sheet), ...Object.keys(draft.sheet)]);
  for (const key of keys) {
    if (JSON.stringify(draft.sheet[key]) === JSON.stringify(baseline.sheet[key])) continue;
    // A background refresh may contain a purchase made in a different tab. Keep
    // the original revision on overlapping edits so the server rejects the stale write.
    if (
      (key === "dccInventory" || key === "treasure") &&
      saved.sheet.dccGearRevision !== baseline.sheet.dccGearRevision &&
      JSON.stringify(saved.sheet[key]) !== JSON.stringify(baseline.sheet[key]) &&
      JSON.stringify(saved.sheet[key]) !== JSON.stringify(draft.sheet[key])
    )
      gearConflict = true;
    if (draft.sheet[key] === undefined) delete sheet[key];
    else sheet[key] = draft.sheet[key];
  }
  if (gearConflict) sheet.dccGearRevision = baseline.sheet.dccGearRevision;
  return { name: draft.name === baseline.name ? saved.name : draft.name, sheet };
}
