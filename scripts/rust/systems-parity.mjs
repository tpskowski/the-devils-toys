// Compare separate, disposable installations. Keep the supplied systems and
// all response bodies out of reports, even when a comparison fails.
import { runSmoke } from "../harness.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import assert from "node:assert/strict";
const [binary, ...roots] = process.argv.slice(2);
if (!binary || !roots.length) throw new Error("Provide a compiled binary followed by one or more system directories.");
function digest(value) {
  const raw =
    typeof value === "object" && !ArrayBuffer.isView(value)
      ? JSON.stringify(value, (k, v) => {
          if (["updatedAt", "createdAt", "installedAt", "exportedAt", "fetchedAt"].includes(k)) return undefined;
          if (v && typeof v === "object" && !Array.isArray(v))
            return Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((key) => [key, v[key]])
            );
          return v;
        })
      : value;
  return createHash("sha256").update(raw).digest("hex");
}
async function exercise(root, mode) {
  if (mode === "rust") {
    process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
    process.env.DEVILS_TEST_TABLES_BIN = path.resolve(binary);
  } else {
    delete process.env.DEVILS_TEST_GAME_BIN;
    delete process.env.DEVILS_TEST_TABLES_BIN;
  }
  const definition = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
  const outcomes = new Map();
  let stage = "start";
  const record = (name, value) => {
    outcomes.set(name, digest(value));
  };
  await runSmoke(
    mode + " comparison",
    async ({
      json,
      request,
      bytes,
      setup,
      redeem,
      installSystem,
      tablesJson,
      tablesBytes,
      connect,
      waitFor,
      serverOutput
    }) => {
      try {
        const gm = await setup("ExampleHost", "example-password-123");
        const get = async (url, user = gm) => request(url, { headers: user.headers });
        const post = async (url, data, user = gm, status = 201) =>
          request(url, { method: "POST", headers: user.headers, body: JSON.stringify(data) }, status);
        stage = "install";
        const id = await installSystem(gm.cookie, root);
        const status = await get("/api/status");
        assert.ok(status.systems.some((s) => s.id === id));
        record("status", status);
        stage = "create room";
        const { room } = await post("/api/rooms", { name: "Héllo 天空", system: id });
        record("room", room);
        const prefix = "/api/rooms/" + room.id;
        const { invitation } = await post(prefix + "/invitations", { username: "ExamplePlayer" });
        const player = await redeem(invitation.token, "example-player-999");
        for (const [who, user] of [
          ["player", player],
          ["gm", gm]
        ]) {
          stage = who + " views";
          for (const action of [
            "",
            "/characters",
            "/messages",
            "/encounters",
            ...(who === "gm" ? ["/items", "/npcs", "/npcs/spawned"] : ["/npcs/revealed"]),
            ...(definition.groupPage ? ["/group"] : []),
            ...(definition.composition ? ["/system-configuration"] : [])
          ]) {
            const result = await get(prefix + action, user);
            if (action === "/system-configuration") assert.equal(!!result.declaration, who === "gm");
            record(who + action, result);
          }
          const rules = await bytes(prefix + "/rules", { headers: user.headers });
          record(who + " rules", rules.bytes);
        }
        stage = "preview and protected views";
        const preview = "/api/player-preview/" + room.id + "/" + player.account.id;
        record("preview", await get(preview + "/rooms/" + room.id + "/characters"));
        await json(
          preview + "/rooms/" + room.id + "/characters",
          { method: "POST", headers: gm.headers, body: "{}" },
          403
        );
        await json(prefix + "/campaign/export", { headers: player.headers }, 403);
        await json(prefix + "/tables", { headers: player.headers }, 403);
        for (const sound of definition.sounds ?? []) {
          const data = await bytes(prefix + "/system-sounds/" + encodeURIComponent(sound.id), {
            headers: player.headers
          });
          const expected = await readFile(path.join(root, "sounds", sound.file));
          assert.ok(data.bytes.equals(expected), "Installed audio differs");
          record("audio-" + outcomes.size, data.bytes);
        }
        stage = "roster";
        const { events } = await connect(player.cookie, room.id);
        record("new sheet", await post(prefix + "/characters", { name: "Player Character" }, player));
        await waitFor(events, "characters-updated");
        record("roster after creation", await get(prefix + "/characters"));
        await post(prefix + "/characters", { name: "Pregen", unassigned: true }, player, 403);
        record("pregen", await post(prefix + "/characters", { name: "Pregen", unassigned: true }));
        stage = "tables";
        const sets = await get(prefix + "/tables");
        record("catalogue", sets);
        const own = sets.sets.find((s) => s.id === "system:" + id);
        if (own?.tables.length) {
          record(
            "detail",
            await get(prefix + "/tables/" + encodeURIComponent(own.id) + "/" + encodeURIComponent(own.tables[0].id))
          );
        }
        stage = "editor access";
        const editorPath = "/api/table-sets/" + encodeURIComponent("system:" + id);
        for (const [role, actor] of [
          ["editor-admin", gm],
          ["editor-player", player]
        ]) {
          const opts = { headers: actor.headers };
          record(role + " catalogue", (await tablesJson("/api/table-sets", opts)).body);
          record(role + " tags", (await tablesJson("/api/table-tags", opts)).body);
          const detail = (await tablesJson(editorPath, opts)).body;
          record(role + " detail", detail);
          record(role + " shared detail", await get(editorPath, actor));
          if (actor === player) {
            assert.ok(detail.set.tables.every((t) => t.classification === "player"));
            await tablesJson(editorPath + "/duplicate", { ...opts, method: "POST", body: "{}" }, 403);
          }
          const table = detail.set.tables[0];
          if (table)
            record(
              role + " csv",
              (await tablesBytes(editorPath + "/tables/" + encodeURIComponent(table.id) + "/csv", opts)).bytes
            );
          if (actor === gm) {
            const hidden = detail.set.tables.find((t) => t.classification !== "player");
            if (hidden)
              await tablesJson(
                editorPath + "/tables/" + encodeURIComponent(hidden.id) + "/csv",
                { headers: player.headers },
                404
              );
          }
        }
        stage = "campaign";
        const campaign = unzipSync((await bytes(prefix + "/campaign/export", { headers: gm.headers })).bytes);
        for (const name of Object.keys(campaign).sort()) {
          const value = campaign[name];
          if (name.endsWith(".json")) record("campaign " + name, JSON.parse(new TextDecoder().decode(value)));
          else record("campaign " + name, value);
        }
        stage = "system round trip";
        const system = unzipSync((await bytes("/api/admin/systems/" + id + "/export", { headers: gm.headers })).bytes);
        for (const name of Object.keys(system).sort()) {
          const value = system[name];
          if (name.endsWith(".json")) record("bundle " + name, JSON.parse(new TextDecoder().decode(value)));
          else record("bundle " + name, value);
        }
        stage = "sheet saves";
        const roster = await get(prefix + "/characters", player);
        const hero = roster.characters.find((c) => c.ownerAccountId === player.account.id);
        const patch = async (characterId, data, user = gm, status = 200) =>
          request(
            prefix + "/characters/" + characterId,
            { method: "PATCH", headers: user.headers, body: JSON.stringify(data) },
            status
          );
        record(
          "rename and save",
          await patch(
            hero.id,
            { name: "Revised", sheet: { ...hero.sheet, notes: "A sentence with 😀 Unicode" } },
            player
          )
        );
        record(
          "stale rules",
          await patch(
            hero.id,
            { name: "Revised", expectedRuleContext: { profile: "gone", modules: [], resolutions: {} } },
            player,
            409
          )
        );
        if (definition.dccAdvancement) {
          stage = "level zero character";
          const built = await post(prefix + "/characters", { name: "Level Zero", dccFunnel: true });
          assert.ok(built.character?.sheet, "No sheet generated");
          record("generated fields", Object.keys(built.character.sheet).sort());
          const alignment = Object.keys(definition.dccAdvancement.creation.alignmentDescriptions)[0];
          const aligned = await patch(built.character.id, { startingAlignment: alignment });
          assert.equal(aligned.character.sheet.alignment, alignment);
          record("stale alignment", await patch(built.character.id, { startingAlignment: alignment }, gm, 409));
          stage = "manual preview";
          const preview = await post(prefix + "/manual-build-preview", { level: 0, answers: {} }, gm, 200);
          record("manual", preview);
          const dccManual = Object.fromEntries(preview.fields.map((f) => [f.key, f.value]));
          const manual = await post(prefix + "/characters", { name: "Builder", dccBuildLevel: 0, dccManual });
          record("manual build", manual);
          record(
            "stale preview",
            await post(prefix + "/characters", { name: "Stale", dccBuildLevel: 0, dccManual: {} }, gm, 400)
          );
          if (definition.dccAdvancement.inventory) {
            stage = "inventory and gear";
            const { character: soldier } = await post(prefix + "/characters", {
              name: "Guard",
              sheet: { dccInventory: [], speed: "38 ft", armorClass: 14 }
            });
            record("initial gear", soldier);
            const armor = {
              id: "armor",
              kind: "armor",
              name: "Mail",
              quantity: 1,
              notes: "",
              ac: 4,
              speed: -5,
              penalty: -3,
              fumble: "1d8",
              shield: false,
              equipped: true
            };
            const next = (await patch(soldier.id, { sheet: { ...soldier.sheet, dccInventory: [armor] } })).character;
            assert(next.sheet.dccGearRevision);
            record("equip", { ...next, sheet: { ...next.sheet, dccGearRevision: undefined } });
            record("old gear", await patch(soldier.id, { sheet: soldier.sheet }, gm, 409));
            record(
              "duplicate gear",
              await patch(soldier.id, { sheet: { ...next.sheet, dccInventory: [armor, armor] } }, gm, 400)
            );
            const restore = (await patch(soldier.id, { sheet: { ...next.sheet, dccInventory: [] } })).character;
            record("unequip", { ...restore, sheet: { ...restore.sheet, dccGearRevision: undefined } });
            assert.equal(restore.sheet.speed, "38 ft");
            assert.equal(restore.sheet.armorClass, 14);
            stage = "finish and purchase";
            const finish = prefix + "/characters/" + manual.character.id + "/finish-build";
            const outfit = await post(finish, { name: "Finished", purchases: {} }, gm, 200);
            assert.equal(outfit.character.sheet.dccBuildLevel, undefined);
            const normalize = (pc) =>
              JSON.parse(
                JSON.stringify(pc, (k, v) =>
                  k === "dccGearRevision"
                    ? undefined
                    : k === "id" && typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)
                      ? "uuid"
                      : v
                )
              );
            record("outfit", normalize(outfit));
            record("repeat finish", await post(finish, { name: "Duplicate", purchases: {} }, gm, 409));
            const shop = prefix + "/characters/" + soldier.id;
            record("unknown", await post(shop + "/shop", { purchases: { missing: 1 } }, gm, 400));
            const c = definition.dccAdvancement.creation;
            const stock = roster.itemCatalogue.equipment ?? [];
            const simple = stock.find(
              (i) =>
                c.startingPurchaseIds?.includes(i.id) !== false &&
                /^\d+\s*\w+$/.test(i.cost) &&
                parseInt(i.cost) > 0 &&
                ["Weapons", "Equipment", "Armor"].includes(i.category)
            );
            if (simple) {
              const purchases = { [simple.id]: 2 };
              record("insufficient", await post(shop + "/shop", { purchases }, gm, 400));
              const added = await post(shop + "/possessions", { purchases }, gm, 200);
              assert.equal(added.character.sheet.dccInventory.at(-1).quantity, 2);
              record("added", normalize(added));
              await patch(soldier.id, {
                sheet: { ...added.character.sheet, treasure: "10000 " + c.changeCoins[0] + " + keepsake" }
              });
              const purchased = await post(shop + "/shop", { purchases }, gm, 200);
              assert(purchased.character.sheet.treasure.includes("keepsake"));
              record("bought", normalize(purchased));
            }
          }
        }
      } catch (error) {
        if (process.env.DEVILS_TEST_VERBOSE === "1") console.error(error, serverOutput());
        throw new Error(mode + " failed during " + stage);
      }
    },
    { withTablesServer: true }
  );
  return outcomes;
}
for (const [i, root] of roots.entries()) {
  const reference = await exercise(root, "node"),
    native = await exercise(root, "rust");
  const differences = [...new Set([...reference.keys(), ...native.keys()])].filter(
    (key) => reference.get(key) !== native.get(key)
  );
  if (differences.length && process.env.DEVILS_TEST_VERBOSE === "1") console.error(differences);
  assert.equal(differences.length, 0, "System " + (i + 1) + " comparison failed");
  console.log("System " + (i + 1) + " passed " + reference.size + " content comparisons");
}
