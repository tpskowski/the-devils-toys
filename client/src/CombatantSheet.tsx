import { useDialogEscape } from "./useDialogEscape";
import { useEffect, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import type { CharacterSheetDefinition, NpcStatblockDefinition, SystemId } from "@devils-toys/shared";
import { NpcEditForm } from "./NpcEditForm";
import { api } from "./api";
import { ReadOnlyCharacterSheet, type ReadOnlyCharacter } from "./ReadOnlyCharacterSheet";
import type { EncounterCombatant } from "./EncounterPage";

type AttackTableState = {
  preventRepeat?: boolean;
  name: string;
  rows: string[];
  previous: number | null;
  revision: number;
};

function EncounterAttackTable({ path }: { path: string }) {
  const [state, setState] = useState<AttackTableState>();
  const [choice, setChoice] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<AttackTableState>(path)
      .then((value) => {
        if (active) setState(value);
      })
      .catch((error) => {
        if (active) setNotice(error.message);
      });
    return () => {
      active = false;
    };
  }, [path]);
  async function resolve() {
    if (!state || busy) return;
    setBusy(true);
    try {
      const result = await api<{ previous: number; revision: number; face: number | null; advanced: boolean }>(path, {
        method: "POST",
        body: JSON.stringify({ revision: state.revision, row: choice === "" ? undefined : Number(choice) })
      });
      if (state.preventRepeat) setChoice("");
      setState({ ...state, previous: result.previous, revision: result.revision });
      setNotice(
        result.face === null
          ? "Attack chosen."
          : `Rolled ${result.face}.${result.advanced ? " Repeated attack advanced one row." : ""}`
      );
    } catch (error) {
      setNotice((error as Error).message);
      try {
        setChoice("");
        setState(await api<AttackTableState>(path));
      } catch {
        setState(undefined);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      {state && (
        <>
          <label>
            {state.name}
            <select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value)}>
              <option value="">Roll randomly</option>
              {state.rows.map((text, index) => (
                <option key={index} value={index} disabled={state.preventRepeat && index === state.previous}>
                  {index + 1}. {text}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => void resolve()}>
            {choice === "" ? "Roll attack" : "Use attack"}
          </button>
          {state.previous !== null && <p>Last attack · {state.rows[state.previous]}</p>}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

/**
 * A hireling shaped for `ReadOnlyCharacterSheet`. Hirelings carry a string id and
 * flat fields, so they are adapted here rather than widening `ReadOnlyCharacter`
 * — which every other caller already satisfies.
 */
function hirelingAsCharacter(combatant: EncounterCombatant): ReadOnlyCharacter {
  const { id: _id, name: _name, ...sheet } = combatant.hireling ?? {};
  return {
    id: -combatant.id,
    ownerAccountId: null,
    ownerUsername: null,
    name: combatant.name,
    sheet,
    portraitUrl: null,
    warnings: [],
    activeBy: []
  };
}

export function CombatantSheet({
  combatant,
  system,
  characterSheet,
  hirelingSheet,
  npcStatblock,
  roomId,
  encounterId,
  isGm,
  onChanged,
  onClose
}: {
  combatant: EncounterCombatant;
  system: SystemId;
  characterSheet?: CharacterSheetDefinition;
  hirelingSheet?: CharacterSheetDefinition;
  npcStatblock?: NpcStatblockDefinition;
  roomId: number;
  /** Absent where the sheet was opened from outside a fight. */
  encounterId?: number;
  isGm: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const escapeRef = useDialogEscape(onClose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    dialog.current?.focus();
    const keepFocusInside = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const focusable = [
        ...(dialog.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? [])
      ];
      if (!focusable.length) return event.preventDefault();
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keepFocusInside);
    return () => {
      document.removeEventListener("keydown", keepFocusInside);
      previous?.focus();
    };
  }, [onClose]);

  /**
   * Who is in the fight is managed from here, since the rail is the one list of
   * it. Excluding keeps a combatant and their hit points but takes them out of
   * the order; removing takes them out of the encounter altogether.
   */
  async function act(run: () => Promise<unknown>, close: boolean) {
    setBusy(true);
    setError("");
    try {
      await run();
      setBusy(false);
      onChanged();
      if (close) onClose();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }
  // Numbers tile into a compact grid; prose such as Cairn's attacks or CWN's gear
  // is given the full width rather than being squeezed into a numeric column.
  const fullEditor =
    isGm && encounterId !== undefined && combatant.kind === "npc" && system === "outgunned" && npcStatblock;
  const editableFields =
    !fullEditor && isGm && encounterId !== undefined && combatant.kind === "npc"
      ? (npcStatblock?.fields.filter((field) => field.editableInEncounter && field.kind === "text") ?? [])
      : [];
  const statblockFields = npcStatblock?.fields.flatMap((field) => {
    if (editableFields.includes(field)) return [];
    const stored = combatant.statblock?.[field.key];
    const value =
      stored !== undefined && field.key === npcStatblock.hitPointsKey ? (combatant.hpCurrent ?? stored) : stored;
    const bonus = field.key === "featPoints" ? combatant.heatFeatBonus : undefined;
    const text = bonus
      ? typeof value === "number"
        ? `${value + bonus} (${value} + ${bonus} from Heat)`
        : `+${bonus} from Heat`
      : String(value ?? "").trim();
    return text ? [{ label: field.label, text, wide: field.kind === "text" || text.length > 24 }] : [];
  });

  // A player is sent no statblock and no sheet for what they may not see, so the
  // dialog says so rather than rendering an empty shell.
  const nothingToShow =
    (combatant.kind === "npc" && !statblockFields?.length && !editableFields.length) ||
    (combatant.kind === "character" && !combatant.character) ||
    (combatant.kind === "hireling" && !combatant.hireling);
  const effectiveCharacterSheet = combatant.character?.sheetDefinition ?? characterSheet;

  return (
    <div
      ref={escapeRef}
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal combatant-sheet"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={combatant.name}
        tabIndex={-1}
      >
        <header>
          <p className="eyebrow">
            {combatant.kind === "npc" ? "Statblock" : combatant.kind === "hireling" ? "Hireling" : "Character"}
          </p>
          <h2>{combatant.name}</h2>
          <button onClick={onClose} aria-label="Close">
            <X />
          </button>
        </header>
        {isGm &&
          encounterId &&
          combatant.kind === "npc" &&
          npcStatblock?.attackTables?.byValue[String(combatant.statblock?.[npcStatblock.attackTables.field])] && (
            <EncounterAttackTable
              key={combatant.id}
              path={`/api/rooms/${roomId}/encounters/${encounterId}/combatants/${combatant.id}/attack-table`}
            />
          )}

        <div className="combatant-sheet-body">
          {fullEditor ? (
            <NpcEditForm
              key={combatant.id}
              npc={combatant}
              definition={fullEditor}
              busy={busy}
              onSave={(edit) =>
                act(
                  () =>
                    api(`/api/rooms/${roomId}/encounters/${encounterId}/combatants/${combatant.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ npcEdit: edit })
                    }),
                  true
                )
              }
            />
          ) : nothingToShow ? (
            <p className="combatant-sheet-empty">Nothing further is available to you for {combatant.name}.</p>
          ) : combatant.kind === "npc" ? (
            <dl className="combatant-statblock">
              {statblockFields?.map((field) => (
                <div className={field.wide ? "combatant-statblock-wide" : undefined} key={field.label}>
                  <dt>{field.label}</dt>
                  <dd>{field.text}</dd>
                </div>
              ))}
            </dl>
          ) : combatant.kind === "character" && effectiveCharacterSheet ? (
            <ReadOnlyCharacterSheet
              roomId={roomId}
              character={combatant.character!}
              definition={effectiveCharacterSheet}
              system={system}
            />
          ) : combatant.kind === "hireling" && hirelingSheet ? (
            <ReadOnlyCharacterSheet
              roomId={roomId}
              character={hirelingAsCharacter(combatant)}
              definition={hirelingSheet}
              system={system}
            />
          ) : (
            <p className="combatant-sheet-empty">This system defines no sheet for {combatant.name}.</p>
          )}

          {editableFields.map((field) => (
            <form
              key={combatant.id + ":" + field.key}
              onSubmit={(event) => {
                event.preventDefault();
                const value = String(new FormData(event.currentTarget).get("value") ?? "");
                void act(
                  () =>
                    api(`/api/rooms/${roomId}/encounters/${encounterId}/combatants/${combatant.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ statblockText: { key: field.key, value } })
                    }),
                  false
                );
              }}
            >
              <label>
                {field.label}
                <textarea
                  name="value"
                  maxLength={10000}
                  defaultValue={String(combatant.statblock?.[field.key] ?? "")}
                />
              </label>
              <button type="submit" disabled={busy}>
                Save {field.label}
              </button>
            </form>
          ))}
          {combatant.conditions && (
            <p className="combatant-sheet-conditions">
              <span>Conditions</span>
              {combatant.conditions}
            </p>
          )}

          {isGm && encounterId !== undefined && (
            <div className="combatant-sheet-manage">
              <label title="Include in the initiative order">
                <input
                  type="checkbox"
                  checked={combatant.included}
                  disabled={busy}
                  onChange={(event) =>
                    void act(
                      () =>
                        api(`/api/rooms/${roomId}/encounters/${encounterId}/combatants/${combatant.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ included: event.target.checked })
                        }),
                      false
                    )
                  }
                />
                <span>In the fight</span>
              </label>
              <button
                className="danger-text"
                disabled={busy}
                title={`Remove ${combatant.name} from this encounter`}
                onClick={() =>
                  void act(
                    () =>
                      api(`/api/rooms/${roomId}/encounters/${encounterId}/combatants/${combatant.id}`, {
                        method: "DELETE"
                      }),
                    true
                  )
                }
              >
                <Trash2 /> Remove from encounter
              </button>
              {error && <p className="form-error">{error}</p>}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
