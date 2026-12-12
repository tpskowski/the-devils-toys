import { useRef, useState, type ChangeEvent } from "react";
import { Download, FileUp, TriangleAlert } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "./api";

/**
 * Importing a prepared campaign into this room, and writing this room back out
 * as one.
 *
 * Two steps, deliberately. The upload is staged and read, and what comes back
 * says what confirming it would land; nothing is written until the GM says so.
 * The panel's whole job is to make that first answer readable — counts, the
 * megabytes against what is left, and every warning the reader raised — so that
 * pressing the button is a decision rather than a hope.
 */

type ConflictPolicy = "skip" | "replace" | "add";

interface KindCount {
  kind: string;
  new: number;
  conflict: number;
  preserved?: number;
}

interface Part {
  id: string;
  kind: string;
  label: string;
}

interface Preview {
  parts: Part[];
  required?: Part[];
  assetProfileError?: string;
  rules?: {
    base: string;
    books: string[];
    resolutions: Record<string, string>;
    modes: Record<string, string>;
    additions: string[];
    error?: string;
  };
  token: string;
  campaign: { campaignId: string; name: string; version: string; system: string };
  systemMatch: "exact" | "agnostic";
  overview: string;
  bytes: { incoming: number; byPolicy?: Record<ConflictPolicy, number>; remaining: number };
  kinds: KindCount[];
  wiki?: { pages: number; folders: number };
  calendar: boolean;
  previous?: { name: string; version: string; importedAt: string };
  guessed: string[];
  warnings: string[];
}

interface Tally {
  added: number;
  replaced: number;
  skipped: number;
  unchanged: number;
}

interface ImportResult {
  campaign: string;
  media: Tally;
  playlists: Tally;
  characters: Tally;
  npcs: Tally;
  encounters: Tally;
  tables: Tally;
  items: Tally;
  group: Tally;
  wiki: Tally;
  wikiFoldersAdded: number;
  room: string[];
  bytes: number;
  skipped: string[];
}

const KIND_LABELS: Record<string, string> = {
  maps: "Maps",
  scenes: "Scenes",
  references: "References",
  audio: "Music",
  playlists: "Playlists",
  characters: "Player characters",
  npcs: "NPCs",
  encounters: "Encounters",
  tables: "Table sets",
  items: "Items",
  hirelings: "Hirelings",
  assets: "Group assets",
  obligations: "Obligations",
  wiki: "Wiki",
  settings: "Room settings"
};

