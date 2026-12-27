import { compare } from "./room-cases.mjs";
import { installBooks } from "./group-system.mjs";
import { sample, stage, archive, submit } from "./campaign-cases.mjs";
import assert from "node:assert/strict";
await compare("campaign books and asset profiles", async (ctx) => {
  const { save, post, gm, player, get, action, base } = ctx;
  await installBooks(base, gm);
  const id = (await post("/api/rooms", { name: "Books", system: "toybox" })).room.id;
  const prefix = "/api/rooms/" + id;
  const observer = await ctx.redeem(
    (await post(prefix + "/invitations", { username: "Visitor" })).invitation.token,
    "example-strong-password"
  );
  const books = prefix + "/system-configuration";
  const systemConfiguration = { base: "home", modules: ["toybox/extra"], resolutions: {} };
  const source = sample();
  const asset = "assets/cart.json";
  const files = {
    "manifest.json": { ...source["manifest.json"], bundleVersion: 4 },
    "room.json": {
      name: "New name",
      systemConfiguration,
      groupState: { "$director.secret": "private-marker", notes: "public" }
    },
    [asset]: { kind: "cart", name: "Race cart", sheet: { $profile: "fast", speed: 12 } }
  };
  const record = (key, v) =>
    save(key, JSON.parse(JSON.stringify(v, (k, x) => (k === "token" || k === "importedAt" ? undefined : x))));
  const stageHere = async (key, payload) => {
    const v = await stage({ ...ctx, prefix }, payload);
    record(key, v);
    return prefix + "/campaign/" + v.token;
  };
  const staged = await stageHere("new book", files);
  const apply = (path, selection, code = 200) => post(path + "/apply", { selection }, code);
  const review = (path, selection) => post(path + "/review", { selection }, 200);
  const only = await review(staged, [asset]);
  assert.match(only.assetProfileError, /profile/);
  record("missing book", only);
  record("blocked import", await apply(staged, [asset], 400));
  record("recover selection", await review(staged, ["rules", "group", asset]));
  record("partial", await apply(staged, ["rules", "group", asset]));
  record("after", await get(books));
  record("room", await get(prefix));
  const group = await get(prefix + "/group");
  assert.equal(group.state["$director.secret"], "private-marker");
  record("director", group);
  const shared = await get(prefix + "/group", observer);
  assert(!JSON.stringify(shared).includes("private-marker"));
  record("player", shared);
  record("different room", await get(prefix + "/group", player, 404));
  const again = await stageHere("second import", files);
  record("again", await apply(again, [asset]));
  const bad = structuredClone(files);
  bad["room.json"].systemConfiguration.modules = ["toybox/unknown"];
  const wrong = await stageHere("unknown rules", bad);
  record("denied", await apply(wrong, ["rules"], 400));
  record("unrelated", await apply(wrong, ["room"]));
  const newRoom = await submit(ctx, "/api/rooms/from-campaign", archive(files));
  record("built in one request", newRoom);
  const here = "/api/rooms/" + newRoom.room.id;
  record("brand new", await get(here + "/group"));
  const stale = await stageHere("preview before modification", files);
  const state = await get(books);
  await action("PATCH", prefix, { archived: true }, 204);
  const change = await action(
    "PATCH",
    books,
    { configuration: { ...systemConfiguration, modules: [] }, revision: state.revision, confirmRemoval: true },
    200
  );
  record("disabled", change);
  await action("PATCH", prefix, { archived: false }, 204);
  record("rechecked preview", await get(stale));
  record("blocked after removal", await apply(stale, [asset], 400));
  record("re-enabled", await apply(stale, ["rules", asset]));
});
