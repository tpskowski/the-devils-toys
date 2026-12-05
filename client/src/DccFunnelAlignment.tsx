import { useState } from "react";
import { dccAbilities, type DccAlignment } from "@devils-toys/shared";
import { DccChoiceDialog } from "./DccChoiceDialog";

interface Props {
  sheet: Record<string, unknown>;
  abilityOrder: readonly (typeof dccAbilities)[number][];
  descriptions: Record<DccAlignment, string>;
  visible: boolean;
  onEdit: () => void;
  onDismiss: () => void;
  onChoose: (alignment: DccAlignment) => Promise<void>;
}

export function DccFunnelAlignment({ sheet, abilityOrder, descriptions, visible, onEdit, onDismiss, onChoose }: Props) {
  const [selected, setSelected] = useState<DccAlignment>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    if (!selected || saving) return;
    setSaving(true);
    setError("");
    try {
      await onChoose(selected);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (!visible) return null;
  return (
    <DccChoiceDialog<DccAlignment>
      title="Choose your alignment"
      subtitle={`${sheet.occupation} · Level 0 · ${sheet.hpMax} HP`}
      dismissLabel="View sheet"
      onDismiss={onDismiss}
      selected={selected}
      onSelect={setSelected}
      busy={saving}
      headerAction={
        <button type="button" disabled={saving} onClick={onEdit}>
          Edit sheet
        </button>
      }
      onConfirm={confirm}
      options={Object.keys(descriptions).map((value) => ({ value, label: value, description: descriptions[value] }))}
    >
      {sheet.dccBuildLevel !== undefined && (
        <div className="dcc-build-roll">
          <h3>Rolled background</h3>
          <dl>
            {abilityOrder.map((key) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{String(sheet[key])}</dd>
              </div>
            ))}
          </dl>
          <p>
            {String(sheet.luckyRoll)} · {String(sheet.trainedWeapon)} · {String(sheet.tradeGood)}
          </p>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </DccChoiceDialog>
  );
}