function PartPicker({
  parts,
  selected,
  onChange
}: {
  parts: Part[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const groups = new Map<string, Part[]>();
  for (const part of parts) {
    if (!groups.has(part.kind)) groups.set(part.kind, []);
    groups.get(part.kind)!.push(part);
  }
  function toggle(entries: Part[], checked: boolean) {
    const next = new Set(selected);
    for (const { id } of entries) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  }
  return (
    <div className="campaign-picker">
      <p className="campaign-lead">
        Choose categories or individual entries. You’ll review any linked content before importing.
      </p>
      {[...groups].map(([kind, entries]) => {
        const count = entries.filter((entry) => selected.has(entry.id)).length;
        const label = KIND_LABELS[kind] ?? kind;
        return (
          <div className="campaign-category" key={kind}>
            <input
              type="checkbox"
              aria-label={`All ${label}`}
              checked={count === entries.length}
              ref={(input) => {
                if (input) input.indeterminate = count > 0 && count < entries.length;
              }}
              onChange={(event) => toggle(entries, event.target.checked)}
            />
            <details open={kind === "settings" || entries.length === 1}>
              <summary>
                {label}{" "}
                <span>
                  {count} / {entries.length}
                </span>
              </summary>
              {entries.map((entry) => (
                <label key={entry.id}>
                  <input
                    type="checkbox"
                    checked={selected.has(entry.id)}
                    onChange={(event) => toggle([entry], event.target.checked)}
                  />
                  <span>
                    {entry.label}
                    {entry.id.includes("/") && entry.label !== entry.id && <small>{entry.id}</small>}
                  </span>
                </label>
              ))}
            </details>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The unit is chosen from the number as it will be **rounded**, not as it is.
 * An allowance a hundred bytes short of a gigabyte otherwise reads "1024.0 MB",
 * which is exactly the number a GM sees when their server is nearly empty.
 */
function formatSize(bytes: number) {
  for (const [suffix, size, digits] of [
    ["GB", 1024 ** 3, 2],
    ["MB", 1024 ** 2, 1],
    ["KB", 1024, 0]
  ] as const) {
    const value = bytes / size;
    if (Number(value.toFixed(digits)) >= 1) return `${value.toFixed(digits)} ${suffix}`;
  }
  return `${bytes} B`;
}

/** What actually happened, said in the order a GM would ask about it. */
function tallyLine(label: string, tally: Tally) {
  const parts = [
    tally.added && `${tally.added} added`,
    tally.replaced && `${tally.replaced} updated`,
    tally.unchanged && `${tally.unchanged} already here`,
    tally.skipped && `${tally.skipped} left alone`
  ].filter(Boolean);
  return parts.length ? `${label}: ${parts.join(", ")}.` : "";
}

export function RoomConfigCampaign({ roomId, onImported }: { roomId: number; onImported: () => void }) {
  const [bundle, setBundle] = useState<Preview>();
  const [review, setReview] = useState<Preview>();
  const [partial, setPartial] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const picking = partial && !review;
  const preview = review ?? bundle;
  const [result, setResult] = useState<ImportResult>();
  const [policy, setPolicy] = useState<ConflictPolicy>("skip");
  const [takeRoomSettings, setTakeRoomSettings] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const conflicts = (preview?.kinds ?? []).reduce((total, kind) => total + kind.conflict, 0);
  const hasPreserved = preview?.kinds.some((kind) => kind.preserved);
  const incoming = preview?.bytes.byPolicy?.[policy] ?? preview?.bytes.incoming ?? 0;
  const fits = !preview || incoming <= preview.bytes.remaining;

  async function stage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setResult(undefined);
    setSelected(new Set());
    setPartial(false);
    setReview(undefined);
    setPolicy("skip");
    setTakeRoomSettings(false);
    setBusy("Reading the campaign…");
    try {
      const body = new FormData();
      body.append("campaign", file);
      setBundle(await api<Preview>(`/api/rooms/${roomId}/campaign/stage`, { method: "POST", body }));
    } catch (cause) {
      setBundle(undefined);
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  function chooseMode(parts: boolean) {
    setPartial(parts);
    setReview(undefined);
    setError("");
    setPolicy("skip");
    setTakeRoomSettings(false);
  }

  async function reviewSelection() {
    if (!bundle || !selected.size) return;
    setBusy("Checking linked content…");
    setError("");
    try {
      setReview(
        await api<Preview>(`/api/rooms/${roomId}/campaign/${bundle.token}/review`, {
          method: "POST",
          body: JSON.stringify({ selection: [...selected] })
        })
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function confirm() {
    if (!preview || picking) return;
    setBusy("Importing…");
    setError("");
    try {
      const imported = await api<ImportResult>(`/api/rooms/${roomId}/campaign/${preview.token}/apply`, {
        method: "POST",
        body: JSON.stringify(partial ? { policy, selection: [...selected] } : { policy, takeRoomSettings })
      });
      setResult(imported);
      setBundle(undefined);
      setReview(undefined);
      onImported();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function discard() {
    if (!preview) return;
    const { token } = preview;
    setBundle(undefined);
    setReview(undefined);
    setError("");
    // The stage would be reaped on its own; letting go of it now is tidier and
    // costs one request nobody waits on.
    await api(`/api/rooms/${roomId}/campaign/${token}`, { method: "DELETE" }).catch(() => undefined);
  }

  return (
    <div data-theme-protected="" className="campaign-panel">
      {!preview && (
        <>
          <p className="campaign-lead">
            Choose a campaign ZIP to preview its contents. You can bring in everything or pick just the characters, maps
            or other material you need.
          </p>
          <div className="campaign-actions">
            <button type="button" disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>
              <FileUp size={16} aria-hidden /> Import
            </button>
            <a className="campaign-export" href={`/api/rooms/${roomId}/campaign/export`} download>
              <Download size={16} aria-hidden /> Export this room
            </a>
          </div>
          <input ref={fileInput} type="file" accept=".zip" hidden onChange={stage} />
        </>
      )}

      <p className="campaign-busy" role="status" aria-live="polite">
        {busy}
      </p>
      {!picking && (
        <p className="campaign-error" role="alert">
          {error}
        </p>
      )}

      {preview && (
        <div className="campaign-preview">
          <h4>
            {preview.campaign.name}
            {preview.campaign.version && <span className="campaign-version"> {preview.campaign.version}</span>}
          </h4>
          {preview.overview.trim() && (
            <details className="campaign-overview">
              <summary>What this campaign says about itself</summary>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.overview}</ReactMarkdown>
            </details>
          )}
          {preview.previous && (
            <p className="campaign-previous">
              This room last took {preview.previous.name}
              {preview.previous.version && ` ${preview.previous.version}`} on{" "}
              {new Date(preview.previous.importedAt).toLocaleDateString()}. Previously imported characters keep their
              current sheets.
            </p>
          )}

          <fieldset className="campaign-scope" disabled={Boolean(busy)}>
            <legend>What to import</legend>
            <label>
              <input type="radio" name="scope" checked={!partial} onChange={() => chooseMode(false)} /> Full bundle
            </label>
            <label>
              <input type="radio" name="scope" checked={partial} onChange={() => chooseMode(true)} /> Choose parts
            </label>
          </fieldset>
          {picking ? (
            <fieldset className="campaign-selection" disabled={Boolean(busy)}>
              <PartPicker
                parts={preview.parts}
                selected={selected}
                onChange={(next) => {
                  setSelected(next);
                  setError("");
                }}
              />
              {preview.parts.some((part) => part.id === "rules") && (
                <p className="campaign-warning">
                  {selected.has("rules")
                    ? "The review will show which campaign books would be enabled permanently."
                    : "Keeping this room’s books. Characters that need unavailable rules will block the import."}
                </p>
              )}
              <p className="campaign-error" role="alert">
                {error}
              </p>
              <div className="campaign-actions">
                <button type="button" className="rc-primary" disabled={!selected.size} onClick={reviewSelection}>
                  Review selection ({selected.size})
                </button>
                <button type="button" onClick={discard}>
                  Cancel
                </button>
              </div>
            </fieldset>
          ) : (
            <>
              {review && (
                <>
                  <details className="campaign-included">
                    <summary>{selected.size} selected</summary>
                    <ul>
                      {review.parts
                        .filter((part) => selected.has(part.id))
                        .map((part) => (
                          <li key={part.id}>{part.label}</li>
                        ))}
                    </ul>
                  </details>
                  {!!review.required?.length && (
                    <details className="campaign-included" open>
                      <summary>Also required ({review.required.length})</summary>
                      <ul>
                        {review.required.map((part) => (
                          <li key={part.id}>
                            {KIND_LABELS[part.kind]} · {part.label}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
              {preview.kinds.length > 0 && (
                <div className="campaign-counts">
                  <table className="campaign-kinds">
                    <thead>
                      <tr>
                        <th scope="col">What</th>
                        <th scope="col">New</th>
                        <th scope="col">Already here</th>
                        {hasPreserved && <th scope="col">Preserved</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.kinds.map((kind) => (
                        <tr key={kind.kind}>
                          <th scope="row">{KIND_LABELS[kind.kind] ?? kind.kind}</th>
                          <td>{kind.new}</td>
                          <td>{kind.conflict || ""}</td>
                          {hasPreserved && <td>{kind.preserved || ""}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {preview.wiki && (
                <p>
                  The Wiki archive includes{" "}
                  {[
                    preview.wiki.pages && `${preview.wiki.pages} ${preview.wiki.pages === 1 ? "page" : "pages"}`,
                    preview.wiki.folders &&
                      `${preview.wiki.folders} ${preview.wiki.folders === 1 ? "folder" : "folders"}`
                  ]
                    .filter(Boolean)
                    .join(" and ")}
                  .
                </p>
              )}

              <p className={fits ? "campaign-bytes" : "campaign-bytes campaign-error"}>
                {formatSize(incoming)} to store, and {formatSize(preview.bytes.remaining)} left in this server’s
                allowance.
                {!fits &&
                  (preview.bytes.incoming <= preview.bytes.remaining
                    ? " Choose “Leave what is here alone” to fit."
                    : " Choose fewer files or free some space.")}
              </p>

              {preview.rules && (
                <div className="campaign-rules">
                  <p>
                    Required rules: <strong>{preview.rules.base}</strong>
                    {preview.rules.books.length ? ` · ${preview.rules.books.join(", ")}` : ""}.
                  </p>
                  {Object.entries({ ...preview.rules.resolutions, ...preview.rules.modes }).map(([key, value]) => (
                    <p key={key}>
                      {key.replaceAll("-", " ")}: {value.replaceAll("-", " ")}
                    </p>
                  ))}
                  {preview.rules.additions.length > 0 && (
                    <p>
                      Importing permanently enables: {preview.rules.additions.join(", ")}. Existing selections remain
                      enabled.
                    </p>
                  )}
                  {preview.rules.error && (
                    <p className="form-error" role="alert">
                      {preview.rules.error} Import this campaign as a new room to preserve its rules.
                    </p>
                  )}
                </div>
              )}
              {preview.guessed.map((line) => (
                <p key={line} className="campaign-guessed">
                  {line}
                </p>
              ))}
              {preview.warnings.map((line) => (
                <p key={line} className="campaign-warning">
                  <TriangleAlert size={14} aria-hidden /> {line}
                </p>
              ))}

              {preview.kinds.some((kind) => kind.kind === "items" && kind.conflict > 0) && (
                <p className="campaign-warning">
                  Matching items have the same name and specification. Adding both gives the imported copy a numbered
                  name.
                </p>
              )}
              {conflicts > 0 && (
                <fieldset className="campaign-policy">
                  <legend>
                    {conflicts} thing{conflicts === 1 ? "" : "s"} here already
                  </legend>
                  {(
                    [
                      ["skip", "Leave what is here alone"],
                      ["replace", "Let the campaign overwrite it"],
                      ["add", "Add the campaign’s beside it"]
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value}>
                      <input
                        type="radio"
                        name="campaign-policy"
                        value={value}
                        checked={policy === value}
                        onChange={() => setPolicy(value)}
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}

              {!partial && preview.parts.some((part) => part.kind === "settings" && part.id !== "rules") && (
                <label className="campaign-room-settings">
                  <input
                    type="checkbox"
                    checked={takeRoomSettings}
                    onChange={(event) => setTakeRoomSettings(event.target.checked)}
                  />
                  Also apply{" "}
                  {preview.parts
                    .filter((part) => part.kind === "settings" && part.id !== "rules")
                    .map((part) => part.label.toLowerCase())
                    .join(" · ")}
                </label>
              )}

              {preview.assetProfileError && (
                <p className="form-error" role="alert">
                  {preview.assetProfileError}
                </p>
              )}
              <div className="campaign-actions">
                <button
                  type="button"
                  className="rc-primary"
                  disabled={Boolean(busy) || !fits || Boolean(preview.rules?.error || preview.assetProfileError)}
                  onClick={confirm}
                >
                  {partial ? "Import selection" : "Import full bundle"}
                </button>
                {partial && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => chooseMode(true)}>
                    Edit selection
                  </button>
                )}
                <button type="button" className="campaign-secondary" disabled={Boolean(busy)} onClick={discard}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {result && (
        <div className="campaign-result">
          <h4>{result.campaign} imported</h4>
          <ul>
            {[
              tallyLine("Library", result.media),
              tallyLine("Playlists", result.playlists),
              tallyLine("Player characters", result.characters),
              tallyLine("NPCs", result.npcs),
              tallyLine("Encounters", result.encounters),
              tallyLine("Items", result.items),
              tallyLine("The party", result.group),
              tallyLine("Table sets", result.tables),
              tallyLine("Wiki pages", result.wiki)
            ]
              .filter(Boolean)
              .map((line) => (
                <li key={line}>{line}</li>
              ))}
            {result.wikiFoldersAdded > 0 && (
              <li>
                {result.wikiFoldersAdded} Wiki {result.wikiFoldersAdded === 1 ? "folder" : "folders"} added.
              </li>
            )}
            {result.room.length > 0 && <li>The room was {result.room.join(", ")}.</li>}
          </ul>
          {result.skipped.length > 0 && (
            <>
              <p className="campaign-warning">
                <TriangleAlert size={14} aria-hidden /> Some of it could not land here:
              </p>
              <ul className="campaign-skipped">
                {result.skipped.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
