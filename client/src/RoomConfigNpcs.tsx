import {
  NpcPortraitPicker,
  NpcDifficultyPicker,
  npcDraft,
  npcDraftBody,
  type CatalogNpc,
  type NpcDraft
} from "./NpcEditForm";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, CopyPlus, Eye, EyeOff, Plus, Save, Trash2 } from "lucide-react";
import type { CharacterItem, NpcStatblockDefinition, RoomConfigRoom, SystemId } from "@devils-toys/shared";
import { api } from "./api";
import { useRoomTags } from "./room-tags";
import { TagField } from "./TagField";
import { npcRevealCopy } from "./npc-visibility";

/** What the select writes for "type your own", which no label can be. */
const CUSTOM = "";

/**
 * Every weapon the room can offer, from its system's tables and its own
 * additions alike, in one alphabetical list. A weapon filed under two headings
 * is one entry here, since the pickers write a label and the label is what a
 * creature ends up carrying.
 */
function roomWeapons(lists: { items: CharacterItem[] }[]) {
  const byLabel = new Map<string, CharacterItem>();
  for (const list of lists)
    for (const item of list.items) if (item.weapon && !byLabel.has(item.label)) byLabel.set(item.label, item);
  return [...byLabel.values()].sort((left, right) => left.name.localeCompare(right.name));
}

interface CustomNpc {
  id: number;
  name: string;
  notes: string;
  revealed: boolean;
  statblock: Record<string, string | number>;
  catalogKey: string | null;
  updatedAt: string;
}

