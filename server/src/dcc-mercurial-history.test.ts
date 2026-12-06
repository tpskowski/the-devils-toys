import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { migrateMercurialHistory } from "./dcc-mercurial-history.js";

it.each([false, true])("leaves ambiguous historical rolls unassigned (previous migration %s)", (migrated) => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE messages(id INTEGER PRIMARY KEY, room_id INTEGER, account_id INTEGER, body TEXT, detail TEXT, kind TEXT, mercurial_message_id INTEGER, mercurial_effect_index INTEGER, mercurial_option INTEGER DEFAULT 0)"
    );
    const insert = db.prepare("INSERT INTO messages VALUES (?,1,1,?,?,'roll',?,?,0)");
    const description = "Mercurial magic: Weatherman. Roll for the weather.";
    insert.run(1, "Hal casts Magic Shield → 15 · Success", description, null, null);
    insert.run(2, "Hal casts Magic Shield → 19 · Success", description, null, null);
    insert.run(
      3,
      "Magic Shield · Weatherman → 2 · Mercurial magic",
      "Weather (1d7) = 2",
      migrated ? 2 : null,
      migrated ? 0 : null
    );
    insert.run(4, "Hal casts Cantrip → 16 · Success", description, null, null);
    insert.run(
      5,
      "Cantrip · Weatherman → 3 · Mercurial magic",
      "Weather (1d7) = 3",
      migrated ? 4 : null,
      migrated ? 0 : null
    );
    migrateMercurialHistory(db, migrated);
    expect(db.prepare("SELECT mercurial_message_id FROM messages WHERE id=3").get()?.mercurial_message_id).toBe(
      migrated ? 2 : null
    );
    expect(db.prepare("SELECT mercurial_message_id FROM messages WHERE id=5").get()?.mercurial_message_id).toBe(4);
  } finally {
    db.close();
  }
});
