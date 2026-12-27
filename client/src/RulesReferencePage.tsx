import { ThemeStyles } from "./ThemeDesign";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen } from "lucide-react";
import { useMaintenanceReadKey } from "@devils-toys/shared/maintenance";
import type { RoomSummary, SystemId } from "@devils-toys/shared";
import { api } from "./api";
import { previewSelection, playerPreviewUrl } from "./player-preview";
import { roomPath } from "./room-path";
import { RulesMarkdown } from "./RulesMarkdown";
import { filterRuleReference, roomForRules, standaloneRuleIdPrefix } from "./rules";

export function RulesReferencePage({ system }: { system: SystemId }) {
  const readKey = useMaintenanceReadKey();
  const [room, setRoom] = useState<RoomSummary>();
  const [markdown, setMarkdown] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const rulesReading = useRef<HTMLDivElement>(null);
  const preview = previewSelection();
  const previewRoomId = preview?.roomId;
  const roomParameter = new URLSearchParams(window.location.search).get("room");
  const returnPath = room ? (preview ? playerPreviewUrl(room, preview.player) : roomPath(room)) : "/";

  // The system's own name, which arrives with the room rather than from a list
  // kept here — a list could never name a system installed after this build.
  const systemName = room?.systemName ?? system;

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${systemName} rules · The Devil's Toys`;
    return () => {
      document.title = previousTitle;
    };
  }, [systemName]);

  useEffect(() => {
    if (readKey === null) return;
    let active = true;
    setLoading(true);
    setLoadError("");
    setRoom(undefined);
    const preview = previewSelection();
    const roomsRequest = previewRoomId
      ? api<{ room: RoomSummary }>(`/api/rooms/${previewRoomId}`).then(({ room }) => ({ rooms: [room] }))
      : api<{ rooms: RoomSummary[] }>("/api/rooms");
    roomsRequest
      .then(({ rooms }) => {
        if (!active) return;
        const selectedRoom = roomForRules(rooms, system, roomParameter);
        if (!selectedRoom)
          throw new Error(
            roomParameter === null
              ? `You do not have access to a ${system} room.`
              : "The requested room is unavailable for this rules reference."
          );
        setRoom(selectedRoom);
        return api<string>(`/api/rooms/${selectedRoom.id}/rules`);
      })
      .then((value) => {
        if (active && value !== undefined) setMarkdown(value);
      })
      .catch((cause) => {
        if (active) setLoadError((cause as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [previewRoomId, roomParameter, system, readKey]);

  const { markdown: filtered, headings } = useMemo(() => filterRuleReference(markdown, query), [markdown, query]);
  const toc = headings.filter((heading) => heading.level <= 2);
  useEffect(() => {
    if (loading || loadError || query || !filtered) return;
    const scrollToRule = () => {
      const anchor = window.location.hash.slice(1);
      if (!anchor.startsWith(`${standaloneRuleIdPrefix}-`)) return;
      const heading = document.getElementById(anchor);
      if (heading && rulesReading.current?.contains(heading)) heading.scrollIntoView({ block: "start" });
    };
    scrollToRule();
    window.addEventListener("hashchange", scrollToRule);
    return () => window.removeEventListener("hashchange", scrollToRule);
  }, [filtered, loadError, loading, query]);
  // Until the room answers there is no theme to use, and the default palette is
  // what an unstyled page already falls back to.
  const theme = room?.theme ?? "used";

  return (
    <main className={`standalone-rules theme-${theme}`}>
      <ThemeStyles active={theme} />
      <header className="standalone-rules-header">
        <a href={returnPath} className="standalone-rules-back">
          <ArrowLeft size={16} />
          Tables
        </a>
        <div className="standalone-rules-title">
          <p className="eyebrow">System reference</p>
          <h1>{systemName} rules</h1>
        </div>
        <p className="standalone-rules-context">
          {room ? `${room.name} · ${room.role === "gm" ? "Game master" : "Player"}` : "Checking access…"}
        </p>
      </header>

      <section className="standalone-rules-workspace">
        <div className="rules-reference-toolbar">
          <label className="rules-reference-search">
            <BookOpen size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${systemName} rules…`}
              aria-label={`Search ${systemName} rules`}
              autoFocus
            />
          </label>
          <p className="modal-intro">Only sections available to your role in this room are shown.</p>
        </div>

        <div className="rules-reference-layout">
          <nav className="rules-toc" aria-label="Rules headings">
            <p className="rules-toc-label">On this page</p>
            {toc.length > 0 ? (
              toc.map((heading) => (
                <button
                  type="button"
                  className={`rules-toc-level-${heading.level}`}
                  key={`${heading.line}-${heading.id}`}
                  onClick={() =>
                    rulesReading.current
                      ?.querySelector<HTMLElement>(`#${standaloneRuleIdPrefix}-${heading.id}`)
                      ?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }
                >
                  {heading.text}
                </button>
              ))
            ) : (
              <p className="rules-toc-empty">
                {loading ? "Loading headings…" : loadError ? "Rules unavailable." : "No headings to show."}
              </p>
            )}
          </nav>

          <div className="rules-reading markdown" ref={rulesReading}>
            {loading ? (
              <p className="rules-status">Loading rules…</p>
            ) : loadError ? (
              <div className="standalone-rules-error">
                <p className="form-error">Rules could not be loaded: {loadError}</p>
                <a href={returnPath}>Return to the tables or sign in</a>
              </div>
            ) : filtered ? (
              <RulesMarkdown
                systemId={system}
                markdown={filtered}
                headings={headings}
                idPrefix={standaloneRuleIdPrefix}
                roomId={room?.id}
                isGm={room?.role === "gm"}
              />
            ) : (
              <p className="rules-status">{query ? "No matching sections." : "This rules reference is empty."}</p>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
