import { spellSettings } from "@devils-toys/shared";
import { useAdvancement } from "./PlayRules";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DccMercurialAction } from "./DccMercurialAction";
import {
  mercurialEffect,
  spellCastingRules,
  spellCastingStats,
  clericDice,
  spellKey,
  type ChatMessage
} from "@devils-toys/shared";
import { api } from "./api";
import { DccRuleBook, SheetRuleContext } from "./DccRuleBook";
import { DieIcon } from "./DiceCountRow";

export function DccSpellCast({
  name,
  sheet,
  modifiers,
  endpoint,
  onRolled,
  note,
  lost,
  markdown,
  requestRules,
  catalogue
}: {
  markdown: string;
  requestRules: () => void;
  catalogue: string[][];
  note: string;
  lost: boolean;
  name: string;
  sheet: Record<string, unknown>;
  modifiers: readonly number[];
  endpoint: string;
  onRolled: (message: ChatMessage) => void;
}) {
  const [open, setOpen] = useState(false);
  const advancement = useAdvancement();
  const stats = useMemo(
    () => spellCastingStats(sheet, modifiers, name, note, advancement),
    [sheet, modifiers, name, note, advancement]
  );
  return (
    <span className="dcc-cast-control">
      <button
        type="button"
        className="dcc-cast-trigger"
        aria-label={`Roll ${name} (d${stats.die})`}
        title={`Roll ${name} (d${stats.die})`}
        onClick={() => {
          if (stats.arcane) requestRules();
          setOpen(true);
        }}
      >
        <DieIcon sides={stats.die} />
      </button>
      {open && (
        <CastDialog
          {...{ name, stats, sheet, note, lost, markdown, catalogue, endpoint }}
          close={() => setOpen(false)}
          cast={async (settings) => {
            const { message } = await api<{ message: ChatMessage }>(endpoint, {
              method: "POST",
              body: JSON.stringify({ spell: name, ...settings })
            });
            onRolled(message);
          }}
        />
      )}
    </span>
  );
}

