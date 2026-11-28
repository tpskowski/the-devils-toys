import { useEffect, useState } from "react";
import type { CharacterRuleContext } from "@devils-toys/shared";

export interface CharacterContextChoices {
  profiles: { id: string; label: string; mechanics: Record<string, string> }[];
  variants: { mechanic: string; variant: string }[];
}

export function CharacterRuleContextEditor({
  context,
  choices,
  lockedResolutions,
  busy,
  onSave
}: {
  context: CharacterRuleContext;
  choices: CharacterContextChoices;
  lockedResolutions?: Record<string, string>;
  busy: boolean;
  onSave: (context: CharacterRuleContext) => Promise<void>;
}) {
  const [draft, setDraft] = useState(context);
  useEffect(() => setDraft(context), [context]);
  const label = choices.profiles.find((profile) => profile.id === context.profile)?.label ?? context.profile;
  const mechanics = [...new Set(choices.variants.map((variant) => variant.mechanic))].filter(
    (mechanic) => !Object.hasOwn(lockedResolutions ?? {}, mechanic)
  );
  return (
    <details className="character-rule-context">
      <summary>Rules for this Hero: {label}</summary>
      <p>Choose this Hero’s rules profile and the rules they use. Enter points and resource values manually.</p>
      <label>
        Rules profile
        <select
          disabled={busy}
          value={draft.profile}
          onChange={(event) => {
            const profile = choices.profiles.find((profile) => profile.id === event.target.value)!;
            setDraft({ ...draft, profile: profile.id, resolutions: { ...profile.mechanics, ...lockedResolutions } });
          }}
        >
          {choices.profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
        </select>
      </label>
      {Object.entries(lockedResolutions ?? {}).map(([mechanic, variant]) => (
        <p key={mechanic}>{variant.replaceAll("-", " ")} is set by this avatar’s linked play mode.</p>
      ))}
      {mechanics.map((mechanic) => (
        <label key={mechanic}>
          {mechanic.replaceAll("-", " ")}
          <select
            disabled={busy}
            value={draft.resolutions[mechanic] ?? ""}
            onChange={(event) => {
              const resolutions = { ...draft.resolutions };
              if (event.target.value) resolutions[mechanic] = event.target.value;
              else delete resolutions[mechanic];
              setDraft({ ...draft, resolutions });
            }}
          >
            <option value="">Use profile rules</option>
            {choices.variants
              .filter((entry) => entry.mechanic === mechanic)
              .map((entry) => (
                <option key={entry.variant} value={entry.variant}>
                  {entry.variant.replaceAll("-", " ")}
                </option>
              ))}
          </select>
        </label>
      ))}
      <button
        type="button"
        disabled={busy || JSON.stringify(draft) === JSON.stringify(context)}
        onClick={() => void onSave(draft)}
      >
        Apply Hero rules
      </button>
    </details>
  );
}
