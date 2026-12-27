export const characterWizardLabel = "Present new players with the character wizard";

export function CharacterWizardToggle({
  enabled,
  onChange
}: {
  enabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  if (enabled === undefined) return null;
  return (
    <label className={`toggle-row character-wizard-toggle ${enabled ? "enabled" : ""}`}>
      <span className="toggle-copy">
        <strong>{characterWizardLabel}</strong>
        <small>Invite players who enter without an active character. They can choose to start later.</small>
      </span>
      <span className="toggle-control">
        <input type="checkbox" checked={enabled} onChange={(event) => onChange(event.target.checked)} />
        <span aria-hidden="true" />
      </span>
    </label>
  );
}
