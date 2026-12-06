import { BookOpen } from "lucide-react";
import { headingSlug, rulesAnchorPath } from "./rules";

export function DccPageBook({ label, anchor, roomId }: { label: string; anchor: string; roomId?: number }) {
  return (
    <a
      className="dcc-page-book"
      aria-label={label}
      title={label}
      href={rulesAnchorPath("dcc", roomId, anchor)}
      target="_blank"
      rel="noreferrer"
    >
      <BookOpen size={15} aria-hidden="true" />
    </a>
  );
}

export function DccCitedNote({ note, markdown, roomId }: { note: string; markdown: string; roomId?: number }) {
  const citation = /\s*\((?:pp?\.|pages?)\s*(\d+)(?:\s*[–-]\s*\d+)?\)\.?$/i.exec(note);
  if (!citation) return <>{note}</>;
  const page = citation[1];
  const heading = markdown
    .split("\n")
    .find((line) => line.startsWith("### ") && line.trimEnd().endsWith(" · page " + page));
  // The core notes can appear before the room's rules have finished loading.
  const fallback: Record<string, string> = { "18": "Characters", "60": "Halfling" };
  const target = heading?.slice(4).trim() ?? (fallback[page] && fallback[page] + " · page " + page);
  if (!target) return <>{note}</>;
  return (
    <>
      {note.slice(0, citation.index).replace(/\.?$/, ".")}{" "}
      <DccPageBook
        label={page === "60" ? "Two-weapon Fighting and Good Luck Charm" : target}
        anchor={headingSlug(target)}
        roomId={roomId}
      />
    </>
  );
}
