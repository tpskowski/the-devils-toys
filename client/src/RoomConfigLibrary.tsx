import { useDialogEscape } from "./useDialogEscape";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  Map as MapIcon,
  Radio,
  Trash2,
  X
} from "lucide-react";
import { tagsMatch, type MediaAsset } from "@devils-toys/shared";
import { api, ApiError } from "./api";
import { useRoomTags } from "./room-tags";
import { TagField } from "./TagField";
import { isMarkdownAsset } from "./MediaContent";
import { mediaKindLabel, mediaLabel } from "./media-label";

type LibraryCategory = "map" | "scene" | "reference";
type Filter = "all" | LibraryCategory | "orphans";
type SortKey = "name" | "kind" | "tags" | "size" | "visible" | "inUse";
type SortDirection = "ascending" | "descending";

interface LibraryPayload {
  map: MediaAsset | null;
  scene: MediaAsset | null;
  library: LibraryAsset[];
}

type LibraryAsset = MediaAsset & { notationCount: number };

interface PendingRefile {
  ids: number[];
  category: LibraryCategory;
  notationCount: number;
  names: string[];
}

interface WikiPageChoice {
  slug: string;
  title: string;
  mapMediaId: number | null;
}

const categories: LibraryCategory[] = ["map", "scene", "reference"];
const libraryCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * An asset nothing is using: a reference the room has never revealed, or an
 * image filed as a Map or a Scene that has never been the active one. Worked out
 * here rather than asked of the server, because everything it needs is already
 * in the payload the table is drawn from.
 */
function isOrphan(asset: MediaAsset, payload: LibraryPayload) {
  if (asset.kind === "reference") return !asset.visible;
  if (asset.kind === "map") return payload.map?.id !== asset.id;
  return payload.scene?.id !== asset.id;
}

function activeLabel(asset: MediaAsset, payload: LibraryPayload) {
  if (payload.map?.id === asset.id) return "Active map";
  if (payload.scene?.id === asset.id) return "Active scene";
  return "Unused";
}

