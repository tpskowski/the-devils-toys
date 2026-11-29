import { useState } from "react";
import {
  CORE_MILESTONE_LABELS,
  coreAdvancementFeats,
  coreFeatReference,
  type CoreAdvancementChoice,
  type CoreAdvancementGrant,
  type CoreHeroCreation
} from "@devils-toys/shared";
import { Modal } from "./Modal";

export function CoreAdvancementForm({
  definition,
  grant,
  sheet,
  onApply,
  onClose
}: {
  definition: CoreHeroCreation;
  grant: CoreAdvancementGrant;
  sheet: Record<string, unknown>;
  onApply: (choice: CoreAdvancementChoice) => Promise<void>;
  onClose: () => void;
}) {
  const [skills, setSkills] = useState(["", ""]);
  const [remove, setRemove] = useState(["", ""]);
  const [movePoints, setMovePoints] = useState(false);
  const [feat, setFeat] = useState("");
  const [replace, setReplace] = useState("");
  const [identityField, setIdentityField] = useState<"role" | "trope" | "">("");
  const [identityValue, setIdentityValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const campaign = grant.milestone === "between-campaigns";
  const limited = Number(sheet.advancements ?? 0) >= 3;
  const advances = !campaign && !limited;
  const existing = coreAdvancementFeats(sheet.feats);
  const availableFeats = definition.feats.filter(
    ({ catalogueId, title }) =>
      catalogueId !== definition.youngFeat &&
      !existing.some((entry) => entry.catalogueId === catalogueId || entry.title.toLowerCase() === title.toLowerCase())
  );
  const identities = identityField === "role" ? definition.roles : definition.tropes;

  const pickSkills = (entries: string[], choose: (entries: string[]) => void, dropping = false) =>
    entries.map((value, index) => (
      <label key={index}>
        {dropping ? `Skill to reduce ${index + 1}` : `Skill point ${index + 1}`}
        <select
          required
          value={value}
          onChange={(event) => choose(entries.map((entry, i) => (i === index ? event.target.value : entry)))}
        >
          <option value="">Choose a Skill</option>
          {definition.skills.map(({ key, label }) => {
            const score = Number(sheet[key] ?? 1) + (entries[1 - index] === key ? (dropping ? -1 : 1) : 0);
            return (
              <option
                key={key}
                value={key}
                disabled={dropping ? score <= 1 : score >= 3 || (!advances && remove.includes(key))}
              >
                {label} ({score})
              </option>
            );
          })}
        </select>
      </label>
    ));

  async function submit() {
    const index = Number(replace);
    const swap =
      replace !== "" && existing[index] ? { index, expected: coreFeatReference(existing[index]), feat } : undefined;
    const choice: CoreAdvancementChoice = campaign
      ? {
          type: "campaign-change",
          identity: identityField ? { field: identityField, value: identityValue } : undefined,
          swap
        }
      : advances
        ? { type: "advance", skills, feat }
        : { type: "refine", remove: movePoints ? remove : [], add: movePoints ? skills : [], swap };
    setBusy(true);
    setError("");
    try {
      await onApply(choice);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Core Hero advancement" onClose={onClose}>
      <form
        className="core-hero-builder"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p>
          {CORE_MILESTONE_LABELS[grant.milestone]} · {grant.label}
        </p>
        {advances && <p>Assign two Skill points, choose a Feat, and gain one Adrenaline up to six.</p>}
        {campaign && (
          <>
            <label>
              Change a Role or Trope
              <select
                value={identityField}
                onChange={(event) => {
                  setIdentityField(event.target.value as typeof identityField);
                  setIdentityValue("");
                }}
              >
                <option value="">Keep both</option>
                <option value="role">Change Role</option>
                <option value="trope">Change Trope</option>
              </select>
            </label>
            {identityField && (
              <label>
                New {identityField === "role" ? "Role" : "Trope"}
                <select required value={identityValue} onChange={(event) => setIdentityValue(event.target.value)}>
                  <option value="">Choose</option>
                  {identities
                    .filter(({ id, label }) => ![id, label].includes(String(sheet[identityField] ?? "")))
                    .map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </>
        )}
        {!campaign && limited && (
          <>
            <p>Move two Skill points, replace one Feat, or do both. Keeping both earns one Adrenaline up to six.</p>
            <label className="check-row">
              <input type="checkbox" checked={movePoints} onChange={(event) => setMovePoints(event.target.checked)} />{" "}
              Move two Skill points
            </label>
            {movePoints && pickSkills(remove, setRemove, true)}
          </>
        )}
        {(advances || movePoints) && pickSkills(skills, setSkills)}
        {!advances && existing.length > 0 && (
          <label>
            Feat to replace
            <select
              value={replace}
              onChange={(event) => {
                setReplace(event.target.value);
                setFeat("");
              }}
            >
              <option value="">Keep all Feats</option>
              {existing.map((entry, index) => (
                <option key={index} value={index} disabled={!coreFeatReference(entry)}>
                  {entry.title || entry.text.slice(0, 72) || "Unnamed Feat"}
                </option>
              ))}
            </select>
          </label>
        )}
        {(advances || replace !== "") && (
          <label>
            {advances ? "New Feat" : "Replacement Feat"}
            <select required value={feat} onChange={(event) => setFeat(event.target.value)}>
              <option value="">Choose a Feat</option>
              {availableFeats.map(({ catalogueId, title }) => (
                <option key={catalogueId} value={catalogueId}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? "Applying…" : "Apply milestone"}
        </button>
      </form>
    </Modal>
  );
}
