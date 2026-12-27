// Make disposable encounter fixtures using the production schema. All actions
// on the resulting encounter go through authenticated HTTP.
export async function fight({ db, room, pc, player, ally, patch, prefix, post, get }) {
  const start = { gritLost: 1, adrenaline: 5, spotlight: 1, lethalBullets: 0 };
  const a = await pc(player, "First", start),
    b = await pc(ally, "Second", start);
  for (const id of [a, b]) patch(id, { nerves: 3, shoot: 3, brawn: 3, fight: 3, focus: 3, drive: 3, smarts: 3 });
  const gm = db.prepare("SELECT account_id FROM memberships WHERE room_id=? AND role='gm'").get(room).account_id;
  const encounter = db
    .prepare("INSERT INTO encounters(room_id,name,active,created_by) VALUES(?, 'Fight',1,?)")
    .run(room, gm).lastInsertRowid;
  for (const id of [a, b])
    db.prepare(
      "INSERT INTO encounter_combatants(encounter_id,kind,character_id,name,side) VALUES(?,'character',?,?,'party')"
    ).run(encounter, id, "Hero " + id);
  function enemy(name, stats = {}) {
    const npc = db
      .prepare("INSERT INTO custom_npcs(room_id,created_by,name) VALUES(?,?,?)")
      .run(room, gm, name).lastInsertRowid;
    return db
      .prepare(
        "INSERT INTO encounter_combatants(encounter_id,kind,npc_id,name,hp_current,hp_max,statblock_json) VALUES(?,'npc',?,?,6,6,?)"
      )
      .run(encounter, npc, name, JSON.stringify({ attack: "Basic", defense: "Basic", ...stats })).lastInsertRowid;
  }
  const target = enemy("First enemy", { hotBoxes: "4,2,5", activeFeats: "- Hard to Kill\n**Armored**\nFighters" }),
    other = enemy("Second enemy", {
      attack: "2   Critical",
      defense: "Extreme",
      activeFeats: "Relentless; Piercing Bullets, Bulletproof Vest"
    });
  const turn = (round) => db.prepare("UPDATE encounters SET core_reaction_round=? WHERE id=?").run(round, encounter);
  const roll = prefix + "/rolls";
  const panel = (u = player) => get(roll + "/core-hero", u);
  const order = { targetId: target, recipientId: a, actionTurn: 0, level: "partial" };
  const cover = (cmd = {}, status = 200, u = player) => post(roll + "/core-cover", { ...order, ...cmd }, status, u);
  return { a, b, target, other, enemy, turn, encounter, roll, cover, panel };
}
