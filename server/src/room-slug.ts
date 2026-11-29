import type { DatabaseSync } from "node:sqlite";

/** Called under the room creation or upgrade write transaction. */
export function availableRoomSlug(db: DatabaseSync, name: string): string {
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/\p{M}+/gu, "")
      .match(/[\p{L}\p{N}]+/gu)
      ?.join("-") || "room";
  const taken = db.prepare("SELECT 1 FROM rooms WHERE slug = ?");
  let slug = base;
  for (let suffix = 2; taken.get(slug); suffix++) slug = `${base}-${suffix}`;
  return slug;
}
