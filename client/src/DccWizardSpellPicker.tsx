import { spellSettings } from "@devils-toys/shared";
import { useAdvancement } from "./PlayRules";
import { useState, type ReactNode } from "react";
import { type DccWizardSelection } from "@devils-toys/shared";
import { DccClericSpellList, type LearnedFormChoice } from "./DccClericSpellList";

export function DccWizardSpellPicker({
  data,
  starting,
  markdown,
  picks,
  setPicks,
  attempt,
  busy,
  pair,
  dependent,
  freePair,
  children,
  forms
}: {
  data: DccWizardSelection;
  starting: boolean;
  markdown: string;
  picks?: string[];
  setPicks: (value: string[] | undefined) => void;
  attempt: (name: string, rank: number) => Promise<void>;
  busy: boolean;
  pair: [string, string];
  dependent: string;
  freePair?: boolean;
  children?: ReactNode;
  forms?: LearnedFormChoice;
}) {
  const [mode, setMode] = useState(starting && picks ? "edit" : "random");
  const [rank, setRank] = useState(1);
  const [subject, setSubject] = useState("");
  const rolled = data.starting;
  const selected = picks ?? rolled;
  const names = starting
    ? (data.options[0] ?? [])
    : ((mode === "random" ? data.candidates : data.options)[rank - 1] ?? []);
  const spells = spellSettings(useAdvancement()?.play);
  const dccReverseForms = spells?.reverseForms ?? {};
  const maxSwaps = Math.floor(rolled.length / (spells?.swapDivisor ?? 2));
  const base = spells?.studyBase ?? 10;
  const weeks = rank * (spells?.studyWeeks ?? 1);
  const dc = base + rank;
  return (
    <fieldset className="dcc-level-choices dcc-class-picker dcc-spell-step dcc-arcane-spells" disabled={busy}>
      <div className="dcc-spell-toolbar">
        <label className="dcc-grant-mode">
          Spells picked by
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setSubject("");
              if (starting) setPicks(e.target.value === "random" ? undefined : selected);
            }}
          >
            <option value="random">Roll randomly</option>
            {starting ? (
              <option value="edit">Edit random rolls</option>
            ) : (
              <option value="source">Discovered spell source</option>
            )}
          </select>
        </label>
        {!starting && data.remaining > 0 && data.options.length > 0 && (
          <label className="dcc-grant-mode">
            Spell level
            <select
              value={rank}
              onChange={(e) => {
                setRank(Number(e.target.value));
                setSubject("");
              }}
            >
              {data.options.map((_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {children}
      {starting ? (
        <>
          <p>
            {rolled.length} starting spell slots.{" "}
            {mode === "edit" && `Keep at least ${rolled.length - maxSwaps} original rolls. `}
            {!freePair && `${pair.join(" and ")} share one slot. `}
            {dependent} requires {pair[0]}.
          </p>
          <DccClericSpellList
            tradition="arcane"
            markdown={markdown}
            names={names}
            selected={selected}
            forms={forms}
            choosing={mode === "edit"}
            limit={rolled.length}
            onChange={setPicks}
            unavailable={(name) =>
              !rolled.includes(name) && selected.filter((n) => !rolled.includes(n)).length >= maxSwaps
            }
          />
          {freePair && (
            <section className="dcc-patron-spell-rules" aria-label="Patron spell rules">
              <h3>Patron spell rules</h3>
              <p>
                At level 1, elves automatically learn {pair.join(" and ")} in addition to their other spells. {pair[0]}{" "}
                establishes a bond with a supernatural patron. {pair[1]} calls on that patron for aid.
              </p>
              <DccClericSpellList
                tradition="arcane"
                markdown={markdown}
                names={pair}
                granted
                selected={[]}
                choosing={false}
                limit={0}
                onChange={setPicks}
              />
            </section>
          )}
        </>
      ) : (
        <>
          <p>
            {data.remaining} open spell {data.remaining === 1 ? "slot" : "slots"}. You can leave a slot open and
            advance.
          </p>
          {data.checks.map((c) => {
            const learned = c.die + c.modifier >= base + c.rank;
            const chooseForm = learned && Boolean(dccReverseForms[c.name]);
            return (
              <section key={c.rank + c.name}>
                <p>
                  <strong>{c.name}</strong> · {c.die} {c.modifier < 0 ? "−" : "+"} {Math.abs(c.modifier)} ={" "}
                  {c.die + c.modifier} vs DC {base + c.rank}
                  {" · "}
                  {learned ? "Learned" : "Failed · retry after gaining another level"}
                </p>
                <DccClericSpellList
                  tradition="arcane"
                  markdown={markdown}
                  level={c.rank}
                  names={[c.name]}
                  granted
                  selected={chooseForm ? [c.name] : []}
                  forms={chooseForm ? forms : undefined}
                  choosing={false}
                  limit={1}
                  onChange={() => {}}
                />
              </section>
            );
          })}
          {data.remaining > 0 && (
            <>
              <p>
                {mode === "source"
                  ? "Choose a spell your character has discovered."
                  : "Choose one of the spells available to study."}{" "}
                After studying for at least {weeks} {weeks === 1 ? "week" : "weeks"}, roll d{spells?.studySides ?? 20}{" "}
                {data.modifier < 0 ? "−" : "+"} {Math.abs(data.modifier)} against DC {dc}.
              </p>
              <button
                type="button"
                className="secondary-button"
                disabled={!names.includes(subject)}
                onClick={() => void attempt(subject, rank)}
              >
                Roll learning check{names.includes(subject) && ` · ${subject}`}
              </button>
              {!names.length && (
                <p>
                  No more candidates at this spell level. Choose another level, use a discovered source, or continue to
                  preview.
                </p>
              )}
              <DccClericSpellList
                tradition="arcane"
                level={rank}
                markdown={markdown}
                names={names}
                choosing
                selected={names.includes(subject) ? [subject] : []}
                limit={1}
                single
                onChange={(next) => setSubject(next[0] ?? "")}
              />
            </>
          )}
        </>
      )}
    </fieldset>
  );
}
