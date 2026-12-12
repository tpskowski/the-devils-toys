import { useState } from "react";
import { dccCoin, dccPurse, dccTreasureParts, splitDccTreasure, type FunnelRules } from "@devils-toys/shared";

export function displayDccTreasure(value: unknown, units: string[] = []) {
  const text = String(value ?? "");
  if (!units.length) return text;
  const parts = dccTreasureParts(text);
  let previousCoin = false;
  for (let i = 0; i < parts.length; i += 2) {
    const coin = dccCoin(parts[i]);
    if (coin && units.includes(coin.unit)) {
      parts[i] = parts[i].replace(/\S.*\S/s, coin.digits + coin.unit);
      if (previousCoin) {
        parts[i - 2] = parts[i - 2].trimEnd();
        parts[i - 1] = ", ";
        parts[i] = parts[i].trimStart();
      }
      previousCoin = true;
    } else previousCoin = false;
  }
  return parts.join("");
}

/** Keep denomination counts intact; the shop reads the same treasure string. */
export function DccTreasureFields({
  id,
  value,
  rules,
  onChange
}: {
  id: string;
  value: string;
  rules: FunnelRules;
  onChange: (value: string) => void;
}) {
  const units = Object.keys(rules.coinValues);
  const parsed = splitDccTreasure(value, units);
  const [draft, setDraft] = useState<{ value: string; notes: string; counts: Map<string, number> }>();
  const editing = draft?.value === value ? draft : undefined;
  const counts = new Map(editing?.counts ?? parsed.counts);
  const other = editing?.notes ?? parsed.other;
  function change(notes: string) {
    const coins = units.filter((key) => counts.get(key)).map((key) => counts.get(key) + " " + key);
    const next = [...coins, notes].filter(Boolean).join(" + ") || dccPurse(0, rules);
    setDraft({ value: next, notes, counts });
    onChange(next);
  }
  function write(unit: string, amount: string) {
    if (!/^\d*$/.test(amount) || !Number.isSafeInteger(Number(amount))) return;
    counts.set(unit, Number(amount));
    change(other);
  }
  return (
    <>
      <div role="group" aria-label="Treasure coins" className="dcc-treasure-coins">
        {units.map((unit, i) => (
          <label key={unit}>
            {unit.toUpperCase()}
            <input
              id={i === 0 ? id : undefined}
              aria-label={unit.toUpperCase()}
              type="number"
              min="0"
              step="1"
              value={counts.get(unit) || ""}
              placeholder="0"
              onChange={(event) => write(unit, event.target.value)}
            />
          </label>
        ))}
      </div>
      <label>
        Other treasure
        <textarea value={other} onChange={(event) => change(event.target.value)} />
      </label>
    </>
  );
}