export function RoomConfigLibrary({ roomId, revision }: { roomId: number; revision: number }) {
  const escapeRef = useDialogEscape(() => setPendingRefile(undefined));
  const [payload, setPayload] = useState<LibraryPayload>();
  const [wikiPages, setWikiPages] = useState<WikiPageChoice[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: "name",
    direction: "ascending"
  });
  const [selection, setSelection] = useState<number[]>([]);
  const [renaming, setRenaming] = useState<number>();
  const [renameValue, setRenameValue] = useState("");
  const [uploadAs, setUploadAs] = useState<LibraryCategory>("scene");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [pendingRefile, setPendingRefile] = useState<PendingRefile>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  // Nothing is drawn for a room whose system does not offer tags, which is why
  // the column appears and disappears with the rule rather than sitting empty.
  const roomTags = useRoomTags(roomId, revision);

  const load = useCallback(async () => {
    const [media, wiki] = await Promise.all([
      api<LibraryPayload>(`/api/rooms/${roomId}/media`),
      api<{ pages: WikiPageChoice[] }>(`/api/rooms/${roomId}/wiki`).catch(() => ({ pages: [] }))
    ]);
    setPayload(media);
    setWikiPages(wiki.pages);
  }, [roomId]);

  useEffect(() => {
    load().catch((cause) => setError((cause as Error).message));
  }, [load, revision]);

  const shown = useMemo(() => {
    if (!payload) return [];
    const needle = query.trim().toLocaleLowerCase();
    const filtered = payload.library.filter((asset) => {
      if (filter === "orphans" ? !isOrphan(asset, payload) : filter !== "all" && asset.kind !== filter) return false;
      if (!needle) return true;
      // The search box the panel already has finds by tag too, rather than the
      // library gaining a second box beside the first.
      if (tagsMatch(roomTags.tagsOn("scene", asset.id), needle)) return true;
      return `${mediaLabel(asset)} ${asset.filename} ${asset.kind}`.toLocaleLowerCase().includes(needle);
    });

    const value = (asset: LibraryAsset): string | number => {
      switch (sort.key) {
        case "name":
          return `${mediaLabel(asset)} ${asset.filename}`;
        case "kind":
          return mediaKindLabel(asset.kind);
        case "tags":
          return roomTags.tagsOn("scene", asset.id).join(" ");
        case "size":
          return asset.size;
        case "visible":
          return Number(asset.visible);
        case "inUse":
          return activeLabel(asset, payload);
      }
    };

    return filtered.sort((left, right) => {
      const leftValue = value(left);
      const rightValue = value(right);
      const compared =
        typeof leftValue === "number" && typeof rightValue === "number"
          ? leftValue - rightValue
          : libraryCollator.compare(String(leftValue), String(rightValue));
      if (compared !== 0) return sort.direction === "ascending" ? compared : -compared;
      const byName = libraryCollator.compare(mediaLabel(left), mediaLabel(right));
      return byName || left.id - right.id;
    });
  }, [payload, filter, query, roomTags, sort]);

  function sortBy(key: SortKey) {
    setSort((current) => ({
      key,
      direction: current.key === key && current.direction === "ascending" ? "descending" : "ascending"
    }));
  }

  function sortHeader(key: SortKey, label: string, content?: ReactNode) {
    const active = sort.key === key;
    return (
      <th scope="col" aria-sort={active ? sort.direction : "none"}>
        <button type="button" className="rc-sort" onClick={() => sortBy(key)} aria-label={`Sort by ${label}`}>
          {content ?? label}
          {active ? (
            sort.direction === "ascending" ? (
              <ArrowUp size={12} aria-hidden="true" />
            ) : (
              <ArrowDown size={12} aria-hidden="true" />
            )
          ) : (
            <ArrowUpDown size={12} aria-hidden="true" />
          )}
        </button>
      </th>
    );
  }

  // A selection survives a refresh only where the asset did, so acting on it
  // can never reach something that has since been deleted elsewhere.
  useEffect(() => {
    if (!payload) return;
    const present = new Set(payload.library.map((asset) => asset.id));
    setSelection((current) => current.filter((id) => present.has(id)));
  }, [payload]);

  const selected = selection.filter((id) => shown.some((asset) => asset.id === id));
  const allShownSelected = shown.length > 0 && shown.every((asset) => selection.includes(asset.id));

  async function act(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setError("");
    try {
      await action();
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  const bulk = (body: Record<string, unknown>) =>
    api(`/api/rooms/${roomId}/media/bulk`, { method: "PATCH", body: JSON.stringify({ ids: selected, ...body }) });

  async function refile(ids: number[], category: LibraryCategory, discardMapNotations = false) {
    if (!payload) return;
    const assets = payload.library.filter((asset) => ids.includes(asset.id) && asset.kind !== category);
    if (!assets.length) return;
    const mapsWithNotation = assets.filter((asset) => asset.kind === "map" && asset.notationCount > 0);
    const knownNotationCount = mapsWithNotation.reduce((total, asset) => total + asset.notationCount, 0);
    if (!discardMapNotations && knownNotationCount) {
      setPendingRefile({
        ids,
        category,
        notationCount: knownNotationCount,
        names: mapsWithNotation.map(mediaLabel)
      });
      return;
    }

    setBusy("Refiling…");
    setError("");
    try {
      await api(`/api/rooms/${roomId}/media/bulk`, {
        method: "PATCH",
        body: JSON.stringify({ ids, category, discardMapNotations })
      });
      setPendingRefile(undefined);
      await load();
    } catch (cause) {
      const conflict =
        cause instanceof ApiError && cause.payload && typeof cause.payload === "object" ? cause.payload : {};
      if (
        cause instanceof ApiError &&
        cause.status === 409 &&
        "code" in conflict &&
        conflict.code === "MAP_NOTATIONS_EXIST"
      ) {
        const mediaIds = "mediaIds" in conflict && Array.isArray(conflict.mediaIds) ? conflict.mediaIds : ids;
        const notationCount =
          "notationCount" in conflict && typeof conflict.notationCount === "number" ? conflict.notationCount : 1;
        setPendingRefile({
          ids,
          category,
          notationCount,
          names: payload.library.filter((asset) => mediaIds.includes(asset.id)).map(mediaLabel)
        });
      } else {
        setError((cause as Error).message);
      }
    } finally {
      setBusy("");
    }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (!files.length) return;
    await act(`Uploading ${files.length} file${files.length === 1 ? "" : "s"}…`, async () => {
      for (const file of files) {
        const form = new FormData();
        form.append("file", file);
        form.append("kind", uploadAs);
        await api(`/api/rooms/${roomId}/media`, { method: "POST", body: form });
      }
    });
  }

  async function saveName(asset: MediaAsset) {
    const next = renameValue.trim();
    setRenaming(undefined);
    if (next === (asset.displayName ?? "")) return;
    await act("Renaming…", () =>
      api(`/api/rooms/${roomId}/media/${asset.id}`, {
        method: "PATCH",
        body: JSON.stringify({ displayName: next || null })
      })
    );
  }

  async function bindLegend(asset: MediaAsset, slug: string | null) {
    await act(slug ? "Binding legend…" : "Removing legend…", () =>
      api(`/api/rooms/${roomId}/maps/${asset.id}/legend`, {
        method: "POST",
        body: JSON.stringify({ slug })
      })
    );
  }

  async function writeLegend(asset: MediaAsset) {
    await act("Creating legend…", () =>
      api(`/api/rooms/${roomId}/wiki/pages`, {
        method: "POST",
        body: JSON.stringify({ title: `${mediaLabel(asset)} legend`.slice(0, 160), markdown: "", mapMediaId: asset.id })
      })
    );
  }

  if (!payload) return <p className="room-config-muted">{error || "Loading the library…"}</p>;

  const orphans = payload.library.filter((asset) => isOrphan(asset, payload)).length;

  return (
    <div className="rc-library">
      <div className="rc-toolbar">
        <div className="rc-filters" role="group" aria-label="Filter the library">
          {(["all", ...categories, "orphans"] as Filter[]).map((option) => (
            <button
              key={option}
              type="button"
              className={filter === option ? "is-current" : ""}
              onClick={() => setFilter(option)}
            >
              {option === "all"
                ? `All (${payload.library.length})`
                : option === "orphans"
                  ? `Unused (${orphans})`
                  : `${mediaKindLabel(option)}s (${payload.library.filter((asset) => asset.kind === option).length})`}
            </button>
          ))}
        </div>
        <input
          className="rc-search"
          value={query}
          placeholder={roomTags.enabled ? "Search names, files, and tags" : "Search names and files"}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="rc-upload">
          <select value={uploadAs} onChange={(event) => setUploadAs(event.target.value as LibraryCategory)}>
            {categories.map((category) => (
              <option key={category} value={category}>
                Upload as {mediaKindLabel(category)}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => fileInput.current?.click()} disabled={Boolean(busy)}>
            <FileUp size={15} /> Add files
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept={
              uploadAs === "reference" ? "image/png,image/jpeg,image/webp,.md" : "image/png,image/jpeg,image/webp"
            }
            onChange={upload}
          />
        </div>
      </div>

      {error && <p className="room-config-error">{error}</p>}
      {busy && <p className="room-config-muted">{busy}</p>}

      {selected.length > 0 && (
        <div className="rc-bulk">
          <span>
            {selected.length} selected
            {confirmingDelete && " — deleting these cannot be undone"}
          </span>
          {confirmingDelete ? (
            <>
              <button
                type="button"
                className="rc-danger"
                onClick={() =>
                  act(`Deleting ${selected.length}…`, async () => {
                    await api(`/api/rooms/${roomId}/media/bulk-delete`, {
                      method: "POST",
                      body: JSON.stringify({ ids: selected })
                    });
                    setConfirmingDelete(false);
                    setSelection([]);
                  })
                }
              >
                <Trash2 size={14} /> Delete {selected.length}
              </button>
              <button type="button" onClick={() => setConfirmingDelete(false)}>
                Keep them
              </button>
            </>
          ) : (
            <>
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => refile(selected, category)}
                  disabled={Boolean(busy)}
                >
                  File as {mediaKindLabel(category)}
                </button>
              ))}
              <button type="button" onClick={() => act("Showing…", () => bulk({ visible: true }))}>
                <Eye size={14} /> Show
              </button>
              <button type="button" onClick={() => act("Hiding…", () => bulk({ visible: false }))}>
                <EyeOff size={14} /> Hide
              </button>
              <button type="button" className="rc-danger" onClick={() => setConfirmingDelete(true)}>
                <Trash2 size={14} /> Delete
              </button>
            </>
          )}
        </div>
      )}

      <div className="rc-table-wrap">
        <table className="rc-table">
          <thead>
            <tr>
              <th scope="col" className="rc-check">
                <input
                  type="checkbox"
                  checked={allShownSelected}
                  aria-label="Select everything shown"
                  onChange={() => setSelection(allShownSelected ? [] : shown.map((asset) => asset.id))}
                />
              </th>
              {sortHeader("name", "name")}
              {sortHeader("kind", "filed as", "Filed as")}
              {roomTags.enabled && sortHeader("tags", "tags")}
              {sortHeader("size", "size")}
              {sortHeader("visible", "visibility", "Visible")}
              {sortHeader("inUse", "use status", "In use")}
              <th scope="col" className="rc-actions-column">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((asset) => {
              const useStatus = activeLabel(asset, payload);
              const active = useStatus !== "Unused";
              const legend = asset.kind === "map" ? wikiPages.find((page) => page.mapMediaId === asset.id) : undefined;
              const legendChoices =
                asset.kind === "map"
                  ? wikiPages.filter((page) => page.mapMediaId === null || page.mapMediaId === asset.id)
                  : [];
              return (
                <tr key={asset.id} className={selection.includes(asset.id) ? "is-selected" : ""}>
                  <td className="rc-check">
                    <input
                      type="checkbox"
                      checked={selection.includes(asset.id)}
                      aria-label={`Select ${mediaLabel(asset)}`}
                      onChange={() =>
                        setSelection((current) =>
                          current.includes(asset.id) ? current.filter((id) => id !== asset.id) : [...current, asset.id]
                        )
                      }
                    />
                  </td>
                  <td>
                    <div className="rc-media-name-cell">
                      {isMarkdownAsset(asset) ? (
                        <span className="rc-library-thumbnail is-document" aria-hidden="true">
                          <FileText size={20} />
                        </span>
                      ) : (
                        <a
                          className="rc-library-thumbnail"
                          href={asset.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open ${mediaLabel(asset)}`}
                          title={`Open ${mediaLabel(asset)}`}
                        >
                          <img src={asset.thumbnailUrl ?? asset.url} alt="" loading="lazy" decoding="async" />
                        </a>
                      )}
                      <div className="rc-media-name-copy">
                        {renaming === asset.id ? (
                          <input
                            autoFocus
                            className="rc-rename"
                            value={renameValue}
                            onChange={(event) => setRenameValue(event.target.value)}
                            onBlur={() => saveName(asset)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") saveName(asset);
                              if (event.key === "Escape") {
                                event.preventDefault();
                                setRenaming(undefined);
                              }
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className="rc-name"
                            title="Rename"
                            onClick={() => {
                              setRenaming(asset.id);
                              setRenameValue(asset.displayName ?? "");
                            }}
                          >
                            <span>{mediaLabel(asset)}</span>
                          </button>
                        )}
                        <small>{asset.filename}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <select
                      className="rc-kind-select"
                      value={asset.kind}
                      aria-label={`File ${mediaLabel(asset)} as`}
                      disabled={Boolean(busy)}
                      onChange={(event) => refile([asset.id], event.target.value as LibraryCategory)}
                    >
                      {categories.map((category) => (
                        <option
                          key={category}
                          value={category}
                          disabled={isMarkdownAsset(asset) && category !== "reference"}
                        >
                          {mediaKindLabel(category)}
                        </option>
                      ))}
                    </select>
                    {asset.notationCount > 0 && (
                      <small className="rc-notation-count">
                        {asset.notationCount} notation{asset.notationCount === 1 ? "" : "s"}
                      </small>
                    )}
                  </td>
                  {roomTags.enabled && (
                    <td>
                      <TagField
                        tags={roomTags.tagsOn("scene", asset.id)}
                        vocabulary={roomTags.vocabulary}
                        canEdit
                        of={mediaLabel(asset)}
                        onChange={(next) => roomTags.save("scene", asset.id, next)}
                      />
                    </td>
                  )}
                  <td>{formatSize(asset.size)}</td>
                  <td>
                    <button
                      type="button"
                      className={`rc-eye${asset.visible ? " is-open" : ""}`}
                      aria-pressed={asset.visible}
                      disabled={Boolean(busy)}
                      title={
                        asset.visible
                          ? `Hide ${mediaLabel(asset)} from the room`
                          : `Show ${mediaLabel(asset)} to the room`
                      }
                      aria-label={
                        asset.visible
                          ? `Hide ${mediaLabel(asset)} from the room`
                          : `Show ${mediaLabel(asset)} to the room`
                      }
                      onClick={() =>
                        act(asset.visible ? "Hiding…" : "Showing…", () =>
                          api(`/api/rooms/${roomId}/media/${asset.id}/visibility`, {
                            method: "PATCH",
                            body: JSON.stringify({ visible: !asset.visible })
                          })
                        )
                      }
                    >
                      {asset.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                    </button>
                  </td>
                  <td className={active ? "" : "room-config-muted"}>{useStatus}</td>
                  <td className="rc-actions-column">
                    {asset.kind === "map" ? (
                      <div className="rc-map-actions">
                        <button
                          type="button"
                          title={`Make this the room's ${asset.kind}`}
                          disabled={Boolean(active) || Boolean(busy)}
                          onClick={() =>
                            act("Setting…", () =>
                              api(`/api/rooms/${roomId}/${asset.kind}`, {
                                method: "PATCH",
                                body: JSON.stringify({ mediaId: asset.id })
                              })
                            )
                          }
                        >
                          <MapIcon size={14} /> Make active
                        </button>
                        <label className="rc-map-legend">
                          <span>Legend</span>
                          <select
                            value={legend?.slug ?? ""}
                            disabled={Boolean(busy)}
                            onChange={(event) => void bindLegend(asset, event.target.value || null)}
                            aria-label={`Legend for ${mediaLabel(asset)}`}
                          >
                            <option value="">None</option>
                            {legendChoices.map((page) => (
                              <option key={page.slug} value={page.slug}>
                                {page.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!legend && (
                          <button type="button" disabled={Boolean(busy)} onClick={() => void writeLegend(asset)}>
                            <BookOpen size={14} /> Write one
                          </button>
                        )}
                      </div>
                    ) : asset.kind !== "reference" ? (
                      <button
                        type="button"
                        title={`Make this the room's ${asset.kind}`}
                        disabled={Boolean(active) || Boolean(busy)}
                        onClick={() =>
                          act("Setting…", () =>
                            api(`/api/rooms/${roomId}/${asset.kind}`, {
                              method: "PATCH",
                              body: JSON.stringify({ mediaId: asset.id })
                            })
                          )
                        }
                      >
                        <MapIcon size={14} /> Make active
                      </button>
                    ) : (
                      <button
                        type="button"
                        title="Reveal this reference to the room"
                        disabled={asset.visible || Boolean(busy)}
                        onClick={() =>
                          act("Revealing…", () =>
                            api(`/api/rooms/${roomId}/references/${asset.id}/reveal`, { method: "POST" })
                          )
                        }
                      >
                        <Radio size={14} /> Reveal
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="room-config-muted rc-empty">
            {payload.library.length === 0 ? "Nothing in the library yet." : "Nothing matches that."}
          </p>
        )}
      </div>

      {pendingRefile && (
        <div
          ref={escapeRef}
          className="modal-scrim"
          role="presentation"
          onMouseDown={(event) => event.target === event.currentTarget && setPendingRefile(undefined)}
        >
          <section
            className="modal rc-notation-warning"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notation-warning-title"
          >
            <header>
              <p className="eyebrow">Change media type</p>
              <h2 id="notation-warning-title">Delete map notation?</h2>
              <button type="button" onClick={() => setPendingRefile(undefined)} aria-label="Cancel type change">
                <X />
              </button>
            </header>
            <div className="rc-notation-warning-body">
              <AlertTriangle aria-hidden="true" />
              <div>
                <p>
                  Changing {pendingRefile.names.length === 1 ? "this map" : "these maps"} to a{" "}
                  {mediaKindLabel(pendingRefile.category)} will permanently delete {pendingRefile.notationCount}{" "}
                  notation{pendingRefile.notationCount === 1 ? "" : "s"}.
                </p>
                {pendingRefile.names.length > 0 && <small>{pendingRefile.names.join(", ")}</small>}
              </div>
            </div>
            <footer className="rc-notation-warning-actions">
              <button type="button" onClick={() => setPendingRefile(undefined)}>
                Keep as {pendingRefile.names.length === 1 ? "Map" : "Maps"}
              </button>
              <button
                type="button"
                className="rc-confirm-destructive"
                disabled={Boolean(busy)}
                onClick={() => refile(pendingRefile.ids, pendingRefile.category, true)}
              >
                <Trash2 size={14} /> Delete notation and change type
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
