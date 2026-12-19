import { spellSettings } from "@devils-toys/shared";
import { inferSpellBooks } from "@devils-toys/shared";
import { useAdvancement } from "./PlayRules";
import { ChevronDown } from "lucide-react";
import { createContext, useContext, type ReactNode, useId, useMemo, useState } from "react";
import { RulesMarkdown } from "./RulesMarkdown";
import { classProfile, usesDccArcanePicker } from "@devils-toys/shared";
import { dccSpellEntries, spellKey } from "./dcc-spell-entries";
import "./DccSheetSpell.css";

const SpellbookContext = createContext<
  | {
      open: Set<number>;
      toggle: (index: number) => void;
      toggleAll: () => void;
      allOpen: boolean;
      count: number;
    }
  | undefined
>(undefined);

export function DccSpellbook({
  count,
  requestRules,
  children
}: {
  count: number;
  requestRules: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(new Set<number>());
  const indexes = Array.from({ length: count }, (_, index) => index);
  const allOpen = count > 0 && indexes.every((index) => open.has(index));
  function toggle(index: number) {
    if (!open.has(index)) requestRules();
    setOpen((previous) => {
      const next = new Set(previous);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }
  function toggleAll() {
    if (!allOpen) requestRules();
    setOpen(new Set(allOpen ? [] : indexes));
  }
  return (
    <SpellbookContext.Provider value={{ open, toggle, toggleAll, allOpen, count }}>
      {children}
    </SpellbookContext.Provider>
  );
}

export function SpellbookToggle() {
  const book = useContext(SpellbookContext);
  if (!book?.count) return null;
  return (
    <button type="button" className="secondary-button dcc-spellbook-toggle" onClick={book.toggleAll}>
      {book.allOpen ? "Collapse All" : "Expand All"}
    </button>
  );
}

export function SpellbookRules({ overview, effects, id }: { overview: string; effects: string; id: string }) {
  const body = [overview, effects].filter(Boolean).join("\n\n");
  const heading = /^\*\*Manifestation\*\*[ \t]*/im.exec(body);
  // Sword Magic prints the manifestation as the header of its effects table.
  const table = heading ? null : /^\|[ \t]*Manifestation[ \t]*\|([^\n|]+)\|[ \t]*\r?$/im.exec(body);
  const start = heading ?? table;
  if (!start) return <RulesMarkdown markdown={body} idPrefix={id} />;
  const rest = body.slice(start.index + start[0].length);
  const details = table ? table[1].trim() + "\n\n| Rule | Effect |" + rest : rest;
  return (
    <>
      <RulesMarkdown markdown={body.slice(0, start.index)} idPrefix={id} />
      <details className="dcc-spell-manifestation">
        <summary>Manifestation</summary>
        <RulesMarkdown
          markdown={details
            .trimStart()
            .replace(/^See below\.?[ \t]*(?:\r?\n|$)/i, "")
            .trim()}
          idPrefix={id + "-manifestation"}
        />
      </details>
    </>
  );
}

export function DccSheetSpell({
  index,
  name,
  note,
  characterClass,
  markdown,
  loading,
  requestRules,
  castControl,
  lostForDay = false,
  onLostChange
}: {
  castControl?: ReactNode;
  lostForDay?: boolean;
  onLostChange?: (lost: boolean) => void;
  index: number;
  name: string;
  note: string;
  characterClass: unknown;
  markdown: string;
  loading: boolean;
  requestRules: () => void;
}) {
  const book = useContext(SpellbookContext);
  const [localOpen, setLocalOpen] = useState(false);
  const open = book ? book.open.has(index) : localOpen;
  const id = useId();
  const rules = useAdvancement();
  const dccReverseForms = spellSettings(rules?.play).reverseForms ?? {};
  const books = useMemo(
    () => rules?.play?.spells.books ?? inferSpellBooks(markdown ?? "", rules?.arcaneSpells),
    [rules, markdown]
  );
  const tradition =
    /\bdivine spell\b/i.test(note) || classProfile(rules, characterClass)?.rows.some((r) => r.divineSpells)
      ? books?.divine
      : books?.arcane;
  const entry = useMemo(() => {
    if (!open || !markdown || !books || !tradition) return undefined;
    const base = Object.entries(dccReverseForms).find(([, reverse]) => reverse && spellKey(reverse) === spellKey(name));
    const key = spellKey(base?.[0] ?? name);
    return (
      dccSpellEntries(markdown, tradition).get(key) ??
      dccSpellEntries(markdown, tradition === books.divine ? books.arcane : books.divine).get(key)
    );
  }, [open, markdown, tradition, name, dccReverseForms, books]);
  return (
    <div className="dcc-sheet-spell">
      <div className="dcc-sheet-spell-heading">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            if (book) return book.toggle(index);
            if (!open) requestRules();
            setLocalOpen(!open);
          }}
        >
          <strong>{name}</strong>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {castControl}
        {usesDccArcanePicker(characterClass, rules) && (
          <label className="dcc-spell-loss">
            <input
              type="checkbox"
              checked={lostForDay}
              disabled={!onLostChange}
              aria-label={`Lost for the day: ${name}`}
              onChange={(event) => onLostChange?.(event.target.checked)}
            />{" "}
            Lost for the day
          </label>
        )}
      </div>
      {note.trim() && <p className="dcc-sheet-spell-note">{note}</p>}
      <div id={id} className="markdown" hidden={!open}>
        {open &&
          (entry ? (
            <SpellbookRules overview={entry.overview} effects={entry.effects} id={id} />
          ) : (
            <p>{loading ? "Loading spell rules…" : "No matching spell in the room rules."}</p>
          ))}
      </div>
    </div>
  );
}
