import { useState, useRef } from "react";
import { CORE_DIFFICULTIES, coreDifficultyLabel, type NpcStatblockDefinition } from "@devils-toys/shared";
import type { EncounterCombatant } from "./EncounterPage";

export interface NpcDraft {
  name: string;
  notes: string;
  statblock: Record<string, string>;
}

export interface CatalogNpc {
  id?: string;
  catalogKey: string;
  name: string;
  markdown: string;
  statblock: Record<string, string | number>;
}

export function npcDraft(
  npc: { name: string; notes: string; statblock: Record<string, string | number> },
  definition: NpcStatblockDefinition
): NpcDraft {
  return {
    name: npc.name,
    notes: npc.notes,
    statblock: Object.fromEntries(definition.fields.map((field) => [field.key, String(npc.statblock[field.key] ?? "")]))
  };
}

export function npcDraftBody(draft: NpcDraft, definition: NpcStatblockDefinition) {
  const statblock: Record<string, string | number> = {};
  for (const field of definition.fields) {
    const value = draft.statblock[field.key]?.trim();
    if (!value) continue;
    if (field.kind === "text") statblock[field.key] = value;
    else if (Number.isFinite(Number(value))) statblock[field.key] = Number(value);
  }
  return { name: draft.name.trim(), notes: draft.notes, statblock };
}

export function NpcDifficultyPicker({
  label,
  value,
  onChange
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const choices = CORE_DIFFICULTIES.map(coreDifficultyLabel);
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Unspecified</option>
        {value && !choices.includes(value) && <option>{value}</option>}
        {choices.map((choice) => (
          <option key={choice}>{choice}</option>
        ))}
      </select>
    </label>
  );
}

export function NpcPortraitPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [error, setError] = useState("");
  const sequence = useRef(0);
  return (
    <div className="npc-portrait-picker">
      {value && <img src={value} alt="NPC portrait" />}
      <label>
        Portrait
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = "";
            const request = ++sequence.current;
            setError("");
            try {
              const bitmap = await createImageBitmap(file);
              const canvas = document.createElement("canvas");
              const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
              canvas.width = Math.max(1, Math.round(bitmap.width * scale));
              canvas.height = Math.max(1, Math.round(bitmap.height * scale));
              const ctx = canvas.getContext("2d")!;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
              bitmap.close();
              if (request === sequence.current) onChange(canvas.toDataURL("image/jpeg", 0.84));
            } catch {
              if (request === sequence.current) setError("Choose a readable JPEG, PNG, or WebP image.");
            }
          }}
        />
      </label>
      {value && (
        <button
          type="button"
          className="secondary-button"
          onClick={() => {
            sequence.current++;
            onChange("");
          }}
        >
          Remove portrait
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function NpcEditForm({
  npc,
  definition,
  busy,
  onSave
}: {
  npc: EncounterCombatant;
  definition: NpcStatblockDefinition;
  busy: boolean;
  onSave: (edit: object) => Promise<void>;
}) {
  const [original] = useState(npc);
  const [name, setName] = useState(npc.name);
  const [current, setCurrent] = useState(String(npc.hpCurrent ?? ""));
  const [fields, setFields] = useState<Record<string, string | number>>({
    ...npc.statblock,
    ...(npc.hpMax != null ? { grit: npc.hpMax } : {})
  });
  function change(key: string, value: string | number) {
    setFields((previous) => {
      const next = { ...previous };
      if (value === "") delete next[key];
      else next[key] = value;
      return next;
    });
  }
  return (
    <form
      className="npc-encounter-form"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({
          name,
          current: current === "" ? null : Number(current),
          fields,
          originalName: original.name,
          originalCurrent: original.hpCurrent ?? null,
          originalFields: original.statblock ?? {}
        });
      }}
    >
      <label>
        Name
        <input value={name} required maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset>
        <legend>
          Grit · {current || "—"} / {fields.grit ?? "—"}
        </legend>
        <label>
          Current
          <input
            type="number"
            min={0}
            max={fields.grit}
            required={fields.grit !== undefined}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label>
          Total
          <input
            type="number"
            min={0}
            required={current !== ""}
            value={fields.grit ?? ""}
            onChange={(e) => change("grit", e.target.value === "" ? "" : Number(e.target.value))}
          />
        </label>
      </fieldset>
      {definition.fields
        .filter((f) => f.key !== "grit")
        .map((f) => {
          const value = String(fields[f.key] ?? "");
          const set = (v: string) => change(f.key, v);
          if (f.key === "portrait") return <NpcPortraitPicker key={f.key} value={value} onChange={set} />;
          if (["attack", "defense"].includes(f.key))
            return <NpcDifficultyPicker key={f.key} label={f.label} value={value} onChange={set} />;
          return (
            <label key={f.key}>
              {f.label}
              {f.editableInEncounter ? (
                <textarea value={value} onChange={(e) => set(e.target.value)} />
              ) : (
                <input
                  type={f.kind === "number" ? "number" : "text"}
                  value={value}
                  onChange={(e) =>
                    change(
                      f.key,
                      f.kind === "number" && e.target.value !== "" ? Number(e.target.value) : e.target.value
                    )
                  }
                />
              )}
            </label>
          );
        })}
      <button className="primary-button" disabled={busy}>
        Save changes
      </button>
    </form>
  );
}
