// Real authenticated rooms. Compare complete public and private responses.
// Each system variation is installed through the normal bundle endpoint.
import { compare } from "./room-cases.mjs";
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";

process.env.DEVILS_TOYS_DICE_ENGINE = "cannon";
await compare(
  "encounter actions",
  async ({ save, action, get, post, room, prefix, other, dataDir, gm, player, native, base, sleep }) => {
    const list = prefix + "/encounters";
    const patch = (path, v, status = 200, u = gm) => action("PATCH", path, v, status, u);
    const remove = (path, status = 204) => action("DELETE", path, {}, status);
    const sheet = {
      hpCurrent: 5,
      hpMax: 6,
      muscleCurrent: 9,
      armor: 1,
      inventory: ["Hatchet (d6, thrown)", "Dagger (d4)", "Wand (d6)"],
      inventoryWeapons: [{ notes: "Edge", damage: "d8", traits: [], traitsCleared: true }, null, false],
      weaponSlot: 0,
      weaponOffhandSlot: 1,
      dualWield: true
    };
    const pc = (await post(prefix + "/characters", { name: "Hero", sheet }, 201, player)).character;
    const hireling = (await post(prefix + "/group/hirelings", { name: "Guide", sheet })).hireling;
    save("empty", await get(list, player));
    save("forbidden", await post(list, { name: "No" }, 403, player));
    save("bad image", await post(list, { name: "Test", mediaId: 9999 }, 400));
    save("bad individual", await post(list, { name: "Test", individualInitiative: true }, 400));
    const fight = (await post(list, { name: "Ambush", notes: "unseen notes" })).encounter;
    save("new", fight);
    const route = list + "/" + fight.id;
    const combat = route + "/combatants",
      zone = route + "/zones";
    save("closed", await get(route, player, 404));
    save("not an outsider", await get("/api/rooms/" + other + "/encounters/" + fight.id, gm, 404));
    save("bad deck", await post(route + "/cards", {}, 400));
    save("dcc unavailable", await post(route + "/dcc-next-round", { expectedRound: 1 }, 404));
    save("reaction unavailable", await post(route + "/core-reaction-turn", { open: true, expectedRound: 0 }, 404));
    save("adrenaline unavailable", await patch(route, { coreAdrenalineDelta: 1 }, 400));
    save("invalid opening", await post(route + "/opening-saves", { results: [] }, 400));
    save("invalid side", await patch(route + "/sides/new", { initiative: 3 }, 400));
    save("fixed side", await patch(route + "/sides/enemies", { initiative: 4 }, 400));
    const hero = { kind: "character", characterId: pc.id };
    const add = (body, status = 201) => post(combat, body, status);
    const one = await add(hero);
    save("hero", one);
    save("duplicate", await add(hero, 409));
    save("wrong side", await add({ ...hero, side: "enemies" }, 400));
    save("not present", await add({ ...hero, characterId: 99999 }, 404));
    save("two sources", await add({ kind: "npc", npcId: 2, catalogName: "Tin Rat" }, 400));
    save("bad stats", await add({ kind: "npc", newNpc: { name: "Monster", statblock: { hp: "bad" } } }, 400));
    const a = await add({ kind: "hireling", hirelingId: hireling.id });
    save("guide", a);
    const n = await add({
      kind: "npc",
      newNpc: {
        name: "Monster",
        notes: "secret",
        statblock: { hp: 7, armor: 2, attacks: "Hand Axe (d6)", secondWeapon: "d4 fist", muscle: 9 }
      }
    });
    save("new npc", n);
    save("stock npc", await add({ kind: "npc", catalogName: "Tin Rat" }));
    const h = combat + "/" + one.combatantId,
      guide = combat + "/" + a.combatantId,
      npc = combat + "/" + n.combatantId;
    save("initial actor", await get(route));
    save("closed edit", await patch(h, { hpCurrent: 4 }, 404, player));
    save(
      "private edit",
      await patch(npc, {
        conditions: "GM notes",
        hpCurrent: 5,
        attributes: { muscle: 4 },
        criticalDamage: true,
        actsFirstTurn: false
      })
    );
    save("text field refusal", await patch(npc, { statblockText: { key: "hidden", value: "touch" } }, 400));
    save("bad npc tracking", await patch(npc, { attributes: { bad: 3 } }, 400));
    save("guide damage", await patch(guide, { hpCurrent: 2, attributes: { muscle: 8 } }));
    save("activation", await post(route + "/activate", {}, 200));
    const publicView = await get(route, player);
    const hidden = publicView.encounter.combatants.find((c) => c.id === n.combatantId);
    assert(!("statblock" in hidden || "hpCurrent" in hidden || "conditions" in hidden));
    assert(!("notes" in publicView.encounter));
    assert(!publicView.encounter.combatants.find((c) => c.id === a.combatantId).hireling);
    save("public", publicView);
    save(
      "preview",
      await get("/api/player-preview/" + room + "/" + player.account.id + "/rooms/" + room + "/encounters")
    );
    save("forbidden npc", await patch(npc, { hpCurrent: 2 }, 403, player));
    save("forbidden hireling", await patch(guide, { hpCurrent: 2 }, 403, player));
    save("forbidden mix", await patch(h, { hpCurrent: 2, name: "Rename" }, 403, player));
    save("denied meter", await patch(h, { resourceValues: { hpMax: 2 } }, 400, player));
    save("map", await patch(h, { mapPosition: { x: 0.25, y: 1 }, hpCurrent: 4 }, 200, player));
    save("bad map", await patch(h, { mapPosition: { x: -1, y: 0 } }, 400, player));
    save("bad zone", await patch(h, { zoneId: 9999 }, 404, player));
    save("zone mode", await patch(route, { display: "zones" }));
    for (const name of ["Hill", "Cave", "Bridge"]) save(name, await post(zone, { name }));
    const ids = (await get(route)).encounter.zones.map((z) => z.id);
    save("zone order", await patch(zone, { order: ids.slice().reverse() }));
    save("bad order", await patch(zone, { order: [ids[0], ids[0], ids[2]] }, 400));
    save("rename zone", await patch(zone + "/" + ids[0], { name: "Slope" }));
    save("move", await patch(guide, { zoneId: ids[0] }, 200, player));
    save("delete zone", await remove(zone + "/" + ids[0], 200));
    save("gone", await remove(zone + "/" + ids[0], 404));
    save("clear saves", await remove(route + "/opening-saves"));
    if (native) {
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        const before = await get(route);
        db.exec(
          "CREATE TRIGGER fail_position BEFORE UPDATE OF map_x ON encounter_combatants BEGIN SELECT RAISE(ABORT,'synthetic fault'); END"
        );
        await patch(h, { mapPosition: { x: 0, y: 0 }, hpCurrent: 1 }, 500, player);
        assert.deepEqual(await get(route), before);
        db.exec("DROP TRIGGER fail_position");
      } finally {
        db.close();
      }
    }
    const otherFight = list + "/" + (await post(list, { name: "Meeting" })).encounter.id;
    save("needs confirmation", await post(otherFight + "/activate", {}, 409));
    save("switch", await post(otherFight + "/activate", { confirm: true }, 200));
    save("after switch", await get(list, player));
    save("after close", await remove(otherFight + "/activate"));
    save("remove npc", await remove(npc));
    save("absent", await remove(npc, 404));
    save("remove encounter", await remove(otherFight));
    const f = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
    const s = JSON.parse(strFromU8(f["system.json"]));
    s.initiative.model = "cards";
    s.npcStatblock.fields.push({ key: "turns", label: "Turns", kind: "number" });
    s.initiative.cards = {
      size: 6,
      slotsFrom: "turns",
      firstRoundPicks: true,
      npcGroups: true,
      waiting: true,
      retainLabel: "Keep",
      drawTwoLabel: "Draw two"
    };
    s.initiative.entrySave = {
      label: "Open",
      appliesTo: "party",
      onFailure: "skip-first-turn",
      description: "Before a fight."
    };
    f["system.json"] = strToU8(JSON.stringify(s));
    const form = new FormData();
    form.append("bundle", new Blob([zipSync(f)]), "toybox.devilsystem.zip");
    const res = await fetch(base + "/api/admin/systems", {
      method: "POST",
      body: form,
      headers: { cookie: gm.cookie }
    });
    assert.equal(res.status, 200, await res.text());
    const last = await add({ kind: "npc", catalogName: "Tin Rat" });
    const enemies = last.encounter.combatants.filter((v) => v.kind === "npc").map((v) => v.id);
    const cards = (body, status = 200) => post(route + "/cards", body, status);
    const deal = {
      action: "deal",
      revision: 0,
      picks: [
        { combatantId: one.combatantId, rank: 1 },
        { combatantId: a.combatantId, rank: 2 },
        { combatantId: enemies[1], rank: 3 }
      ],
      groups: [enemies]
    };
    save(
      "opening",
      await post(
        route + "/opening-saves",
        {
          results: [
            { combatantId: one.combatantId, actsFirstTurn: true },
            { combatantId: a.combatantId, actsFirstTurn: false },
            { combatantId: enemies[0], actsFirstTurn: true }
          ]
        },
        200
      )
    );
    save("duplicate group", await cards({ ...deal, groups: [enemies, enemies] }, 400));
    save("duplicate pick", await cards({ ...deal, picks: [deal.picks[0], deal.picks[0]] }, 400));
    save("deal", await cards(deal));
    save("stale cards", await cards(deal, 409));
    save("wait", await cards({ action: "wait", revision: 1, rank: 1, target: 2 }));
    save("wait used", await cards({ action: "wait", revision: 2, rank: 1, target: 2 }, 400));
    save("mark", await cards({ action: "mark", revision: 2, rank: 1, used: "reaction" }));
    save("unavailable rank", await cards({ action: "mark", revision: 3, rank: 5, used: "turn" }, 409));
    save("second round picks", await cards({ ...deal, revision: 3 }, 400));
    const shared = { action: "mark", revision: 3, rank: 3, used: "turn" };
    save("shared needs a member", await cards(shared, 400));
    save("wrong member", await cards({ ...shared, combatantId: a.combatantId }, 400));
    const firstMark = await cards({ ...shared, combatantId: enemies[0] });
    const sharedSlot = firstMark.encounter.cardRound.slots[2];
    assert.equal(sharedSlot.used, null);
    assert.equal(sharedSlot.memberUses[enemies[0]], "turn");
    assert.equal(sharedSlot.memberUses[enemies[1]], null);
    save("one turn used", firstMark);
    save("all used", await cards({ ...shared, revision: 4, combatantId: enemies[1], used: "reaction" }));
    save("undo one", await cards({ ...shared, revision: 5, combatantId: enemies[0], used: null }));
    const heroId = one.combatantId;
    const keep = { action: "deal", revision: 6, groups: [enemies] };
    const retain = (combatantId, rank) => ({ combatantId, rank, retain: true });
    save("retain another card", await cards({ ...keep, picks: [retain(heroId, 1)] }, 400));
    save("hireling retain", await cards({ ...keep, picks: [retain(a.combatantId, 1)] }, 400));
    save("hireling draw", await cards({ ...keep, drawFor: a.combatantId }, 400));
    save("double reserve", await cards({ ...keep, picks: [retain(heroId, 2)], drawFor: heroId }, 400));
    const second = (await cards({ ...keep, picks: [retain(heroId, 2)] })).encounter.cardRound;
    assert.equal(second.round, 2);
    assert.equal(second.slots.find((v) => v.rank === 2).combatantId, heroId);
    assert.equal(second.slots.length, 3);
    await post(route + "/activate", {}, 200);
    const draw = { ...keep, revision: 7, drawFor: heroId };
    const pending = (await cards(draw)).encounter.cardRound;
    assert.equal(pending.round, 2);
    assert.deepEqual(pending.slots, second.slots);
    assert.deepEqual(pending.draft.groups, [enemies]);
    assert.equal(pending.draft.offer.combatantId, heroId);
    const ranks = pending.draft.offer.ranks;
    assert.equal(new Set(ranks).size, 2);
    assert(ranks.every((n) => n >= 1 && n <= 6));
    assert.deepEqual((await get(route)).encounter.cardRound, pending);
    assert(!("draft" in (await get(route, player)).encounter.cardRound));
    save("stale draw", await cards(draw, 409));
    save("pending draw", await cards({ ...draw, revision: 8 }, 400));
    save("outside offer", await cards({ action: "keep", revision: 8, rank: 7 }, 400));
    const chosen = (await cards({ action: "keep", revision: 8, rank: ranks[1] })).encounter.cardRound;
    assert.deepEqual(chosen.draft, { groups: [enemies], picks: [{ combatantId: heroId, rank: ranks[1] }] });
    assert.deepEqual((await get(route)).encounter.cardRound, chosen);
    save("replace pending picks", await cards({ action: "deal", revision: 9, picks: [] }, 400));
    save("redraw kept", await cards({ ...draw, revision: 9 }, 400));
    const third = (await cards({ action: "deal", revision: 9 })).encounter.cardRound;
    assert.equal(third.round, 3);
    assert.equal(third.slots.find((v) => v.rank === ranks[1]).combatantId, heroId);
    assert.equal(third.slots.length, 3);
    assert(!("draft" in third));
    await remove(route + "/activate");
    const big = await add({ kind: "npc", newNpc: { name: "Beast", statblock: { turns: 2 } } });
    const random = (await cards({ action: "deal", revision: 10 })).encounter.cardRound;
    assert.equal(random.slots.length, 6);
    assert.equal(random.slots.filter((v) => v.combatantId === big.combatantId).length, 2);
    assert.equal(new Set(random.slots.map((v) => v.rank)).size, 6);
    const sideList = "/api/rooms/" + other + "/encounters";
    const sidePath =
      sideList + "/" + (await post(sideList, { name: "Individual", individualInitiative: true })).encounter.id;
    const actors = sidePath + "/combatants";
    for (const name of ["East", "West", "North"]) await post(actors, { kind: "npc", newNpc: { name } });
    const init = sidePath + "/roll-initiative";
    const current = await post(init, {}, 200);
    assert(current.encounter.combatants.every((c) => c.initiative >= 1 && c.initiative <= 8));
    if (native) {
      const rolling = fetch(base + init, { method: "POST", headers: gm.headers, body: "{}" });
      await sleep(20);
      const who = current.encounter.combatants[0].id;
      await patch(actors + "/" + who, { initiative: 42 });
      const response = await rolling;
      assert.equal(response.status, 409);
      assert.equal((await get(sidePath)).encounter.combatants[0].initiative, 42);
    }
  }
);
