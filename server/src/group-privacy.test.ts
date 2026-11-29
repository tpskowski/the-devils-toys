import http from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { installToybox, toyboxRepo } from "./test-fixture.js";
import { readSystemRepoDirectory } from "./system-repo.js";
import { writeSystemBundle, refuseUninstallableBundle } from "./system-install.js";
import { registerSystem } from "./systems.js";
import { createRoom } from "./rooms.js";
import { groupRouter } from "./group.js";
import { playerPreviewMiddleware } from "./player-preview.js";
import { composeGroupPage, groupStateForReader, type GroupPageDefinition } from "@devils-toys/shared";

installToybox();
const bundle = readSystemRepoDirectory(toyboxRepo());
bundle.system.groupPage!.sections = [
  ...bundle.system.groupPage!.sections,
  {
    id: "director-hunt",
    label: "Director — private hunt",
    visibility: "gm",
    fields: [
      { key: "$director.need", label: "Secret Need", kind: "number" },
      { key: "$director.notes", label: "Director notes", kind: "textarea" }
    ]
  }
];
writeSystemBundle(bundle);
registerSystem(bundle.system);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (851, 'private-gm', '', 'gm'), (852, 'private-player', '', 'player'), (853, 'private-outsider', '', 'gm')"
).run();
let roomId: number, origin: string;
const values = {
  creed: "Shared oath",
  "$director.need": 13,
  "$director.notes": "SECRET_TARGET_ALPHA",
  "$director.disabled-module.counter": 8,
  unrendered: "Keep old values"
};
const server = http.createServer(
  express()
    .use(express.json())
    .use((req: AuthedRequest, _res, next) => {
      const id = Number(req.header("x-account") ?? 851);
      req.account = { id, username: `private-${id}`, role: id === 852 ? "player" : "gm", isAdmin: false };
      next();
    })
    .use(playerPreviewMiddleware)
    .use("/api", groupRouter)
);
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});
beforeEach(() => {
  registerSystem(bundle.system);
  db.prepare("DELETE FROM rooms").run();
  roomId = createRoom({ name: "Private hunt", system: bundle.system.id, theme: "used", gmAccountId: 851 });
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 852, 'player')").run(roomId);
  db.prepare(
    "INSERT INTO room_state (room_id, group_json, group_revision) VALUES (?, ?, 3) ON CONFLICT(room_id) DO UPDATE SET group_json = excluded.group_json, group_revision = 3"
  ).run(roomId, JSON.stringify(values));
});
async function request(account: number, method = "GET", body?: unknown, preview?: string) {
  const route = preview
    ? `/api/player-preview/${roomId}/${preview}/rooms/${roomId}/group`
    : `/api/rooms/${roomId}/group`;
  const response = await fetch(origin + route, {
    method,
    headers: { "x-account": String(account), "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return { status: response.status, data: await response.json() };
}
function stored() {
  return one<{ group_json: string; group_revision: number }>(
    "SELECT group_json, group_revision FROM room_state WHERE room_id = ?",
    roomId
  )!;
}

it("keeps private values and controls with the GM and preserves all public/legacy fields", async () => {
  const gm = await request(851);
  expect(gm.status).toBe(200);
  expect(gm.data.state).toEqual(values);
  expect(gm.data.definition.sections.at(-1)).toMatchObject({ id: "director-hunt", visibility: "gm" });
  const player = await request(852);
  expect(player.status).toBe(200);
  expect(player.data.state).toEqual({ creed: "Shared oath", unrendered: "Keep old values" });
  expect(JSON.stringify(player.data)).not.toContain("$director.");
  expect(JSON.stringify(player.data)).not.toContain("SECRET_TARGET_ALPHA");
  expect(player.data.definition.sections.some((section: { visibility?: string }) => section.visibility === "gm")).toBe(
    false
  );
  expect(stored().group_json).toBe(JSON.stringify(values));
});
it("filters selected and generic player previews without changing concurrent GM reads", async () => {
  const [selected, generic, gm] = await Promise.all([
    request(851, "GET", undefined, "852"),
    request(851, "GET", undefined, "generic"),
    request(851)
  ]);
  for (const result of [selected, generic]) {
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.data)).not.toContain("SECRET_TARGET_ALPHA");
    expect(JSON.stringify(result.data)).not.toContain("$director.");
  }
  expect(gm.data.state).toEqual(values);
});
it("keeps private values hidden after their declaration or originating module disappears", async () => {
  registerSystem({
    ...bundle.system,
    groupPage: {
      ...bundle.system.groupPage!,
      sections: bundle.system.groupPage!.sections.filter((section) => section.visibility !== "gm")
    }
  });
  expect((await request(851)).data.state).toEqual(values);
  expect((await request(852)).data.state).toEqual({ creed: "Shared oath", unrendered: "Keep old values" });
  expect(stored().group_json).toBe(JSON.stringify(values));
});
it("refuses player/preview/outsider writes and stale Director saves without changing either state", async () => {
  const before = stored();
  expect((await request(852, "PATCH", { state: { "$director.need": 99 }, revision: 3 })).status).toBe(403);
  expect((await request(851, "PATCH", { state: values, revision: 3 }, "852")).status).toBe(403);
  expect((await request(853)).status).toBe(404);
  expect((await request(853, "PATCH", { state: values, revision: 3 })).status).toBe(404);
  expect((await request(851, "PATCH", { state: values, revision: 2 })).status).toBe(409);
  expect(stored()).toEqual(before);
});
it("saves manual Director values atomically without changing shared counters", async () => {
  const changed = { ...values, "$director.need": -1, "$director.notes": "Manual over-range review" };
  const result = await request(851, "PATCH", { state: changed, revision: 3 });
  expect(result.status).toBe(200);
  expect(result.data).toMatchObject({ revision: 4, state: changed });
  expect(JSON.parse(stored().group_json)).toEqual(changed);
  expect((await request(852)).data.state).toEqual({ creed: "Shared oath", unrendered: "Keep old values" });
});

it("preserves omitted Director values when a client sends only shared fields", async () => {
  const saved = await request(851, "PATCH", { state: { creed: "Updated oath" }, revision: 3 });
  expect(saved.status).toBe(200);
  expect(saved.data.state).toEqual({
    creed: "Updated oath",
    "$director.need": 13,
    "$director.notes": "SECRET_TARGET_ALPHA",
    "$director.disabled-module.counter": 8
  });
  expect((await request(852)).data.state).toEqual({ creed: "Updated oath" });

  const cleared = await request(851, "PATCH", {
    state: { ...saved.data.state, "$director.notes": "" },
    revision: saved.data.revision
  });
  expect(cleared.status).toBe(200);
  expect(JSON.parse(stored().group_json)["$director.notes"]).toBe("");
});

it("enforces the group size limit after retaining omitted Director values", async () => {
  db.prepare("UPDATE room_state SET group_json = ? WHERE room_id = ?").run(
    JSON.stringify({ "$director.notes": "a".repeat(180_000) }),
    roomId
  );
  const before = stored();
  const saved = await request(851, "PATCH", { state: { creed: "b".repeat(80_000) }, revision: 3 });
  expect(saved.status).toBe(400);
  expect(saved.data.error).toMatch(/too large/);
  expect(stored()).toEqual(before);
});
it("refuses declaration/namespace mismatches at installation and after composition", () => {
  for (const change of ["public-secret", "private-public"]) {
    const invalid = structuredClone(bundle);
    const section = invalid.system.groupPage!.sections.at(-1)!;
    if (change === "public-secret") delete section.visibility;
    else section.fields = [{ ...section.fields[0], key: "public-need" }];
    expect(() => refuseUninstallableBundle(invalid)).toThrow(/Director group fields require/);
  }
  const page: GroupPageDefinition = { sections: [{ id: "shared", label: "Shared", fields: [] }] };
  expect(() =>
    composeGroupPage(
      page,
      [],
      [
        {
          mechanic: "need",
          variant: "one",
          requires: [],
          groupPageChanges: {
            fields: [{ sectionId: "shared", field: { key: "$director.need", label: "Need", kind: "number" } }]
          }
        }
      ]
    )
  ).toThrow(/Director group fields require/);
  const frozen = Object.freeze({ ...values });
  expect(groupStateForReader(frozen, "player")).toEqual({ creed: "Shared oath", unrendered: "Keep old values" });
  expect(frozen).toEqual(values);
});
