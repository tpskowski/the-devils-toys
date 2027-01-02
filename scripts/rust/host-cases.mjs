// Black-box rehearsal shared by the extracted application and the container.
// The caller owns the disposable data directory or temporary volume.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { WebSocket } from "ws";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const deadline = () => AbortSignal.timeout(30000);
export async function call(base, route, options = {}, status = 200) {
  const response = await fetch(base + route, { signal: deadline(), ...options });
  assert.equal(response.status, status, route + " returned " + response.status);
  return response;
}
export async function login(base, username, password, setup = false) {
  const res = await call(
    base,
    setup ? "/api/setup" : "/api/login",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    },
    setup ? 201 : 200
  );
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  assert(cookie);
  assert.equal((await res.json()).account.username, username);
  return cookie;
}

export async function verifySession(base, editor, state, expectDiscovery = true) {
  const headers = { cookie: state.cookie };
  for (const service of [base, editor]) {
    const me = await (await call(service, "/api/me", { headers })).json();
    assert.equal(me.account.username, state.username);
    const page = await call(service, "/");
    assert.match(await page.text(), /id="root"/);
  }
  const link = await (await call(base, "/api/tables-app", { headers })).json();
  assert.equal(link.running, expectDiscovery);
  const res = await (await call(base, "/api/rooms", { headers })).json();
  assert(res.rooms.some((r) => r.id === state.id && r.system === "toybox"));
  const history = await (await call(base, state.prefix + "/messages", { headers })).json();
  assert(history.messages.some((m) => m.kind === "roll"));
  const image = await call(base, state.media.url, { headers });
  assert.equal(digest(new Uint8Array(await image.arrayBuffer())), state.sha256);
  return link;
}

export async function trial(base, editor, fixture = FIXTURE_SYSTEM, expectDiscovery = true) {
  const username = "SampleAdmin",
    password = randomBytes(20).toString("hex");
  const cookie = await login(base, username, password, true);
  const send = async (route, data) => {
    const form = data instanceof FormData;
    const res = await call(
      base,
      "/api/" + route,
      {
        method: "POST",
        headers: form ? { cookie } : { cookie, "content-type": "application/json" },
        body: form ? data : JSON.stringify(data)
      },
      201
    );
    return res.json();
  };
  const bundle = new FormData();
  bundle.append("bundle", new Blob([(await bundleSystemRepo(fixture)).zip]), "test.devilsystem.zip");
  await send("admin/systems", bundle);
  const { room } = await send("rooms", { name: "Trial Café", system: "toybox" });
  const url = "rooms/" + room.id;
  const socket = new WebSocket(base.replace(/^http/, "ws") + "/ws", { headers: { cookie }, handshakeTimeout: 10000 });
  const events = [];
  const wait = async (match) => {
    for (let i = 0; i < 500; i++) {
      if (events.some(match)) return;
      await sleep(20);
    }
    throw Error("Missing WebSocket event");
  };
  socket.on("message", (b) => events.push(JSON.parse(b.toString())));
  try {
    await once(socket, "open", { signal: deadline() });
    socket.send(JSON.stringify({ type: "join", roomId: room.id }));
    await wait((e) => e.type === "presence");
    const { message } = await send(url + "/messages", { body: "/roll 2d6+1" });
    assert.equal(message.kind, "roll");
    await wait((e) => e.type === "message" && e.message.id === message.id);
  } finally {
    socket.terminate();
  }
  const upload = new FormData();
  const png = await readFile("docs/guide/images/chat.png");
  upload.append("file", new Blob([png], { type: "image/png" }), "test-map.png");
  upload.append("kind", "map");
  const { media } = await send(url + "/media", upload);
  const preview = await call(base, media.thumbnailUrl, { headers: { cookie } });
  assert.equal(preview.headers.get("content-type"), "image/webp");
  assert((await preview.arrayBuffer()).byteLength > 100);
  const campaign = await call(base, "/api/" + url + "/campaign/export", { headers: { cookie } });
  const entries = unzipSync(new Uint8Array(await campaign.arrayBuffer()));
  assert(entries["manifest.json"]);
  assert(Object.values(entries).some((bytes) => digest(bytes) === digest(png)));
  const state = { id: room.id, prefix: "/api/" + url, username, password, cookie, media, sha256: digest(png) };
  const link = await verifySession(base, editor, state, expectDiscovery);
  return { ...state, link };
}
