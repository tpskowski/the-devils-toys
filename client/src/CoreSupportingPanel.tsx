import { useEffect, useRef, useState } from "react";
import {
  CORE_SUPPORT_ATTRIBUTES,
  type CoreSupportingCharacter,
  type CoreSupportingView,
  type CoreSupportAttribute,
  type CoreSupportingRollSource
} from "@devils-toys/shared";
import { api } from "./api";

interface Profile {
  name: string;
  help: string;
  flaw: string;
  introduced: boolean;
  flawRevealed: boolean;
  withParty: boolean;
  attributes: Record<CoreSupportAttribute, number>;
}

const emptyProfile: Profile = {
  name: "",
  help: "",
  flaw: "",
  introduced: true,
  flawRevealed: false,
  withParty: true,
  attributes: { brawn: 3, nerves: 3, smooth: 3, focus: 3, crime: 3 }
};

export function CoreSupportingPanel({
  roomId,
  revision,
  characterRevision,
  director,
  readOnly,
  onRoll
}: {
  roomId: number;
  revision: number;
  characterRevision: number;
  director: boolean;
  readOnly: boolean;
  onRoll?: (supporting: CoreSupportingRollSource) => void;
}) {
  const route = `/api/rooms/${roomId}/group/core-supporting`;
  const sequence = useRef(0);
  const [view, setView] = useState<CoreSupportingView>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<{ id?: string; profile: Profile }>();
  const [sacrifice, setSacrifice] = useState<{ id: string; benefit: "extreme" | "narrative"; deed: string }>();

  function load() {
    const request = ++sequence.current;
    return api<CoreSupportingView>(route).then((current) => {
      if (request === sequence.current) setView(current);
    });
  }
  useEffect(() => {
    void load().catch((cause: Error) => setError(cause.message));
    return () => {
      sequence.current += 1;
    };
  }, [route, revision, characterRevision]);

  async function submit(type: string, values: Record<string, unknown>) {
    if (!view) return;
    setBusy(true);
    setError("");
    sequence.current += 1;
    try {
      const updated = await api<CoreSupportingView>(route, {
        method: "POST",
        body: JSON.stringify({ type, revision: view.revision, ...values })
      });
      sequence.current += 1;
      setView(updated);
      if (type === "add" || type === "edit") setEditor(undefined);
      if (type === "sacrifice") setSacrifice(undefined);
    } catch (cause) {
      setError((cause as Error).message);
      void load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  function edit(character: CoreSupportingCharacter) {
    if (!character.attributes) return;
    setEditor({
      id: character.id,
      profile: {
        name: character.name,
        help: character.help,
        flaw: character.flaw ?? "",
        introduced: character.introduced,
        flawRevealed: Boolean(character.flawRevealed),
        withParty: character.withParty,
        attributes: character.attributes
      }
    });
  }

  function setField<K extends keyof Profile>(key: K, value: Profile[K]) {
    setEditor((previous) => previous && { ...previous, profile: { ...previous.profile, [key]: value } });
  }

  const profile = editor?.profile;
  const points = profile ? Object.values(profile.attributes).reduce((total, score) => total + score, 0) - 15 : 0;
  const canEdit = director && !readOnly;
  if (!canEdit && !view?.characters.length && !error) return null;
  return (
    <fieldset>
      <legend>Supporting Characters</legend>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {view?.characters.map((character) => (
        <article key={character.id} className="group-party-entry">
          <header>
            <strong>{character.name}</strong>
          </header>
          <div>
            <p>
              {character.grit} of 3 Grit · {character.withParty ? "With the party" : "Away"}
              {!character.introduced && " · Unintroduced"}
            </p>
            {character.fate === "awaiting-rescue" && <p role="status">Awaiting a Spotlight rescue</p>}
            {character.fate === "left-for-dead" && <p>Left for Dead</p>}
            <p>Help · {character.help}</p>
            {character.flaw && (
              <p>
                Flaw · {character.flaw}
                {director && !character.flawRevealed && " (hidden)"}
              </p>
            )}
            {character.attributes && (
              <p>
                {CORE_SUPPORT_ATTRIBUTES.map(
                  (key) => `${key[0].toUpperCase()}${key.slice(1)} ${character.attributes![key]}`
                ).join(" · ")}
              </p>
            )}
            {canEdit && (
              <>
                <button type="button" className="secondary-button" disabled={busy} onClick={() => edit(character)}>
                  Edit {character.name}
                </button>
                {onRoll && character.fate === "active" && character.attributes && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => {
                      if (character.attributes) onRoll({ ...character, attributes: character.attributes });
                    }}
                  >
                    Roll for {character.name}
                  </button>
                )}
                {character.fate === "active" && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => void submit("lose-grit", { id: character.id })}
                  >
                    {character.grit ? "Lose 1 Grit" : "Call for Spotlight rescue"}
                  </button>
                )}
                {character.fate === "awaiting-rescue" && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => void submit("left-for-dead", { id: character.id })}
                  >
                    Mark Left for Dead
                  </button>
                )}
              </>
            )}
            {!readOnly && character.fate === "awaiting-rescue" && character.withParty && view.rescueSpotlight && (
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void submit("rescue", { id: character.id, expectedSpotlight: view.rescueSpotlight })}
              >
                Save {character.name} with Spotlight
              </button>
            )}
            {!readOnly &&
              view.canSacrifice &&
              character.introduced &&
              character.fate === "active" &&
              sacrifice?.id !== character.id && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setSacrifice({ id: character.id, benefit: "extreme", deed: "" })}
                >
                  Sacrifice {character.name} for a Spotlight
                </button>
              )}
            {!readOnly && view.canSacrifice && character.fate === "active" && sacrifice?.id === character.id && (
              <fieldset>
                <legend>{character.name}’s sacrifice</legend>
                <label>
                  Spotlight benefit
                  <select
                    value={sacrifice.benefit}
                    onChange={(event) =>
                      setSacrifice({
                        ...sacrifice,
                        benefit: event.target.value === "extreme" ? "extreme" : "narrative"
                      })
                    }
                  >
                    <option value="extreme">Extreme Success</option>
                    <option value="narrative">Other agreed Spotlight benefit</option>
                  </select>
                </label>
                <label>
                  Final deed and outcome
                  <textarea
                    value={sacrifice.deed}
                    maxLength={400}
                    onChange={(event) => setSacrifice({ ...sacrifice, deed: event.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || !sacrifice.deed.trim()}
                  onClick={() => void submit("sacrifice", sacrifice)}
                >
                  Confirm sacrifice and mark Left for Dead
                </button>
                <button type="button" className="secondary-button" onClick={() => setSacrifice(undefined)}>
                  Cancel
                </button>
              </fieldset>
            )}
          </div>
        </article>
      ))}
      {canEdit && view && !editor && (
        <button type="button" className="secondary-button" onClick={() => setEditor({ profile: emptyProfile })}>
          Add Supporting Character
        </button>
      )}
      {canEdit && editor && profile && (
        <div className="character-sheet-fields">
          <label>
            Supporting Character name{" "}
            <input value={profile.name} maxLength={100} onChange={(event) => setField("name", event.target.value)} />
          </label>
          <label>
            Help{" "}
            <textarea value={profile.help} maxLength={280} onChange={(event) => setField("help", event.target.value)} />
          </label>
          <label>
            Flaw{" "}
            <textarea value={profile.flaw} maxLength={280} onChange={(event) => setField("flaw", event.target.value)} />
          </label>
          <label>
            <input
              type="checkbox"
              checked={profile.introduced}
              disabled={profile.withParty}
              onChange={(event) => setField("introduced", event.target.checked)}
            />{" "}
            Introduced to the party
          </label>
          <label>
            <input
              type="checkbox"
              checked={profile.withParty}
              onChange={(event) => {
                const withParty = event.target.checked;
                setEditor({
                  ...editor,
                  profile: { ...profile, withParty, introduced: profile.introduced || withParty }
                });
              }}
            />{" "}
            With the party
          </label>
          <label>
            <input
              type="checkbox"
              checked={profile.flawRevealed}
              disabled={!profile.introduced}
              onChange={(event) => setField("flawRevealed", event.target.checked)}
            />{" "}
            Reveal Flaw
          </label>
          <fieldset>
            <legend>Attributes</legend>
            {CORE_SUPPORT_ATTRIBUTES.map((key) => (
              <label key={key}>
                {key[0].toUpperCase() + key.slice(1)}
                <select
                  value={profile.attributes[key]}
                  onChange={(event) =>
                    setField("attributes", { ...profile.attributes, [key]: Number(event.target.value) })
                  }
                >
                  {[3, 4, 5].map((score) => (
                    <option key={score} value={score}>
                      {score}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <p>Additional Attribute points · {points} spent, 1–6 allowed</p>
          </fieldset>
          <button
            type="button"
            className="secondary-button"
            disabled={
              busy || !profile.name.trim() || !profile.help.trim() || !profile.flaw.trim() || points < 1 || points > 6
            }
            onClick={() => void submit(editor.id ? "edit" : "add", { id: editor.id, profile })}
          >
            Save Supporting Character
          </button>
          <button type="button" className="secondary-button" onClick={() => setEditor(undefined)}>
            Cancel
          </button>
        </div>
      )}
    </fieldset>
  );
}
