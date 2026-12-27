import fs from "node:fs";
import path from "node:path";
import { beforeAll, expect, it } from "vitest";
import { db } from "../db.js";
import { installToybox } from "../test-fixture.js";
import { data, withDatabase } from "./files.js";
import { roomTables, transferRoom } from "./room.js";

const saved = path.join(data, "old.sqlite");
function withCurrent(fn: (current: typeof db) => void) {
  const file = path.join(fs.mkdtempSync(path.join(data, "clone-")), "current.sqlite");
  db.prepare("VACUUM INTO ?").run(file);
  withDatabase(file, fn, false);
}
beforeAll(() => {
  installToybox();
  db.exec(`
    INSERT INTO accounts(id,username,password_hash,is_admin,account_role) VALUES
      (1,'admin','hash',1,'admin'),(2,'player','hash',0,'player'),(3,'visitor','hash',0,'player');
    INSERT INTO rooms(id,name,slug,system,theme,created_by) VALUES
      (1,'Origin','origin','toybox','used',1),(2,'Other','other','toybox','used',1);
    INSERT INTO room_state(room_id) VALUES (1),(2);
    INSERT INTO memberships(room_id,account_id,role) VALUES (1,1,'gm'),(1,2,'player'),(2,1,'gm'),(2,2,'player');
    INSERT INTO characters(id,name,owner_account_id,origin_room_id,system) VALUES
      (1,'Exclusive',2,1,'toybox'),(2,'Adventurer',2,1,'toybox'),(3,'Other',2,2,'toybox');
    UPDATE memberships SET active_character_id=room_id WHERE account_id=2;
    INSERT INTO messages(id,room_id,account_id,kind,body) VALUES (1,1,2,'chat','First room'),(2,2,2,'chat','Other room');
    INSERT INTO private_rolls(room_id,account_id,expression,result) VALUES (1,2,'1d6','4');
    INSERT INTO wiki_folders(id,room_id,name,owner_account_id) VALUES (1,1,'Secrets',2);
    INSERT INTO wiki_pages(id,room_id,folder_id,slug,title,owner_account_id) VALUES (1,1,1,'secret','Secret',2);
    INSERT INTO wiki_mentions(page_id,kind,character_id,sort_order) VALUES (1,'pc',2,0);
    INSERT INTO encounters(id,room_id,name,created_by) VALUES (1,1,'Bridge',1),(2,2,'Woods',1);
    INSERT INTO encounter_combatants(id,encounter_id,kind,character_id,name) VALUES (1,1,'character',1,'Exclusive');
    INSERT INTO initiative_slots(id,encounter_id,rank) VALUES (1,1,1);
    INSERT INTO initiative_slot_members(slot_id,combatant_id) VALUES (1,1);
    INSERT INTO encounter_attack_history(combatant_id,table_id,row_index,revision) VALUES (1,'test',3,2);
    INSERT INTO dcc_hp_rolls(character_id,current_level,sides,result) VALUES (1,1,8,7);
    INSERT INTO core_advancement_grants(room_id,character_id,milestone,label) VALUES
      (1,1,'turning-point','Exclusive'),(1,2,'turning-point','Shared');
    INSERT INTO core_roulette_outcomes(check_id,room_id,character_id,bullets) VALUES
      ('exclusive',1,1,1),('shared',1,2,1);
    INSERT INTO room_imports(id,room_id,campaign_id,name) VALUES (1,1,'first','First');
    INSERT INTO room_import_entries(import_id,kind,path,row_id,source_digest,state_digest) VALUES (1,'wiki','secret',1,'a','b');
    INSERT INTO invitations(room_id,token_hash,account_id,expires_at) VALUES (1,'old',2,'2099-01-01');
  `);
  db.prepare("VACUUM INTO ?").run(saved);
});
it("covers each room and encounter descendant in the current application schema", () => {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
    .all()
    .map((t) => String(t.name));
  const deliberateExceptions = ["invitations", "room_admin_sessions"];
  for (const t of tables) {
    const parents = db.prepare("SELECT [table] AS owner FROM pragma_foreign_key_list(?)").all(t);
    if (parents.some((p) => roomTables.includes(String(p.owner))))
      expect([...roomTables, ...deliberateExceptions]).toContain(t);
  }
});
it("restores room state, private ownership and nested history while keeping later shared edits and access changes", () => {
  withCurrent((current) => {
    current.exec(`UPDATE characters SET name='Changed';
      DELETE FROM dcc_hp_rolls; DELETE FROM messages WHERE room_id=1; UPDATE messages SET body='Other edited';
      DELETE FROM encounters WHERE room_id=1; DELETE FROM room_imports; DELETE FROM private_rolls;
      DELETE FROM wiki_folders; DELETE FROM memberships WHERE account_id=2 AND room_id=1;
      UPDATE invitations SET revoked_at=CURRENT_TIMESTAMP;
      UPDATE accounts SET password_hash='new';
      UPDATE rooms SET name='New room name';
      DELETE FROM accounts WHERE id=3;
      INSERT INTO accounts(id,username,password_hash) VALUES (3,'replacement','hash');`);
    transferRoom(current, saved, 1, { warnings: [] });
    expect(
      current
        .prepare("SELECT name FROM characters ORDER BY id")
        .all()
        .map((r) => r.name)
    ).toEqual(["Exclusive", "Changed", "Changed"]);
    expect(
      current
        .prepare("SELECT name FROM rooms ORDER BY id")
        .all()
        .map((r) => r.name)
    ).toEqual(["Origin", "New room name"]);
    expect(
      current
        .prepare("SELECT body FROM messages ORDER BY id")
        .all()
        .map((r) => r.body)
    ).toEqual(["First room", "Other edited"]);
    for (const table of [
      "dcc_hp_rolls",
      "wiki_mentions",
      "room_import_entries",
      "initiative_slot_members",
      "encounter_attack_history",
      "private_rolls"
    ])
      expect(current.prepare("SELECT count(*) n FROM " + table).get()!.n).toBe(1);
    expect(current.prepare("SELECT owner_account_id,visible FROM wiki_pages").get()).toMatchObject({
      owner_account_id: 2,
      visible: 0
    });
    expect(current.prepare("SELECT * FROM memberships WHERE room_id=1 AND account_id=2").get()).toBeUndefined();
    expect(current.prepare("SELECT * FROM invitations WHERE revoked_at IS NULL").get()).toBeUndefined();
    expect(current.prepare("SELECT * FROM accounts WHERE password_hash='hash' AND id<>3").get()).toBeUndefined();
  });
});
it("rewinds grants only with their sheets so a travelling character cannot spend a milestone twice", () => {
  withCurrent((current) => {
    current.exec(`UPDATE characters SET sheet_json='{"score":2}';
      UPDATE core_advancement_grants SET applied_by=2,result_json='{}';`);
    transferRoom(current, saved, 1, { warnings: [] });
    expect(
      current
        .prepare(
          `SELECT c.sheet_json,g.applied_by,g.result_json FROM core_advancement_grants g
      JOIN characters c ON c.id=g.character_id ORDER BY c.id`
        )
        .all()
    ).toEqual([
      { sheet_json: "{}", applied_by: null, result_json: null },
      { sheet_json: '{"score":2}', applied_by: 2, result_json: "{}" }
    ]);
  });
});
it("keeps both resolved and later pending Death Roulette outcomes with shared sheets", () => {
  withCurrent((current) => {
    current.exec(`UPDATE characters SET sheet_json='{"lethalBullets":2}';
      UPDATE core_roulette_outcomes SET resolution='rescued',resolved_by=1;`);
    transferRoom(current, saved, 1, { warnings: [] });
    expect(
      current.prepare("SELECT check_id,resolution,resolved_by FROM core_roulette_outcomes ORDER BY character_id").all()
    ).toEqual([
      { check_id: "exclusive", resolution: null, resolved_by: null },
      { check_id: "shared", resolution: "rescued", resolved_by: 1 }
    ]);
    expect(current.prepare("SELECT sheet_json FROM characters WHERE id=2").get()?.sheet_json).toBe(
      '{"lethalBullets":2}'
    );
  });
  withCurrent((current) => {
    current.exec(`UPDATE core_roulette_outcomes SET resolution='rescued' WHERE character_id=2;
      INSERT INTO core_roulette_outcomes(check_id,room_id,character_id,bullets) VALUES('later',1,2,2);`);
    transferRoom(current, saved, 1, { warnings: [] });
    expect(
      current.prepare("SELECT check_id FROM core_roulette_outcomes WHERE character_id=2 AND resolution IS NULL").get()
        ?.check_id
    ).toBe("later");
  });
});
it("recovers a deleted room, retaining only its eligible original GM", () => {
  withCurrent((current) => {
    current.exec("DELETE FROM characters WHERE id=1; DELETE FROM rooms WHERE id=1");
    transferRoom(current, saved, 1, { warnings: [] });
    expect(current.prepare("SELECT account_id,role FROM memberships WHERE room_id=1").all()).toEqual([
      { account_id: 1, role: "gm" }
    ]);
    expect(current.prepare("SELECT name FROM characters WHERE id=1").get()?.name).toBe("Exclusive");
    expect(current.prepare("SELECT * FROM invitations").all()).toEqual([]);
  });
});
it.each(["rooms", "accounts", "characters"])("refuses reused %s identities even if the names match", (table) => {
  withCurrent((current) => {
    current
      .prepare("UPDATE backup_identity SET token='new-identity' WHERE kind=? AND entity_id=?")
      .run(table, table === "accounts" ? 2 : 1);
    expect(() => transferRoom(current, saved, 1, { warnings: [] })).toThrow(/Reused|another room/);
  });
});
it("rejects a different installation and conflicting IDs in another room without clobbering them", () => {
  withCurrent((current) => {
    current.exec("UPDATE backup_identity SET token='another-server' WHERE kind='server'");
    expect(() => transferRoom(current, saved, 1, { warnings: [] })).toThrow(/server identity/);
  });
  withCurrent((current) => {
    current.exec("UPDATE messages SET room_id=2,body='New owner' WHERE id=1");
    expect(() => transferRoom(current, saved, 1, { warnings: [] })).toThrow(/messages/);
    expect(current.prepare("SELECT body FROM messages WHERE id=1").get()?.body).toBe("New owner");
  });
});
