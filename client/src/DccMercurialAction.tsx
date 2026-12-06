import { useState } from "react";
import {
  arcaneFumbleEffect,
  mercurialActions,
  mercurialStep,
  mercurialNeedsTarget,
  type MercurialState,
  type resolveMercurial
} from "@devils-toys/shared";
import { api } from "./api";

export function DccMercurialAction({
  score,
  index,
  name,
  endpoint,
  initial,
  text,
  busy,
  setBusy,
  apply,
  expectedEffect,
  sourceId,
  draftId,
  completedSteps = []
}: {
  score: number;
  index: number;
  name: string;
  endpoint: string;
  initial?: MercurialState;
  text: string;
  draftId?: string;
  completedSteps?: string[];
  sourceId?: number;
  expectedEffect?: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  apply: (die?: number, adjustment?: number) => void;
}) {
  const [selectedOption, setOption] = useState(score === 73 && initial?.karmaDue === -1 ? 1 : 0);
  const [creature, setCreature] = useState("");
  const [bonuses, setBonuses] = useState<Record<string, string>>({});
  const [lacksSpell, setLacksSpell] = useState(false);
  const [expression, setExpression] = useState("1d6");
  const [result, setResult] = useState<ReturnType<typeof resolveMercurial>>();
  const [error, setError] = useState("");
  const [rolled, setRolled] = useState<string[]>([]);
  const choices = mercurialActions(score);
  const targeted = mercurialNeedsTarget(score);
  const step = (i: number) => mercurialStep(index, i, targeted ? creature : "");
  const done = (i: number) => completedSteps.includes(step(i)) || rolled.includes(step(i));
  const remaining = choices
    .map((_, i) => i)
    .filter((i) => !done(i) && (score !== 19 || i === 0 || done(0)) && (score !== 73 || !done(1 - i)));
  const option = remaining.includes(selectedOption) ? selectedOption : remaining[0];
  const targetBonus = bonuses[step(option)] ?? "0";
  const targetField = targeted && (
    <label>
      Affected creature
      <input
        value={creature}
        maxLength={100}
        disabled={busy}
        placeholder="Name or unique label"
        onChange={(e) => {
          setCreature(e.target.value);
          setResult(undefined);
        }}
      />
    </label>
  );
  if (targeted && (!creature.trim() || !remaining.length))
    return (
      <div className="dcc-mercurial-action">
        {targetField}
        {creature.trim() && <small>Saves complete. Enter another creature to roll its saves.</small>}
      </div>
    );
  const state = result?.next ?? initial;
  if (score === 32 && state?.condition) return <p>Casting condition · {arcaneFumbleEffect(text, state.condition)}</p>;
  if (score === 30 && state?.dispelled) return <p>Hallucinations dispelled · d24 spell check</p>;
  if (score === 84 && state?.burst === 4) return <p>Cloud of ash · {arcaneFumbleEffect(text, 4)}</p>;
  if (!remaining.length) return null;
  async function roll() {
    setBusy(true);
    setError("");
    try {
      const response = await api<{ result?: ReturnType<typeof resolveMercurial>; completed?: boolean }>(
        endpoint.replace(/\/[^/]+$/, "/mercurial-effect"),
        {
          method: "POST",
          body: JSON.stringify({
            spell: name,
            index,
            option,
            expectedEffect,
            sourceId,
            draftId,
            creature: targeted ? creature.trim() : undefined,
            lacksSpell,
            targetBonus: Number(targetBonus),
            expression
          })
        }
      );
      if (response.completed || response.result) {
        const completed = [step(option)];
        if (score === 19 && response.result?.spellLost === false) completed.push(step(1));
        setRolled((previous) => [...previous, ...completed]);
        if (sourceId) return;
      }
      if (!response.result) throw new Error("No roll result was returned.");
      setResult(response.result);
      apply(response.result.actionDie, response.result.adjustment);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dcc-mercurial-action">
      {targetField}
      {score === 19 && option === 1 && (
        <label>
          <input
            type="checkbox"
            checked={lacksSpell}
            disabled={busy}
            onChange={(e) => setLacksSpell(e.target.checked)}
          />
          Affected caster has no eligible spell
        </label>
      )}
      {choices.length > 1 ? (
        <label>
          Effect roll
          <select value={option} disabled={busy} onChange={(e) => setOption(Number(e.target.value))}>
            {choices.map((choice, i) => (
              <option
                key={choice}
                value={i}
                disabled={
                  !remaining.includes(i) ||
                  (score === 73 && Boolean(state?.karmaDue) && state?.karmaDue !== (i ? -1 : 1))
                }
              >
                {choice}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <small>{choices[0]}</small>
      )}
      {[29, 77, 88].includes(score) && (
        <label>
          Target’s {score === 29 ? "morale" : score === 88 && !option ? "Reflex" : score === 88 ? "Fortitude" : "Will"}{" "}
          modifier
          <input
            type="number"
            min="-100"
            max="100"
            value={targetBonus}
            disabled={busy}
            onChange={(e) => setBonuses({ ...bonuses, [step(option)]: e.target.value })}
          />
        </label>
      )}
      {score === 93 && (
        <label>
          Dice for the spell element
          <input value={expression} onChange={(e) => setExpression(e.target.value)} />
        </label>
      )}
      {(score !== 19 || option !== 1 || lacksSpell) && (
        <button className="secondary-button" type="button" disabled={busy} onClick={() => void roll()}>
          Roll mercurial magic
        </button>
      )}
      {score === 73 && state?.karmaDue && <small>The previous casting requires the opposite modifier this time.</small>}
      {result && <output aria-live="polite">{result.lines.join("\n")}</output>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
