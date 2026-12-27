import { useLayoutEffect, useState } from "react";
import { dccAbilities, type DccAlignment } from "@devils-toys/shared";
import { DccOccupationHelp } from "./DccOccupationHelp";
import { DccChoiceDialog } from "./DccChoiceDialog";
import { useWizardField } from "./WizardExit";

interface Props {
  draftKey?: string;
  onCancel?: () => void;
  name: string;
  savedName?: string;
  onNameChange: (name: string) => void;
  sheet: Record<string, unknown>;
  abilityOrder: readonly (typeof dccAbilities)[number][];
  occupationDescriptions?: Record<string, string>;
  descriptions: Record<DccAlignment, string>;
  visible: boolean;
  onDismiss: () => void;
  onChoose: (alignment: DccAlignment) => Promise<void>;
}

export function DccFunnelAlignment({
  draftKey,
  onCancel,
  name,
  savedName = name,
  onNameChange,
  sheet,
  abilityOrder,
  descriptions,
  occupationDescriptions,
  visible,
  onDismiss,
  onChoose
}: Props) {
  const [selected, setSelected] = useWizardField<DccAlignment | undefined>(draftKey, "alignment", undefined);
  const [pendingName, setPendingName] = useWizardField<{ from: string; value: string } | undefined>(
    draftKey,
    "funnelName",
    undefined
  );
  // Cover the sheet's autosave delay, without overwriting a later rename.
  useLayoutEffect(() => {
    if (pendingName && pendingName.from === name) onNameChange(pendingName.value);
  }, []);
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
      title={`the ${sheet.occupation || "Funnel survivor"}`}
      titlePrefix={
        <input
          className="dcc-funnel-name"
          aria-label="Character name"
          placeholder="Character name"
          autoFocus
          maxLength={80}
          value={name}
          disabled={saving}
          onChange={(event) => {
            const value = event.target.value;
            setPendingName({ from: savedName, value });
            onNameChange(value);
          }}
        />
      }
      titleHelp={<DccOccupationHelp occupation={sheet.occupation} descriptions={occupationDescriptions} />}
      subtitle="Choose your alignment"
      dismissLabel="Let me see the character sheet first"
      dismissInFooter
      onDismiss={onDismiss}
      onCancel={onCancel}
      selected={selected}
      onSelect={setSelected}
      busy={saving}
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