function CastDialog({
  name,
  stats,
  sheet,
  note,
  lost,
  markdown,
  catalogue,
  endpoint,
  close,
  cast
}: {
  markdown: string;
  catalogue: string[][];
  note: string;
  lost: boolean;
  sheet: Record<string, unknown>;
  name: string;
  stats: ReturnType<typeof spellCastingStats>;
  close: () => void;
  endpoint: string;
  cast: (settings: {
    draftId?: string;
    sides: number;
    adjustment: number;
    karmic?: Record<number, number>;
    target?: string;
    reverse: boolean;
    burn?: Record<string, number>;
  }) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [draftId] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
  const [sides, setSides] = useState(stats.die);
  const [modifier, setModifier] = useState("0");
  const [target, setTarget] = useState("");
  const [reverse, setReverse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const advancement = useAdvancement();
  const magic = spellSettings(advancement?.play);
  const targets = magic?.targets[spellKey(name)];
  const dice = advancement?.combat?.dice ?? clericDice;
  const { forms, rank, minimum, borrowedPenalty } = useMemo(
    () => spellCastingRules(markdown, name, note, stats.arcane, catalogue, advancement?.play),
    [markdown, name, note, stats.arcane, catalogue, advancement]
  );
  const effects = useMemo(
    () => stats.effects.map((score) => mercurialEffect(markdown, score)),
    [markdown, stats.effects]
  );
  const known =
    Array.isArray(sheet.spells) && sheet.spells.find((s) => spellKey(String(s?.title ?? s)) === spellKey(name));
  const [mercurialBusy, setMercurialBusy] = useState(false);
  const [karmic, setKarmic] = useState<Record<number, number>>({});
  const other = forms?.find((value) => value && spellKey(value) !== spellKey(name));
  const actual = reverse
    ? dice[
        Math.max(
          0,
          Math.min(dice.length - 1, dice.indexOf(sides) + (spellSettings(advancement?.play).reverseSteps ?? -1))
        )
      ]
    : sides;
  const checkDice =
    magic && stats.effects.includes(magic.splitDie) && actual % 2 === 0 ? "2d" + actual / 2 : "d" + actual;
  const adjustment = Number(modifier) + Object.values(karmic).reduce((sum, value) => sum + value, 0);
  const dieIndex = dice.indexOf(sides);
  const [burn, setBurn] = useState({ strength: 0, agility: 0, stamina: 0 });
  const points = burn.strength + burn.agility + burn.stamina;
  const cost = stats.arcane && lost ? rank : 0;
  const burnBonus = Math.max(0, points - cost);
  const totalModifier = stats.bonus + stats.luckySpell + borrowedPenalty + adjustment + burnBonus;
  const karmaReady = stats.effects.every(
    (score, i) => score !== magic?.karma || !known?.mercurialState?.[i + "-" + score]?.karmaDue || karmic[i]
  );
  const valid = karmaReady && Number.isInteger(adjustment) && Math.abs(adjustment) <= 100;
  const signedModifier = totalModifier > 0 ? "+" + totalModifier : String(totalModifier);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function roll() {
    setBusy(true);
    try {
      await cast({
        draftId: stats.arcane ? draftId : undefined,
        sides,
        adjustment: Number(modifier),
        karmic: Object.keys(karmic).length ? karmic : undefined,
        target: target || targets?.[0],
        reverse,
        burn: stats.arcane ? burn : undefined
      });
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cast spell.");
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className="dcc-cast-dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy && !mercurialBusy) close();
      }}
    >
      <h2 id={title}>{name}</h2>
      <p>
        Casting bonus {stats.bonus >= 0 ? "+" : ""}
        {stats.bonus}
        {stats.arcane && !!sheet.dccArmorPenalty && " (includes armor " + String(sheet.dccArmorPenalty) + ")"}
        {stats.arcane
          ? stats.luckySpell
            ? " · Lucky spell " + (stats.luckySpell > 0 ? "+" : "") + stats.luckySpell
            : ""
          : " · Disapproval " + (stats.range === 1 ? "1" : "1–" + stats.range)}
      </p>
      <div className="dcc-cast-field" role="group" aria-label="Action die">
        <span>Action die</span>
        <div className="dcc-cast-stepper">
          <output aria-live="polite">
            <DieIcon sides={sides} /> d{sides}
          </output>
          <button
            type="button"
            className="secondary-button"
            aria-label="Decrease action die"
            disabled={busy || dieIndex === 0}
            onClick={() => setSides(dice[dieIndex - 1])}
          >
            −
          </button>
          <button
            type="button"
            className="secondary-button"
            aria-label="Increase action die"
            disabled={busy || dieIndex === dice.length - 1}
            onClick={() => setSides(dice[dieIndex + 1])}
          >
            +
          </button>
        </div>
      </div>
      <div className="dcc-cast-field">
        <label htmlFor={title + "-modifier"}>Situational modifier</label>
        <div className="dcc-cast-stepper">
          <input
            id={title + "-modifier"}
            type="number"
            step="1"
            min="-100"
            max="100"
            value={modifier}
            disabled={busy}
            onChange={(e) => setModifier(e.target.value)}
          />
          <button
            type="button"
            className="secondary-button"
            aria-label="Decrease situational modifier"
            disabled={busy || adjustment <= -100}
            onClick={() => setModifier(String(Math.max(-100, Math.min(100, Math.trunc(Number(modifier)) - 1))))}
          >
            −
          </button>
          <button
            type="button"
            className="secondary-button"
            aria-label="Increase situational modifier"
            disabled={busy || adjustment >= 100}
            onClick={() => setModifier(String(Math.max(-100, Math.min(100, Math.trunc(Number(modifier)) + 1))))}
          >
            +
          </button>
        </div>
      </div>
      {borrowedPenalty !== 0 && (
        <p>
          Shared {magic?.books.divine} spell table {borrowedPenalty}
        </p>
      )}
      {effects.some(Boolean) && (
        <details>
          <summary>Mercurial magic</summary>
          {effects.map(
            (text, index) =>
              text && (
                <div key={index}>
                  <p>{text}</p>
                  <DccMercurialAction
                    draftId={draftId}
                    score={stats.effects[index]}
                    index={index}
                    name={name}
                    endpoint={endpoint}
                    text={text}
                    initial={known?.mercurialState?.[index + "-" + stats.effects[index]]}
                    busy={busy || mercurialBusy}
                    setBusy={setMercurialBusy}
                    apply={(die, bonus) => {
                      if (die) setSides(die);
                      if (bonus !== undefined) setKarmic((prev) => ({ ...prev, [index]: bonus }));
                    }}
                  />
                </div>
              )
          )}
        </details>
      )}
      {stats.arcane && (
        <details className="dcc-spellburn" open={cost || minimum ? true : undefined}>
          <summary>
            <span className="dcc-spellburn-heading">
              Spellburn{points ? " · " + points : ""}{" "}
              <SheetRuleContext.Provider value={undefined}>
                <DccRuleBook label="Spellburn">
                  {magic?.burnHelp.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </DccRuleBook>
              </SheetRuleContext.Provider>
            </span>
          </summary>
          {minimum > 0 && <p>This spell requires at least {minimum} spellburn.</p>}
          {cost > 0 && (
            <p>
              This spell is lost. Spend {cost} point{cost === 1 ? "" : "s"} to cast it once.
            </p>
          )}
          <p>
            Each additional point spent adds +1. Spending {magic?.burnCritical ?? 20} points treats the die as a natural{" "}
            {magic?.criticalFace ?? 20}.
          </p>
          {(["strength", "agility", "stamina"] as const).map((key) => {
            const maximum = Math.max(0, Number(sheet[key]) || 0);
            return (
              <label key={key}>
                {key[0].toUpperCase() + key.slice(1)} ({maximum} available)
                <input
                  type="number"
                  min={0}
                  max={maximum}
                  step={1}
                  value={burn[key]}
                  disabled={busy}
                  onChange={(e) =>
                    setBurn((previous) => ({
                      ...previous,
                      [key]: Math.max(0, Math.min(maximum, Math.trunc(Number(e.target.value))))
                    }))
                  }
                />
              </label>
            );
          })}
        </details>
      )}
      {Array.isArray(targets) && (
        <label>
          Target
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {targets.map((t) => (
              <option key={t} value={t}>
                {t[0].toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>
        </label>
      )}
      {other && (
        <label>
          Spell form
          <select value={reverse ? "reverse" : "known"} onChange={(e) => setReverse(e.target.value === "reverse")}>
            <option value="known">{name}</option>
            <option value="reverse">{other} (one die lower)</option>
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" className="secondary-button" disabled={busy || mercurialBusy} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || mercurialBusy || !valid || points < cost + minimum}
          onClick={() => void roll()}
        >
          {busy ? "Rolling…" : `Roll ${checkDice}${valid && totalModifier !== 0 ? " " + signedModifier : ""}`}
        </button>
      </footer>
    </dialog>
  );
}
