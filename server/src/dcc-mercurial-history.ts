import type { DatabaseSync } from "node:sqlite";

export function migrateMercurialHistory(db: DatabaseSync, alreadyMigrated: boolean) {
  const history = db
    .prepare("SELECT id, room_id, account_id, body, detail, kind, mercurial_message_id FROM messages ORDER BY id")
    .iterate() as unknown as Iterable<{
    id: number;
    room_id: number;
    account_id: number;
    kind: string;
    body: string;
    detail: string | null;
    mercurial_message_id: number | null;
  }>;
  const candidates = new Map<string, { id: number; index: number } | null>();
  const update = db.prepare(
    "UPDATE messages SET mercurial_message_id=?, mercurial_effect_index=?, mercurial_option=? WHERE id=?"
  );
  const lastInRoom = new Map<number, number>();
  for (const row of history) {
    const previous = lastInRoom.get(row.room_id);
    lastInRoom.set(row.room_id, row.id);
    if (row.kind !== "roll") continue;
    const label = row.body.split(" → ")[0];
    const key = (spell: string, effect: string) => JSON.stringify([row.room_id, row.account_id, spell, effect]);
    const reminder = row.detail?.split("\n").find((line) => line.startsWith("Mercurial magic: "));
    const split = label.indexOf(" casts ");
    if (reminder && split >= 0) {
      reminder
        .slice("Mercurial magic: ".length)
        .split(" · ")
        .forEach((desc, index) => {
          const k = key(label.slice(split + 7), desc.split(".")[0]);
          candidates.set(k, candidates.has(k) ? null : { id: row.id, index });
        });
    } else if (row.body.endsWith(" · Mercurial magic")) {
      const [spell, effect] = label.split(" · ");
      const match = candidates.get(key(spell, effect));
      const option =
        /^(Fortitude|Damage) \(/.test(row.detail ?? "") &&
        ["Rain of frogs", "Gibbering allies", "Siphon magic"].includes(effect)
          ? 1
          : 0;
      // Only adjacent historic results were eligible for the original backfill.
      if (alreadyMigrated) {
        if (row.mercurial_message_id && option)
          db.prepare("UPDATE messages SET mercurial_option=? WHERE id=?").run(option, row.id);
        continue;
      }
      if (match && match.id === previous && (!row.mercurial_message_id || row.mercurial_message_id === match.id))
        update.run(match.id, match.index, option, row.id);
    }
  }
}