export function RoomConfigNpcs({
  room,
  system,
  revision
}: {
  room: RoomConfigRoom;
  system: { id: SystemId; npcStatblock: NpcStatblockDefinition };
  revision: number;
}) {
  const roomId = room.id;
  const definition = system.npcStatblock;
  const [catalog, setCatalog] = useState<CatalogNpc[]>([]);
  const [custom, setCustom] = useState<CustomNpc[]>([]);
  const [weapons, setWeapons] = useState<CharacterItem[]>([]);
  // Which weapon slots the GM has chosen to type into rather than pick from,
  // which is the only case the stored text cannot say for itself: text matching
  // no entry is already custom, and text matching one is that entry until this
  // says otherwise. Kept per slot, since the two are filled independently.
  const [typingAttack, setTypingAttack] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<number>();
  const [selectedTemplate, setSelectedTemplate] = useState<string>();
  // The draft carries the id it was built from. Anything that reloads the roster
  // — a save here, a change made at the table — replaces the record object, and
  // without that id an edit in progress would be quietly rebuilt out from under
  // whoever was typing. Only a genuinely different NPC starts a new draft.
  const [draft, setDraft] = useState<{ key: string | number; value: NpcDraft }>();
  const [query, setQuery] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [copyTargets, setCopyTargets] = useState<RoomConfigRoom[]>([]);
  const [copyTarget, setCopyTarget] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const roomTags = useRoomTags(roomId, revision);

  const load = useCallback(async () => {
    const result = await api<{ catalog: CatalogNpc[]; custom: CustomNpc[] }>(`/api/rooms/${roomId}/npcs`);
    setCatalog(result.catalog);
    setCustom(result.custom);
    return result.custom;
  }, [roomId]);

  useEffect(() => {
    load().catch((cause) => setError((cause as Error).message));
  }, [load, revision]);

  // The rooms this NPC could be copied into: the ones this account may also
  // configure, running the same system, minus the one it is already in.
  useEffect(() => {
    api<{ rooms: RoomConfigRoom[] }>("/api/room-config/rooms")
      .then((result) =>
        setCopyTargets(result.rooms.filter((entry) => entry.id !== roomId && entry.system === system.id))
      )
      .catch(() => setCopyTargets([]));
  }, [roomId, system.id]);

  const selected = selectedTemplate ? undefined : custom.find((npc) => npc.id === selectedId);
  const template = catalog.find((entry) => entry.catalogKey === selectedTemplate);
  const source = selected ?? (template && { ...template, notes: template.markdown });
  const selectionKey = selectedTemplate ?? selectedId;

  useEffect(() => {
    const source = selected ?? (template && { ...template, notes: template.markdown });
    setDraft((current) => {
      if (selectionKey === undefined) return undefined;
      if (current?.key === selectionKey) return current;
      return source && { key: selectionKey, value: npcDraft(source, definition) };
    });
  }, [selected, template, selectionKey, definition]);

  useEffect(() => {
    setConfirmingDelete(false);
    setTypingAttack({});
  }, [selectionKey]);

  // The same pickers the room's characters fill their slots from, so a creature
  // is armed out of the catalogue the table already has rather than a second
  // list kept beside it. A room whose account cannot read them simply gets none.
  useEffect(() => {
    api<{ lists: { items: CharacterItem[] }[] }>(`/api/rooms/${roomId}/items`)
      .then((result) => setWeapons(roomWeapons(result.lists)))
      .catch(() => setWeapons([]));
  }, [roomId, revision]);

  const roster = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return custom.filter(
      (npc) =>
        !npc.catalogKey &&
        `${npc.name} ${npc.notes} ${Object.values(npc.statblock).join(" ")}`.toLocaleLowerCase().includes(needle)
    );
  }, [custom, query]);

  const bestiary = useMemo(() => {
    const needle = catalogQuery.trim().toLocaleLowerCase();
    const entries = [
      ...catalog.map((entry) => ({ name: entry.name, key: entry.catalogKey, id: undefined })),
      ...custom.flatMap((npc) => (npc.catalogKey ? [{ name: npc.name, key: npc.catalogKey, id: npc.id }] : []))
    ];
    return entries.filter((entry) => entry.name.toLocaleLowerCase().includes(needle));
  }, [catalog, custom, catalogQuery]);

  /**
   * `after` is handed the roster as it now stands, which is how saving settles
   * the draft: it is rebuilt from the record the server actually stored rather
   * than from what was typed, so what the editor shows is what was written.
   */
  async function act(
    label: string,
    action: () => Promise<unknown>,
    { success, after }: { success?: string; after?: (custom: CustomNpc[]) => void } = {}
  ) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
      const roster = await load();
      after?.(roster);
      if (success) setNotice(success);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  const value = draft?.key === selectionKey ? draft?.value : undefined;
  const dirty = Boolean(value && source && JSON.stringify(value) !== JSON.stringify(npcDraft(source, definition)));

  const edit = (changes: Partial<NpcDraft>) =>
    setDraft((current) => (current ? { ...current, value: { ...current.value, ...changes } } : current));

  return (
    <div className="rc-npcs" inert={Boolean(busy)} aria-busy={Boolean(busy)}>
      <div className="rc-npc-lists">
        <section className="rc-panel-block">
          <header>
            <h3>This room’s NPCs</h3>
            <button
              type="button"
              onClick={() =>
                act("Creating…", async () => {
                  const result = await api<{ npc: { id: number } }>(`/api/rooms/${roomId}/npcs`, {
                    method: "POST",
                    body: JSON.stringify({ name: "New NPC", notes: "" })
                  });
                  setSelectedId(result.npc.id);
                  setSelectedTemplate(undefined);
                })
              }
            >
              <Plus size={14} /> New
            </button>
          </header>
          <input
            className="rc-search"
            value={query}
            placeholder="Search names, notes, and stats"
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul className="rc-list">
            {roster.map((npc) => (
              <li key={npc.id}>
                <button
                  type="button"
                  className={npc.id === selectedId ? "is-current" : ""}
                  onClick={() => {
                    setSelectedId(npc.id);
                    setSelectedTemplate(undefined);
                  }}
                >
                  <span>{npc.name}</span>
                  <small>
                    {definition.fields
                      .slice(0, 3)
                      .map((field) => `${field.label} ${npc.statblock[field.key] ?? "—"}`)
                      .join(" · ")}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          {roster.length === 0 && (
            <p className="room-config-muted">
              {custom.some((npc) => !npc.catalogKey) ? "Nothing matches that." : "No custom NPCs in this room yet."}
            </p>
          )}
        </section>

        <section className="rc-panel-block">
          <header>
            <h3>Bestiary</h3>
          </header>
          <input
            className="rc-search"
            value={catalogQuery}
            placeholder="Search templates"
            onChange={(event) => setCatalogQuery(event.target.value)}
          />
          <ul className="rc-list">
            {bestiary.map((entry) => (
              <li key={entry.key}>
                <button
                  type="button"
                  className={
                    (entry.id === undefined ? selectedTemplate === entry.key : selected?.id === entry.id)
                      ? "is-current"
                      : ""
                  }
                  onClick={() => {
                    setSelectedId(entry.id);
                    setSelectedTemplate(entry.id === undefined ? entry.key : undefined);
                  }}
                >
                  <span>{entry.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="rc-npc-editor rc-panel-block">
        {busy && <p className="room-config-muted">{busy}</p>}
        {error && <p className="room-config-error">{error}</p>}
        {notice && <p className="rc-notice">{notice}</p>}
        {!value || !source ? (
          <p className="room-config-muted">Choose an NPC to edit.</p>
        ) : (
          <>
            <header>
              <input
                className="rc-title-input"
                value={value.name}
                aria-label="NPC name"
                onChange={(event) => edit({ name: event.target.value })}
              />
              <button
                type="button"
                className="rc-primary"
                disabled={!dirty || !value.name.trim() || Boolean(busy)}
                onClick={() => {
                  const body = JSON.stringify(npcDraftBody(value, definition));
                  let savedId = selected?.id;
                  void act(
                    "Saving…",
                    async () => {
                      if (template) {
                        const result = await api<{ npc: { id: number } }>(
                          `/api/rooms/${roomId}/npcs/catalog/${encodeURIComponent(template.catalogKey)}`,
                          { method: "PUT", body }
                        );
                        savedId = result.npc.id;
                      } else {
                        await api(`/api/rooms/${roomId}/npcs/${savedId}`, { method: "PATCH", body });
                      }
                    },
                    {
                      success: "Saved.",
                      after: (custom) => {
                        const saved = custom.find((npc) => npc.id === savedId);
                        if (!saved) return;
                        setSelectedTemplate(undefined);
                        setSelectedId(saved.id);
                        setDraft({ key: saved.id, value: npcDraft(saved, definition) });
                      }
                    }
                  );
                }}
              >
                <Save size={14} /> {dirty || template ? "Save changes" : "Saved"}
              </button>
            </header>

            <div className="rc-statblock">
              {definition.fields.map((field) => {
                const held = value.statblock[field.key] ?? "";
                const setField = (next: string) => edit({ statblock: { ...value.statblock, [field.key]: next } });
                // The field the system names as what a creature attacks with is
                // filled from the room's weapons, so the creature carries one on
                // the terms the catalogue states rather than on a line of text
                // that has to be read back. Every other field stays free text.
                if (system.id === "outgunned" && field.key === "portrait")
                  return <NpcPortraitPicker key={field.key} value={held} onChange={setField} />;
                if (system.id === "outgunned" && ["attack", "defense"].includes(field.key))
                  return <NpcDifficultyPicker key={field.key} label={field.label} value={held} onChange={setField} />;
                const armoury = definition.weaponKeys?.includes(field.key) && weapons.length > 0;
                const chosen =
                  !typingAttack[field.key] && weapons.some((weapon) => weapon.label === held) ? held : CUSTOM;
                return (
                  <label key={field.key} className={armoury ? "rc-statblock-weapon" : undefined}>
                    <span>{field.label}</span>
                    {armoury && (
                      <select
                        value={chosen}
                        aria-label={`${field.label} from the room’s weapons`}
                        onChange={(event) => {
                          setTypingAttack((current) => ({
                            ...current,
                            [field.key]: event.target.value === CUSTOM
                          }));
                          if (event.target.value !== CUSTOM) setField(event.target.value);
                        }}
                      >
                        <option value={CUSTOM}>Custom…</option>
                        {weapons.map((weapon) => (
                          <option key={weapon.id} value={weapon.label}>
                            {weapon.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {(!armoury || chosen === CUSTOM) && (
                      <input
                        value={held}
                        aria-label={armoury ? `${field.label}, typed in` : undefined}
                        inputMode={field.kind === "number" ? "numeric" : "text"}
                        onChange={(event) => setField(event.target.value)}
                      />
                    )}
                  </label>
                );
              })}
            </div>

            {selected && roomTags.enabled && (
              <TagField
                tags={roomTags.tagsOn("npc", selected.id)}
                vocabulary={roomTags.vocabulary}
                canEdit
                label="Tags"
                of={selected.name}
                hint="Faction, location, whatever you look them up by"
                onChange={(next) => roomTags.save("npc", selected.id, next)}
              />
            )}

            {selected &&
              (() => {
                const reveal = npcRevealCopy(selected.revealed);
                return (
                  <section className="rc-npc-reveal" aria-label="Player visibility">
                    <div>
                      <strong>{reveal.state}</strong>
                      <span>{reveal.detail}</span>
                    </div>
                    <button
                      type="button"
                      className={`rc-visibility${selected.revealed ? "" : " hidden"}`}
                      aria-pressed={selected.revealed}
                      disabled={Boolean(busy)}
                      title={`${reveal.action}: ${selected.name}`}
                      onClick={() =>
                        void act(
                          selected.revealed ? "Hiding from players…" : "Revealing to players…",
                          () =>
                            api(`/api/rooms/${roomId}/npcs/${selected.id}/reveal`, {
                              method: "POST",
                              body: JSON.stringify({ revealed: !selected.revealed })
                            }),
                          { success: selected.revealed ? "Hidden from players." : "Revealed to players." }
                        )
                      }
                    >
                      {selected.revealed ? <Eye size={14} /> : <EyeOff size={14} />}
                      {reveal.action}
                    </button>
                  </section>
                );
              })()}

            <label className="rc-notes">
              <span>Notes</span>
              <textarea rows={14} value={value.notes} onChange={(event) => edit({ notes: event.target.value })} />
            </label>

            <footer className="rc-npc-actions">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  act("Duplicating…", async () => {
                    const result = await api<{ npc: { id: number } }>(
                      `/api/rooms/${roomId}/npcs/${selected ? `${selected.id}/clone` : "from-catalog"}`,
                      {
                        method: "POST",
                        body: template ? JSON.stringify({ id: template.id, name: template.name }) : undefined
                      }
                    );
                    setSelectedTemplate(undefined);
                    setSelectedId(result.npc.id);
                  })
                }
              >
                <CopyPlus size={14} /> Duplicate here
              </button>
              {selected && copyTargets.length > 0 && (
                <span className="rc-copy-to">
                  <select value={copyTarget} onChange={(event) => setCopyTarget(event.target.value)}>
                    <option value="">Copy to another room…</option>
                    {copyTargets.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!copyTarget || Boolean(busy)}
                    onClick={() => {
                      const target = copyTargets.find((entry) => String(entry.id) === copyTarget);
                      act(
                        "Copying…",
                        () =>
                          api(`/api/rooms/${roomId}/npcs/${selected.id}/copy-to`, {
                            method: "POST",
                            body: JSON.stringify({ roomId: Number(copyTarget) })
                          }),
                        { success: `Copied ${selected.name} to ${target?.name ?? "that room"}.` }
                      );
                    }}
                  >
                    <Copy size={14} /> Copy
                  </button>
                </span>
              )}
              {selected &&
                (confirmingDelete ? (
                  <>
                    <button
                      type="button"
                      className="rc-danger"
                      onClick={() =>
                        act(`Deleting ${selected.name}…`, async () => {
                          await api(`/api/rooms/${roomId}/npcs/${selected.id}`, { method: "DELETE" });
                          setSelectedId(undefined);
                        })
                      }
                    >
                      <Trash2 size={14} /> {selected.catalogKey ? "Reset" : "Delete"} {selected.name}
                    </button>
                    <button type="button" onClick={() => setConfirmingDelete(false)}>
                      Keep it
                    </button>
                  </>
                ) : (
                  <button type="button" className="rc-danger" onClick={() => setConfirmingDelete(true)}>
                    <Trash2 size={14} /> {selected.catalogKey ? "Reset template" : "Delete"}
                  </button>
                ))}
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
