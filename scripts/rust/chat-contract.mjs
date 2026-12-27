// Compare receipts, histories, and actual WebSocket recipients. Physics
// trajectories and random outcomes are checked structurally, never seeded via HTTP.
import { runSmoke } from "../harness.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";

const binary = path.resolve(process.argv[2]);
const markdown = ["First", "Second"]
  .map(
    (name, i) =>
      "## " +
      name +
      " (d6)\n\n| d6 | News |\n|---|---|\n" +
      Array.from(
        { length: 6 },
        (_, j) => "| " + (j + 1) + " | Secret " + name + (i ? "" : " <!-- next-table: second-d6 -->") + " |"
      ).join("\n")
  )
  .join("\n\n");

async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = {};
  const save = (label, value) => {
    results[label] = JSON.parse(
      JSON.stringify(value, (k, v) => (k === "createdAt" || k === "updatedAt" ? undefined : v))
    );
  };
  await runSmoke(
    (native ? "Rust" : "Node") + " chat, physical throws and private history",
    async ({ json, setup, redeem, connect, sleep, dataDir, base, waitFor }) => {
      const gm = await setup("DiceGM", "long-enough-password");
      const call = async (method, path, body, status = 200, user = gm) =>
        (await json(path, { method, body: JSON.stringify(body), headers: user.headers }, status)).body;
      const post = (path, body, user = gm, status = 201) => call("POST", path, body, status, user);
      const get = (path, user = gm, status = 200) => call("GET", path, undefined, status, user);
      const room = (await post("/api/rooms", { system: "toybox", name: "The booth" })).room.id;
      const url = "/api/rooms/" + room;
      const player = async (username) =>
        redeem((await post(url + "/invitations", { username })).invitation.token, "long-enough-password");
      const roller = await player("Roller"),
        viewer = await player("Observer");
      const seats = [gm, roller, viewer];
      const events = await Promise.all(seats.map(async (s) => (await connect(s.cookie, room)).events));
      const transcript = () =>
        events.map((log) => log.filter((e) => ["message", "dice-roll", "messages-cleared"].includes(e.type)));
      const reset = () => events.forEach((log) => (log.length = 0));
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        const prefs = (await get("/api/me/dice")).preferences;
        save("prefs", prefs);
        save("dice", await get(url + "/dice", roller));
        save("bad-theme", await call("PATCH", "/api/me/dice", { theme: "no-such-theme" }, 400));
        save(
          "bad-color",
          await call("PUT", "/api/me/dice", { ...prefs, custom: { ...prefs.custom, ink: "#abc" } }, 400)
        );
        save("bad-key", await call("PUT", "/api/me/dice", { ...prefs, unexpected: true }, 400));
        save(
          "custom",
          await call("PUT", "/api/me/dice", { ...prefs, theme: "custom", custom: { ...prefs.custom, ink: "#fD721B" } })
        );
        save("bad-cha", await post(url + "/messages", { body: "  " }, roller, 400));
        save("bad-command", await post(url + "/messages", { body: " /R 200d6 " }, roller, 400));
        save("chat", await post(url + "/messages", { body: "  on the table ✓  " }, roller));
        // Every seat must have received the preceding chat before resetting its log.
        await Promise.all(
          events.map((log) => waitFor(log, (e) => e.type === "message" && e.message.body === "on the table ✓"))
        );
        reset();
        const dice = await post(url + "/messages", { body: "/r 3d6kh1+2", prepared: [{ faces: [9, 9, 9] }] });
        const a = dice.diceAnimations[0];
        assert.equal(a.appearance.ink, "#fD721B");
        assert.equal(a.physics.frames.at(-1).length, 21);
        assert.equal(Math.max(...a.dice.map((d) => d.value)) + 2, a.total);
        await Promise.all(events.map((log) => waitFor(log, "dice-roll")));
        for (const log of transcript())
          assert.deepEqual(log, [
            { type: "message", message: dice.message },
            { type: "dice-roll", animation: a }
          ]);
        save("animation", Object.keys(a).sort());
        await call("PATCH", url, { dice3dEnabled: false }, 204);
        save("list", await get(url + "/tables"));
        const set = await post("/api/table-sets", { name: "News", markdown, tags: [] });
        const sets = (await get(url + "/tables")).sets;
        const source = sets.find((s) => s.name === "News");
        assert.equal(source.tables.length, 2);
        save("set", source);
        save("table", await get(url + "/tables/" + source.id + "/" + source.tables[0].id));
        const args = { setId: source.id, tableId: source.tables[0].id };
        for (const mode of ["public", "private", "invisible", "reveal"]) {
          reset();
          const response = await post(url + "/tables/roll", { ...args, visibility: mode });
          assert.equal(response.followUps.length, 1);
          assert.equal(response.roll.text, "Secret First");
          assert.equal(response.followUps[0].text, "Secret Second");
          assert.deepEqual(response.diceAnimations, []);
          // Wait for the actor to handle one more request on the same session.
          const history = await get(url + "/messages", viewer);
          await sleep(60);
          const logs = transcript();
          assert.deepEqual(
            logs.map((log) => log.length),
            mode === "invisible" ? [0, 0, 0] : [1, 1, 1]
          );
          for (const playerLog of logs.slice(1))
            assert.equal(JSON.stringify(playerLog).includes("Secret Second"), mode === "reveal");
          assert.equal(JSON.stringify(history).includes("Secret Second"), mode === "reveal");
          save(
            mode,
            logs.map((log) =>
              log.map(({ message: m }) => ({
                ...m,
                body: m.body.replace(/→ \d/g, "→ die"),
                detail: m.detail?.replace(/\d/g, "#")
              }))
            )
          );
        }
        const messages = url + "/messages";
        const gmLog = await get(url + "/private-rolls");
        assert.equal(gmLog.rolls.length, 3);
        assert(!JSON.stringify(gmLog).includes("physics"));
        save("forbidden-log", await get(url + "/private-rolls", viewer, 403));
        save("forbidden-clear", await call("DELETE", messages, undefined, 403, viewer));
        await call("DELETE", messages, undefined, 204);
        assert.equal((await get(messages, viewer)).messages.length, 0);
        assert.equal((await get(messages)).messages.length, 3);
        const privateRow = db.prepare(
          "INSERT INTO private_rolls(room_id,account_id,expression,result) VALUES(?,?,?,?)"
        );
        privateRow.run(
          room,
          gm.account.id,
          "recipient",
          JSON.stringify({ total: 12, detail: "only Roller", recipientId: roller.account.id, visibility: "private" })
        );
        for (const [i, s] of seats.entries()) {
          const history = await get(messages, s);
          assert.equal(JSON.stringify(history).includes("only Roller"), i !== 2);
          save(
            "personal" + i,
            history.messages.filter((m) => m.detail === "only Roller")
          );
        }
        db.exec("BEGIN");
        const insert = db.prepare(
          "INSERT INTO messages(room_id,account_id,kind,body,created_at) VALUES(?,?,'chat',?,'2099-01-01 00:00:00')"
        );
        for (let i = 1; i <= 210; i++) insert.run(room, gm.account.id, "Entry " + i);
        db.exec("COMMIT");
        const clipped = (await get(messages)).messages;
        assert.equal(clipped.length, 200);
        assert.equal(clipped[0].body, "Entry 11");
        assert.equal(clipped.at(-1).body, "Entry 210");
        save("clipped", clipped);
        if (native) {
          // A crowded Cannon tray keeps the worker busy well beyond each DB change.
          await call("PATCH", url, { dice3dEnabled: true }, 204);
          await call("DELETE", messages, undefined, 204);
          const attempt = (who) =>
            fetch(base + messages, { method: "POST", headers: who.headers, body: JSON.stringify({ body: "/r 20d6" }) });
          const interrupted = attempt(viewer);
          await sleep(65);
          await call("PUT", "/api/management/maintenance", { enabled: true, message: "Paused at the table" });
          const stopped = await interrupted;
          const refusal = await stopped.json();
          assert.equal(stopped.status, 503, JSON.stringify(refusal).slice(0, 240));
          assert.deepEqual(refusal, { code: "MAINTENANCE", error: "Paused at the table" });
          assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id=?").get(room).n, 0);
          await call("PUT", "/api/management/maintenance", { enabled: false });
          const revoke = attempt(roller);
          await sleep(65);
          db.prepare("DELETE FROM memberships WHERE room_id=? AND account_id=?").run(room, roller.account.id);
          assert([400, 404].includes((await revoke).status));
          reset();
          const changed = attempt(gm);
          await sleep(65);
          await call("PATCH", url, { dice3dEnabled: false }, 204);
          const refused = await changed;
          assert.equal(refused.status, 400);
          assert.match((await refused.json()).error, /changed/);
          assert.equal(db.prepare("SELECT count(*) AS n FROM messages WHERE room_id=?").get(room).n, 0);
          assert.deepEqual(transcript(), [[], [], []]);
          const setId = Number(source.id.slice(7));
          assert.ok(setId > 0 && set);
          await call("PATCH", url, { dice3dEnabled: true }, 204);
          const edit = fetch(base + url + "/tables/roll", {
            method: "POST",
            headers: gm.headers,
            body: JSON.stringify(args)
          });
          await sleep(45);
          db.prepare("UPDATE table_sets SET markdown=replace(markdown,'Secret Second','Changed') WHERE id=?").run(
            setId
          );
          const stale = await edit;
          assert.equal(stale.status, 400);
          assert.match((await stale.json()).error, /changed/);
          assert.equal(db.prepare("SELECT count(*) AS n FROM messages WHERE room_id=?").get(room).n, 0);
          assert.equal((await get(url + "/private-rolls")).rolls.length, 4);
        }
      } finally {
        db.close();
      }
    },
    { env: { DEVILS_TOYS_DICE_ENGINE: "cannon" } }
  );
  return results;
}
const baseline = await run(false);
assert.deepEqual(await run(true), baseline);
console.log(
  "Matched " +
    Object.keys(baseline).length +
    " chat, history and audience cases and rejected four interrupted physical requests."
);
