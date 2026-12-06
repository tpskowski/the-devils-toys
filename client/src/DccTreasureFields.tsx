import { useState } from "react";
import { splitDccTreasure } from "@devils-toys/shared";

export function displayDccTreasure(value: unknown) {
  return String(value ?? "")
    .replace(/\b(\d+)\s*(cp|sp|gp|ep|pp)\b/gi, (_, count, unit: string) => count + unit.toLowerCase())
    .replace(/(\d(?:cp|sp|gp|ep|pp))\s*[+,]\s*(?=\d+(?:cp|sp|gp|ep|pp)\b)/gi, "$1, ");
}

/** Keep denomination counts intact; the shop reads the same treasure string. */
export function DccTreasureFields({
  id,
  value,
  units,
  onChange
}: {
  id: string;
  value: string;
  units: string[];
  onChange: (value: string) => void;
}) {
  const parsed = splitDccTreasure(value, units);
  const [draft, setDraft] = useState<{ value: string; notes: string; counts: Map<string, number> }>();
  const editing = draft?.value === value ? draft : undefined;
  const counts = new Map(editing?.counts ?? parsed.counts);
  const other = editing?.notes ?? parsed.other;
  function change(notes: string) {
    const coins = units.filter((key) => counts.get(key)).map((key) => counts.get(key) + " " + key);
    const next = [...coins, notes].filter(Boolean).join(" + ") || "0 cp";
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
