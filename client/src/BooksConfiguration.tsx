import { useEffect, useMemo, useState } from "react";
import {
  compositionSelection,
  resolveSystemConfiguration,
  roomSupplementModules,
  type SystemComposition,
  type SystemCompositionModule,
  type SystemConfiguration
} from "@devils-toys/shared";
import { api } from "./api";
import "./BooksConfiguration.css";

interface BookState {
  booksInUse?: string[];
  archived: boolean;
  declaration: SystemComposition;
  configuration: SystemConfiguration;
  moduleIds: string[];
  revision: number;
}

export function roleLabel(module: SystemCompositionModule, modules: SystemCompositionModule[]) {
  const prefix = /^(.+?)\/(?:role|trope)\//.exec(module.id)?.[1];
  const owner = prefix && modules.find((candidate) => candidate.id === prefix);
  return owner ? `${module.label} — ${owner.label}` : module.label;
}

export function BooksConfiguration({
  roomId,
  cleanupOnly = false,
  onChanged
}: {
  roomId: number;
  cleanupOnly?: boolean;
  onChanged?: () => void | Promise<void>;
}) {
  const [saved, setSaved] = useState<BookState>();
  const [draft, setDraft] = useState<SystemConfiguration>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState("");
  async function load() {
    const result = await api<BookState>(`/api/rooms/${roomId}/system-configuration`);
    setSaved(result);
    setDraft(result.configuration);
    setError("");
  }
  useEffect(() => {
    void load().catch((cause: Error) => setError(cause.message));
  }, [roomId]);
  const supplements = useMemo(
    () => (saved && !cleanupOnly ? roomSupplementModules(saved.declaration, saved.configuration.base) : []),
    [saved, cleanupOnly]
  );
  if (!saved || !draft) return <p className="form-error">{error || "Loading supplements…"}</p>;
  const { declaration } = saved;
  const selected = compositionSelection(declaration, draft);
  const enabled = new Set(selected.selected);
  const locked = new Set(saved.moduleIds);
  const removed = saved.moduleIds.filter((id) => !enabled.has(id));
  const required = new Set([...selected.base.modules, ...selected.modules.flatMap((module) => module.requires)]);
  let invalid = "";
  try {
    resolveSystemConfiguration(declaration, draft, saved.configuration, removed.length > 0);
  } catch (cause) {
    invalid = (cause as Error).message;
  }
  if (removed.length && !saved.archived) invalid = "Archive this room before disabling a module.";
  const variants = new Map<string, Set<string>>();
  for (const module of selected.modules)
    for (const mechanic of module.mechanics ?? []) {
      if (mechanic.scope !== "room") continue;
      const values = variants.get(mechanic.id) ?? new Set<string>();
      values.add(mechanic.variant);
      variants.set(mechanic.id, values);
    }
  const change = (id: string, checked: boolean) => {
    const next = {
      ...draft,
      resolutions: { ...draft.resolutions },
      modules: checked ? [...new Set([...draft.modules, id])] : draft.modules.filter((value) => value !== id)
    };
    const choices = compositionSelection(declaration, next)
      .modules.flatMap((module) => module.mechanics ?? [])
      .filter((mechanic) => mechanic.scope === "room");
    for (const [key, value] of Object.entries(next.resolutions))
      if (!choices.some((mechanic) => mechanic.id === key && mechanic.variant === value)) delete next.resolutions[key];
    for (const [key, value] of Object.entries(saved.configuration.resolutions))
      if (choices.some((mechanic) => mechanic.id === key && mechanic.variant === value)) next.resolutions[key] = value;
    if (next.modes) {
      next.modes = { ...next.modes };
      const nextEnabled = compositionSelection(declaration, next).selected;
      for (const mode of declaration.modes ?? []) {
        if (!nextEnabled.has(mode.moduleId)) delete next.modes[mode.id];
        else if (saved.configuration.modes?.[mode.id]) next.modes[mode.id] = saved.configuration.modes[mode.id];
      }
    }
    setDraft(next);
  };
  const roleModules = supplements.filter((module) => module.kind === "role");
  const roles = roleModules.filter((module) => !enabled.has(module.id));
  const addedRoles = roleModules.filter((module) => draft.modules.includes(module.id));
  async function save() {
    if (!draft || !saved || invalid) return;
    if (
      removed.length &&
      !window.confirm(
        `Take a backup to keep a restorable copy. Disabling ${removed.map((id) => declaration.modules.find((m) => m.id === id)?.label ?? id).join(", ")} permanently deletes associated assets, encounter entries, and incompatible unclaimed characters. Player-owned characters leave this room and keep their sheets. Continue?`
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/rooms/${roomId}/system-configuration`, {
        method: "PATCH",
        body: JSON.stringify({ configuration: draft, revision: saved.revision, confirmRemoval: removed.length > 0 })
      });
      await load();
      await onChanged?.();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-form books-configuration">
      <p>
        {declaration.bases.length > 1 && (
          <>
            Base rules: <strong>{selected.base.label}</strong>.{" "}
          </>
        )}
        {cleanupOnly
          ? "Clear the modules you want to remove. Saving permanently removes their associated room content."
          : "Archive this room before disabling a book. Disabling it permanently removes its room assets."}
      </p>
      {cleanupOnly && (
        <fieldset>
          <legend>Saved modules</legend>
          {saved.configuration.modules.map((id) => (
            <label className="toggle-row" key={id}>
              <span>
                {selected.byId.get(id)!.label}
                {saved.booksInUse?.includes(id) && " · in use by a character or draft"}
              </span>
              <input
                type="checkbox"
                checked={draft.modules.includes(id)}
                disabled={busy || !saved.archived || saved.booksInUse?.includes(id)}
                onChange={(event) => change(id, event.target.checked)}
              />
            </label>
          ))}
        </fieldset>
      )}
      {(
        [
          ["book", "Books"],
          ["flick", "Action Flicks"],
          ["crossover", "Crossover mode"]
        ] as const
      ).map(([kind, label]) => {
        const modules = supplements.filter((module) => module.kind === kind);
        if (!modules.length) return null;
        return (
          <fieldset key={kind}>
            <legend>{label}</legend>
            {modules.map((module) => (
              <label className="toggle-row" key={module.id}>
                <span>
                  {module.label}
                  {saved.booksInUse?.includes(module.id)
                    ? " · in use by a character or draft"
                    : locked.has(module.id)
                      ? " · enabled"
                      : ""}
                </span>
                <input
                  type="checkbox"
                  checked={enabled.has(module.id)}
                  disabled={busy || required.has(module.id) || saved.booksInUse?.includes(module.id)}
                  onChange={(event) => change(module.id, event.target.checked)}
                />
              </label>
            ))}
          </fieldset>
        );
      })}
      {(declaration.modes ?? [])
        .filter((mode) => !cleanupOnly && enabled.has(mode.moduleId))
        .map((mode) => (
          <label key={mode.id}>
            {mode.label} play mode
            <select
              value={draft.modes?.[mode.id] ?? mode.default}
              disabled={busy || locked.has(mode.moduleId)}
              onChange={(event) => setDraft({ ...draft, modes: { ...draft.modes, [mode.id]: event.target.value } })}
            >
              {mode.choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      {(roles.length > 0 || addedRoles.length > 0) && (
        <fieldset>
          <legend>Individual Roles</legend>
          {roles.length > 0 && (
            <>
              <p>Enable a Role with its required mechanics while keeping the rest of its setting off.</p>
              <label>
                Role
                <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value)}>
                  <option value="">Choose a Role</option>
                  {roles.map((module) => (
                    <option key={module.id} value={module.id}>
                      {roleLabel(module, declaration.modules)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy || !role}
                onClick={() => {
                  change(role, true);
                  setRole("");
                }}
              >
                Add Role
              </button>
            </>
          )}
          {addedRoles.map((module) => (
            <label className="toggle-row" key={module.id}>
              <span>{roleLabel(module, declaration.modules)}</span>
              <input
                type="checkbox"
                checked
                disabled={busy || required.has(module.id)}
                onChange={() => change(module.id, false)}
              />
            </label>
          ))}
        </fieldset>
      )}
      {[...variants]
        .filter(([, values]) => values.size > 1)
        .map(([id, values]) => (
          <label key={id}>
            Choose {id.replaceAll("-", " ")}
            <select
              value={draft.resolutions[id] ?? ""}
              disabled={
                busy ||
                (saved.configuration.resolutions[id] !== undefined && values.has(saved.configuration.resolutions[id]))
              }
              onChange={(event) =>
                setDraft({ ...draft, resolutions: { ...draft.resolutions, [id]: event.target.value } })
              }
            >
              <option value="">Choose explicitly</option>
              {[...values].sort().map((value) => (
                <option key={value} value={value}>
                  {value.replaceAll("-", " ")}
                </option>
              ))}
            </select>
          </label>
        ))}
      {invalid && <p role="status">{invalid}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          className="primary-button"
          disabled={busy || Boolean(invalid) || JSON.stringify(draft) === JSON.stringify(saved.configuration)}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void load().catch((cause: Error) => setError(cause.message))}
        >
          Reload saved choices
        </button>
      </div>
    </div>
  );
}
