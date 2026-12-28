import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, X } from "lucide-react";
import type { RoomSummary } from "@devils-toys/shared";
import { ChristmasLights } from "./ChristmasLights";
import { playerPreviewUrl } from "./player-preview";
import { roomPath } from "./room-path";

export function RailRooms({
  rooms,
  systems,
  activeId,
  previewPlayer,
  children
}: {
  rooms: RoomSummary[];
  systems: { id: string; glyph: string }[];
  activeId?: number;
  previewPlayer?: string;
  children?: ReactNode;
}) {
  const joined = rooms.filter((room) => !room.archived);
  const area = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [limit, setLimit] = useState(1);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  // Measure the space left after the role-specific tools, header and footer.
  // Only reserve a row for More rooms when the full list would overflow.
  useLayoutEffect(() => {
    const node = area.current!;
    function measure() {
      const style = getComputedStyle(node);
      const row = parseFloat(style.getPropertyValue("--room-row"));
      const more = parseFloat(style.getPropertyValue("--more-height"));
      const available = node.clientHeight;
      const fits = joined.length * row <= available;
      setLimit(Math.max(1, Math.floor((available - (fits ? 0 : more)) / row)));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [joined.length]);

  useLayoutEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    search.current?.focus({ preventScroll: true });
  }, [open]);

  function link(room: RoomSummary) {
    const role = room.role === "gm" ? "Game master" : room.system;
    return (
      <a
        key={room.id}
        href={previewPlayer ? playerPreviewUrl(room, previewPlayer) : roomPath(room)}
        className={`room-link theme-${room.theme}${activeId === room.id ? " room-active" : ""}`}
        aria-current={activeId === room.id ? "page" : undefined}
        aria-label={`${room.name}, ${role}`}
        title={room.name}
      >
        <span className="system-glyph">{systems.find((system) => system.id === room.system)?.glyph ?? "?"}</span>
        <span>
          <span className="room-link-name">{room.name}</span>
          <small>{role}</small>
        </span>
        {room.theme === "christmas-town" && <ChristmasLights compact />}
      </a>
    );
  }

  const matches = open ? joined.filter((room) => room.name.toLowerCase().includes(query.trim().toLowerCase())) : [];
  return (
    <nav ref={area} className="rail-rooms" aria-label="Rooms">
      <div className="room-list">{joined.slice(0, limit).map(link)}</div>
      {joined.length > limit && (
        <button className="rail-action more-rooms" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          More rooms <ArrowRight size={16} />
        </button>
      )}
      {children}
      {open && (
        <dialog
          ref={dialog}
          className="room-picker"
          aria-labelledby="room-picker-title"
          onClose={() => {
            setOpen(false);
            setQuery("");
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) dialog.current?.close();
          }}
        >
          <div>
            <header>
              <h2 id="room-picker-title">All rooms</h2>
              <button className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
                <X />
              </button>
            </header>
            <input
              type="search"
              ref={search}
              aria-label="Find a room"
              placeholder="Find a room"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="room-list">
              {matches.map(link)}
              {!matches.length && <p role="status">No matching rooms.</p>}
            </div>
          </div>
        </dialog>
      )}
    </nav>
  );
}
