import { useId, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { dccReverseForms } from "@devils-toys/shared";
import { RulesMarkdown } from "./RulesMarkdown";

import { dccSpellEntries, spellKey } from "./dcc-spell-entries";

export type LearnedFormChoice = { values: Record<string, string>; choose: (spell: string, form: string) => void };
const formDescriptions: Record<string, string> = {
  Mending: "Repair a damaged object.",
  Tear: "Cause minor defects in an object. It gets a Fortitude save.",
  Enlarge: "Increase a creature’s or object’s size.",
  Reduce: "Shrink a creature or object.",
  "Read Magic": "Decipher magical writing.",
  "Obfuscate Magic": "Make magical writing illegible.",
  "Turn to Stone": "Turn a living being to stone.",
  "Turn to Flesh": "Restore a petrified being to flesh.",
  "Detect Evil": "Sense emanations of evil.",
  "Detect Good": "Sense emanations of good.",
  "Protection from Evil": "Ward against evil.",
  "Protection from Good": "Ward against good."
};

export function DccClericSpellList({
  markdown,
  tradition = "cleric",
  unavailable,
  single,
  level = 1,
  names,
  known = [],
  choosing,
  selected,
  limit,
  onChange,
  granted,
  forms
}: {
  tradition?: "cleric" | "wizard";
  unavailable?: (name: string) => boolean;
  single?: boolean;
  markdown: string;
  level?: number;
  names?: string[];
  known?: string[];
  choosing: boolean;
  selected: string[];
  limit: number;
  onChange: (names: string[]) => void;
  granted?: boolean;
  forms?: LearnedFormChoice;
}) {
  const entries = useMemo(() => dccSpellEntries(markdown, tradition, level), [markdown, tradition, level]);
  const sharedSpells = useMemo(
    () => (tradition === "wizard" ? dccSpellEntries(markdown, "cleric") : undefined),
    [markdown, tradition]
  );
  const [reading, setReading] = useState<Record<string, boolean>>({});
  const id = useId();
  const options = names ?? Array.from(entries.values(), (entry) => entry.name);
  let visibleNames = granted
    ? options
    : choosing
      ? options.filter((name) => !known.includes(spellKey(name)))
      : selected;
  if (forms && !choosing)
    visibleNames = [...visibleNames].sort(
      (a, b) => Number(Boolean(dccReverseForms[b])) - Number(Boolean(dccReverseForms[a]))
    );
  return (
    <div className="dcc-spell-library">
      {visibleNames.map((name, index) => {
        const entry = entries.get(spellKey(name)) ?? sharedSpells?.get(spellKey(name));
        const checked = selected.includes(name);
        const expanded = choosing ? checked : (reading[name] ?? (granted || checked));
        const mark = checked && <Check size={16} aria-label="Selected at random" role="img" />;
        const bodyId = `${id}-spell-${index}`;
        const reverse = dccReverseForms[name];
        if (forms && checked && reverse)
          return (
            <section key={name} className="dcc-reversible-spell" aria-label={name + " learned form"}>
              <p>Choose which form to learn. Casting the other form uses one die lower.</p>
              <div className="dcc-form-pair">
                {[name, reverse].map((form) => (
                  <button
                    key={form}
                    type="button"
                    className="secondary-button"
                    aria-pressed={forms.values[name] === form}
                    onClick={() => forms.choose(name, form)}
                  >
                    <strong>{form}</strong>
                    <span>{formDescriptions[form]}</span>
                  </button>
                ))}
              </div>
              <div className="dcc-spell-text markdown">
                <h3>
                  {name} / {reverse} rules
                </h3>
                {entry ? (
                  <>
                    <RulesMarkdown markdown={entry.overview} idPrefix={bodyId} />
                    {entry.effects && (
                      <details>
                        <summary>Manifestation and spell check results</summary>
                        <RulesMarkdown markdown={entry.effects} idPrefix={bodyId + "-effects"} />
                      </details>
                    )}
                  </>
                ) : (
                  <p>Spell rules unavailable.</p>
                )}
              </div>
              {choosing && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => onChange(selected.filter((s) => s !== name))}
                >
                  Remove from starting slots
                </button>
              )}
            </section>
          );
        return (
          <article key={name} className="dcc-spell-card" data-expanded={expanded} data-selected={checked}>
            {choosing ? (
              <button
                type="button"
                className="dcc-spell-choice"
                aria-pressed={checked}
                aria-controls={bodyId}
                disabled={!checked && ((!single && selected.length >= limit) || unavailable?.(name))}
                onClick={() =>
                  onChange(checked ? selected.filter((s) => s !== name) : single ? [name] : [...selected, name])
                }
              >
                <strong>{name}</strong>
              </button>
            ) : (
              <>
                <h3 className="dcc-spell-desktop-title">
                  {mark} {name}
                </h3>
                <button
                  type="button"
                  className="secondary-button dcc-spell-mobile-title"
                  aria-controls={bodyId}
                  aria-expanded={expanded}
                  onClick={() => setReading((old) => ({ ...old, [name]: !expanded }))}
                >
                  <span>
                    {mark} {name}
                  </span>
                  <span aria-hidden="true">{expanded ? "−" : "+"}</span>
                </button>
              </>
            )}
            <div className="dcc-spell-text markdown" id={bodyId}>
              {entry ? (
                <>
                  <RulesMarkdown markdown={entry.overview} idPrefix={bodyId} />
                  {entry.effects && (
                    <details>
                      <summary>Manifestation and spell check results</summary>
                      <RulesMarkdown markdown={entry.effects} idPrefix={bodyId + "-effects"} />
                    </details>
                  )}
                </>
              ) : (
                <p>
                  {tradition === "wizard" && name.startsWith("Patron Spell")
                    ? "Consult your judge for the spell granted by your patron."
                    : "Spell rules unavailable."}
                </p>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
