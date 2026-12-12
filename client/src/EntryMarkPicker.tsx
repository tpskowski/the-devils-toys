import { useState } from "react";
import { entryMarkState, type CharacterFieldDefinition } from "@devils-toys/shared";

export function EntryMarkPicker({
  rule,
  entries,
  limit,
  busy,
  apply
}: {
  rule: NonNullable<CharacterFieldDefinition["entryMarking"]>;
  entries: unknown[];
  limit: number;
  busy: boolean;
  apply: (selected: number[]) => void;
}) {
  const options = entries.flatMap((entry, index) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      !("title" in entry) ||
      typeof entry.title !== "string" ||
      !entry.title.trim() ||
      !("text" in entry) ||
      typeof entry.text !== "string"
    )
      return [];
    const state = entryMarkState(entry.text, rule);
    return state.category ? [{ index, title: entry.title, marked: state.marked }] : [];
  });
  const [selected, setSelected] = useState(() =>
    options.filter((option) => option.marked).map((option) => option.index)
  );
  if (!options.length) return null;
  return (
    <details>
      <summary>{rule.action}</summary>
      <p>
        {rule.label} · {selected.length} / {limit}
      </p>
      {options.map((option) => (
        <label key={option.index}>
          <input
            type="checkbox"
            checked={selected.includes(option.index)}
            disabled={busy || (!selected.includes(option.index) && selected.length >= limit)}
            onChange={(event) =>
              setSelected(
                event.target.checked ? [...selected, option.index] : selected.filter((index) => index !== option.index)
              )
            }
          />
          {option.title}
        </label>
      ))}
      <button type="button" disabled={busy || selected.length > limit} onClick={() => apply(selected)}>
        Apply selection
      </button>
    </details>
  );
}
