import { useState } from "react";
import { dccCopper, dccPurse, type FunnelRules, type CharacterItem } from "@devils-toys/shared";
import { Modal } from "./Modal";
import { DccChoiceDialog } from "./DccChoiceDialog";

export function DccStartingLevel({
  onStart,
  onClose,
  busy,
  error,
  levelOne
}: {
  onStart: (level: 0 | 1) => void;
  onClose: () => void;
  busy: boolean;
  error: string;
  levelOne: boolean;
}) {
  const [level, setLevel] = useState<0 | 1>();
  return (
    <DccChoiceDialog<0 | 1>
      title="Choose a starting level"
      dismissLabel="Cancel"
      onDismiss={onClose}
      selected={level}
      onSelect={setLevel}
      onConfirm={onStart}
      busy={busy}
      options={[
        {
          value: 0,
          label: "Level 0",
          description: "Roll a funnel character, choose alignment, and spend starting copper."
        },
        {
          value: 1,
          label: "Level 1",
          disabled: !levelOne,
          description: levelOne
            ? "Roll a background, choose alignment, build your class, and spend starting gold."
            : "Install the DCC starting gold rules to build at level 1."
        }
      ]}
    >
      {error && <p role="alert">{error}</p>}
    </DccChoiceDialog>
  );
}

export function DccOutfitter({
  rules,
  initialName,
  sheet,
  catalogue,
  onFinish,
  onClose
}: {
  initialName: string;
  rules: FunnelRules;
  sheet: Record<string, unknown>;
  catalogue: Record<string, CharacterItem[]>;
  onFinish: (name: string, purchases: Record<string, number>) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [purchases, setPurchases] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const items = Object.values(catalogue)
    .flat()
    .filter((item) => dccCopper(item.cost, rules));
  const purse = dccCopper(String(sheet.treasure ?? ""), rules);
  const spent = items.reduce((sum, item) => sum + (purchases[item.id] ?? 0) * dccCopper(item.cost, rules)!, 0);
  const remaining = (purse ?? 0) - spent;
  async function finish() {
    setBusy(true);
    setError("");
    try {
      await onFinish(name.trim(), purchases);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Finish level ${sheet.level} character`}
      onClose={() => {
        if (!busy) onClose();
      }}
      showEyebrow={false}
    >
      <form
        className="dcc-build-form"
        onSubmit={(event) => {
          event.preventDefault();
          void finish();
        }}
      >
        <label>
          Character name
          <input value={name} required maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        <p>
          {String(sheet.occupation)} · {String(sheet.alignment)} · {String(sheet.hpMax)} HP
        </p>
        <h3>Starting equipment</h3>
        <p>{[sheet.weapons, sheet.armor, sheet.equipment].filter(Boolean).join(" · ")}</p>
        <p>
          Starting purse <strong>{String(sheet.treasure || "0 cp")}</strong>
        </p>
        <label>
          Buy equipment
          <select
            value=""
            disabled={busy}
            onChange={(event) => {
              const id = event.target.value;
              if (id) setPurchases((old) => ({ ...old, [id]: (old[id] ?? 0) + 1 }));
            }}
          >
            <option value="">Select an item</option>
            {Array.from(new Set(items.map((item) => item.category))).map((category) => (
              <optgroup key={category} label={category}>
                {items
                  .filter((item) => item.category === category)
                  .map((item) => (
                    <option key={item.id} value={item.id} disabled={dccCopper(item.cost, rules)! > remaining}>
                      {item.label} · {item.cost}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {items
          .filter((item) => purchases[item.id])
          .map((item) => (
            <div key={item.id} className="dcc-purchase">
              <span>
                {item.label} × {purchases[item.id]}
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove one ${item.name}`}
                onClick={() =>
                  setPurchases((old) => {
                    const next = { ...old };
                    if (--next[item.id] === 0) delete next[item.id];
                    return next;
                  })
                }
              >
                Remove one
              </button>
            </div>
          ))}
        {purse !== undefined && (
          <p aria-live="polite">
            Remaining <strong>{dccPurse(remaining, rules)}</strong>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy || !name.trim() || remaining < 0}>
          Finish character
        </button>
      </form>
    </Modal>
  );
}
