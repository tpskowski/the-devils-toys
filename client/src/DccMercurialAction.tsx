import { spellSettings } from "@devils-toys/shared";
import { useAdvancement } from "./PlayRules";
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
  const magic = spellSettings(useAdvancement()?.play);
  const [selectedOption, setOption] = useState(score === magic?.karma && initial?.karmaDue === -1 ? 1 : 0);
  const [creature, setCreature] = useState("");
  const [bonuses, setBonuses] = useState<Record<string, string>>({});
  const [lacksSpell, setLacksSpell] = useState(false);
  const [expression, setExpression] = useState("1d6");
  const [result, setResult] = useState<ReturnType<typeof resolveMercurial>>();
  const [error, setError] = useState("");
  const [rolled, setRolled] = useState<string[]>([]);
  const choices = mercurialActions(score, magic?.actions);
  const targeted = mercurialNeedsTarget(score, magic?.actions);
  const step = (i: number) => mercurialStep(index, i, targeted ? creature : "");
  const done = (i: number) => completedSteps.includes(step(i)) || rolled.includes(step(i));
  const remaining = choices
    .map((_, i) => i)
    .filter(
      (i) => !done(i) && (score !== magic?.loss || i === 0 || done(0)) && (score !== magic?.karma || !done(1 - i))
    );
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
  if (score === magic?.persistentCondition && state?.condition)
    return <p>Casting condition · {arcaneFumbleEffect(text, state.condition)}</p>;
  if (score === magic?.dispel && state?.dispelled)
    return <p>Effect dispelled · d{magic.dispelledDice[score]} spell check</p>;
  if (score === magic?.burst && state?.burst === magic.burstEnd)
    return (
      <p>
        {magic.burstEndLabel} · {arcaneFumbleEffect(text, magic.burstEnd)}
      </p>
    );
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
        if (score === magic?.loss && response.result?.spellLost === false) completed.push(step(1));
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
      {score === magic?.loss && option === 1 && (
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
                  (score === magic?.karma && Boolean(state?.karmaDue) && state?.karmaDue !== (i ? -1 : 1))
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
          Target’s {magic?.actions[score]?.[option]?.target} modifier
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
      {score === magic?.randomElement && (
        <label>
          Dice for the spell element
          <input value={expression} onChange={(e) => setExpression(e.target.value)} />
        </label>
      )}
      {(score !== magic?.loss || option !== 1 || lacksSpell) && (
        <button className="secondary-button" type="button" disabled={busy} onClick={() => void roll()}>
          Roll mercurial magic
        </button>
      )}
      {score === magic?.karma && state?.karmaDue && (
        <small>The previous casting requires the opposite modifier this time.</small>
      )}
      {result && <output aria-live="polite">{result.lines.join("\n")}</output>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
