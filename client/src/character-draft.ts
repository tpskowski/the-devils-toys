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
  const keys = new Set([...Object.keys(baseline.sheet), ...Object.keys(draft.sheet)]);
  for (const key of keys) {
    if (JSON.stringify(draft.sheet[key]) === JSON.stringify(baseline.sheet[key])) continue;
    if (draft.sheet[key] === undefined) delete sheet[key];
    else sheet[key] = draft.sheet[key];
  }
  return { name: draft.name === baseline.name ? saved.name : draft.name, sheet };
}
