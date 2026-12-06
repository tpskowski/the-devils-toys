import { useDialogEscape } from "./useDialogEscape";
import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Plus, Save, Search, Trash2, X } from "lucide-react";
import { tagsMatch, type NpcStatblockDefinition } from "@devils-toys/shared";
import {
  NpcDifficultyPicker,
  NpcPortraitPicker,
  npcDraft,
  npcDraftBody,
  type CatalogNpc,
  type NpcDraft
} from "./NpcEditForm";
import { api } from "./api";
import { useRoomTags } from "./room-tags";
import { TagChips, TagField } from "./TagField";
import { npcRevealCopy } from "./npc-visibility";

interface CustomNpc {
  id: number;
  name: string;
  notes: string;
  revealed: boolean;
  statblock: Record<string, string | number>;
  catalogKey: string | null;
  updatedAt: string;
}

export function NpcModal({ roomId, revision, onClose }: { roomId: number; revision: number; onClose: () => void }) {
  const escapeRef = useDialogEscape(onClose);
  const [catalog, setCatalog] = useState<CatalogNpc[]>([]);
  const [definition, setDefinition] = useState<NpcStatblockDefinition>();
  const [portraits, setPortraits] = useState(false);
  const [draft, setDraft] = useState<{ key: string; value: NpcDraft }>();
  const [saving, setSaving] = useState(false);
  const [custom, setCustom] = useState<CustomNpc[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>();
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const roomTags = useRoomTags(roomId, revision);

  async function load(preferred?: string) {
    const result = await api<{
      catalog: CatalogNpc[];
      custom: CustomNpc[];
      definition: NpcStatblockDefinition;
      portraits: boolean;
    }>(`/api/rooms/${roomId}/npcs`);
    setCatalog(result.catalog);
    setCustom(result.custom);
    setDefinition(result.definition);
    setPortraits(result.portraits);
    setSelected((current) => {
      if (preferred) return preferred;
      if (result.custom.some((npc) => `custom:${npc.id}` === current)) return current;
      if (result.catalog.some((npc) => npc.catalogKey === current)) return current;
      const customized = result.custom.find((npc) => npc.catalogKey === current);
      if (customized) return `custom:${customized.id}`;
      if (result.catalog[0]) return result.catalog[0].catalogKey;
      return result.custom[0] ? `custom:${result.custom[0].id}` : undefined;
    });
    return result.custom;
  }
  useEffect(() => {
    load().catch((cause: Error) => setError(cause.message));
  }, [roomId, revision]);

  const items = [
    ...catalog.map((npc) => ({
      key: npc.catalogKey,
      name: npc.name,
      kind: "Template",
      tags: [] as string[]
    })),
    ...custom.map((npc) => ({
      key: `custom:${npc.id}`,
      name: npc.name,
      kind: npc.catalogKey ? "Template" : "Custom",
      tags: roomTags.tagsOn("npc", npc.id)
    }))
    // The search box the panel already has finds by tag as well as by name,
    // rather than the cast gaining a second box beside the first.
  ].filter((npc) => npc.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()) || tagsMatch(npc.tags, query));
  const template = catalog.find((npc) => npc.catalogKey === selected);
  const customNpc = selected?.startsWith("custom:") ? custom.find((npc) => `custom:${npc.id}` === selected) : undefined;
  const source = customNpc ?? (template && { ...template, notes: template.markdown });
  const initial = source && definition ? npcDraft(source, definition) : undefined;
  const value = draft?.key === selected ? (draft?.value ?? initial) : initial;
  const edit = (changes: Partial<NpcDraft>) => {
    if (value && selected) setDraft({ key: selected, value: { ...value, ...changes } });
  };

  async function create(event: FormEvent) {
    event.preventDefault();
    try {
      const result = await api<{ npc: CustomNpc }>(`/api/rooms/${roomId}/npcs`, {
        method: "POST",
        body: JSON.stringify({ name: name || "New NPC", notes })
      });
      setName("");
      setNotes("");
      await load(`custom:${result.npc.id}`);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function save() {
    if (!definition || !value || !source || saving) return;
    setSaving(true);
    setError("");
    try {
      const body = JSON.stringify(npcDraftBody(value, definition));
      if (template) {
        const result = await api<{ npc: { id: number } }>(
          `/api/rooms/${roomId}/npcs/catalog/${encodeURIComponent(template.catalogKey)}`,
          { method: "PUT", body }
        );
        await load(`custom:${result.npc.id}`);
      } else {
        await api(`/api/rooms/${roomId}/npcs/${customNpc!.id}`, { method: "PATCH", body });
        await load();
      }
      setDraft(undefined);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function setRevealed(npc: CustomNpc, revealed: boolean) {
    setError("");
    try {
      await api(`/api/rooms/${roomId}/npcs/${npc.id}/reveal`, {
        method: "POST",
        body: JSON.stringify({ revealed })
      });
      await load(selected);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  return (
    <div
      ref={escapeRef}
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal modal-wide npc-modal"
        role="dialog"
        aria-modal="true"
        aria-label="NPC and monster catalog"
      >
        <header>
          <h2>NPCs &amp; monsters</h2>
          <button onClick={onClose} aria-label="Close">
            <X />
          </button>
        </header>
        <form className="npc-create" inert={saving} onSubmit={create}>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Custom NPC name"
            maxLength={100}
          />
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Quick notes"
            maxLength={10000}
          />
          <button className="primary-button">
            <Plus /> Add
          </button>
        </form>
        {error && <p className="form-error npc-error">{error}</p>}
        <div className="npc-workspace" inert={saving} aria-busy={saving}>
          <aside>
            <label>
              <Search />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search catalog…" />
            </label>
            {items.map((npc) => (
              <button
                key={npc.key}
                className={selected === npc.key ? "active" : ""}
                onClick={() => {
                  if (npc.key !== selected) setDraft(undefined);
                  setSelected(npc.key);
                }}
              >
                <strong>{npc.name}</strong>
                <small>{npc.kind}</small>
                {roomTags.enabled && <TagChips tags={npc.tags} />}
              </button>
            ))}
          </aside>
          <div className="npc-detail">
            {value && definition && (
              <>
                <input
                  aria-label="NPC name"
                  value={value.name}
                  maxLength={100}
                  onChange={(event) => edit({ name: event.target.value })}
                />
                <div className="rc-statblock" key={selected}>
                  {definition.fields.map((field) => {
                    const held = value.statblock[field.key] ?? "";
                    const change = (next: string) => edit({ statblock: { ...value.statblock, [field.key]: next } });
                    if (field.key === "portrait" && portraits)
                      return <NpcPortraitPicker key={field.key} value={held} onChange={change} />;
                    if (portraits && ["attack", "defense"].includes(field.key))
                      return <NpcDifficultyPicker key={field.key} label={field.label} value={held} onChange={change} />;
                    return (
                      <label key={field.key}>
                        {field.label}
                        <input
                          value={held}
                          type={field.kind === "number" ? "number" : "text"}
                          onChange={(event) => change(event.target.value)}
                        />
                      </label>
                    );
                  })}
                </div>
                <textarea
                  aria-label="Notes"
                  value={value.notes}
                  maxLength={10000}
                  onChange={(event) => edit({ notes: event.target.value })}
                  placeholder="Stats, motives, abilities, and notes…"
                />
                {customNpc && roomTags.enabled && (
                  <TagField
                    tags={roomTags.tagsOn("npc", customNpc.id)}
                    vocabulary={roomTags.vocabulary}
                    canEdit
                    label="Tags"
                    of={customNpc.name}
                    hint="Faction, location, whatever you look them up by"
                    onChange={(next) => roomTags.save("npc", customNpc.id, next)}
                  />
                )}
                {customNpc &&
                  (() => {
                    const reveal = npcRevealCopy(customNpc.revealed);
                    return (
                      <section className={`npc-reveal${customNpc.revealed ? "" : " hidden"}`}>
                        <div>
                          <strong>{reveal.state}</strong>
                          <small>{reveal.detail}</small>
                        </div>
                        <button
                          type="button"
                          aria-pressed={customNpc.revealed}
                          onClick={() => void setRevealed(customNpc, !customNpc.revealed)}
                        >
                          {customNpc.revealed ? <EyeOff /> : <Eye />}
                          {reveal.action}
                        </button>
                      </section>
                    );
                  })()}
                <div className="npc-actions">
                  <button
                    type="button"
                    onClick={save}
                    disabled={saving || !value.name.trim() || JSON.stringify(value) === JSON.stringify(initial)}
                  >
                    <Save /> Save changes
                  </button>
                  {customNpc && (
                    <button
                      type="button"
                      className="danger-text"
                      onClick={async () => {
                        if (
                          !confirm(
                            customNpc.catalogKey
                              ? `Reset ${customNpc.name} to the system defaults?`
                              : `Delete ${customNpc.name}?`
                          )
                        )
                          return;
                        await api(`/api/rooms/${roomId}/npcs/${customNpc.id}`, { method: "DELETE" });
                        await load();
                      }}
                    >
                      <Trash2 /> {customNpc.catalogKey ? "Reset template" : "Delete"}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
