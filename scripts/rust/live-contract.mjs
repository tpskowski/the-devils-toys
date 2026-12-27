// Exercise real browser-style tabs. Presence is immediate, the departure
// notice is delayed, and revocation must interrupt every tab of one session.
import { compare } from "./room-cases.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
await compare("socket lifetimes", async ({ connect, login, room, gm, player, waitFor, save, sleep, post, get }) => {
  const host = await connect(gm.cookie, room);
  const watcher = await connect(gm.cookie, room, { mode: "watch" });
  const pulses = [];
  host.socket.on("ping", () => pulses.push({ time: performance.now() }));
  const seat = (online) => (event) =>
    event.type === "presence" && event.members.some((m) => m.accountId === player.account.id && m.online === online);
  const notices = () => host.events.filter((e) => e.type === "presence-notice").map((e) => e.message.body);
  const first = await connect(player.cookie, room);
  const second = await connect(player.cookie, room);
  await waitFor(host.events, seat(true));
  assert.equal(notices().length, 1);
  save("joined once", notices());
  const disconnect = async (tab) => {
    const closed = once(tab.socket, "close", { signal: AbortSignal.timeout(5000) });
    tab.socket.close(1000);
    await closed;
  };
  const since = host.events.length;
  await disconnect(first);
  await disconnect(second);
  await waitFor(host.events, (e) => host.events.indexOf(e) >= since && seat(false)(e), "offline after last tab");
  const from = host.events.length;
  const rejoined = await connect(player.cookie, room);
  await waitFor(host.events, (e) => host.events.indexOf(e) >= from && seat(true)(e), "reconnected tab");
  const sibling = await connect(player.cookie, room);
  const separate = await login(player.account.username, "example-player-password");
  const other = await connect(separate.cookie, room);
  // A connection started after a server heartbeat can wait the full period.
  // Also allow the 10 s departure timer to run while this player is online.
  await Promise.all([sleep(10500), waitFor(pulses, () => true, "server heartbeat", { timeoutMs: 31000 })]);
  assert.equal(notices().length, 1);
  assert(!watcher.events.some((e) => e.type === "presence" || e.type === "presence-notice"));
  save("rejoined within grace", notices());
  const logout = [rejoined, sibling].map((tab) => once(tab.socket, "close", { signal: AbortSignal.timeout(5000) }));
  const loggedOut = Promise.all(logout);
  await post("/api/logout", {}, 204, player);
  const codes = (await loggedOut).map(([code, reason]) => [code, String(reason)]);
  assert.deepEqual(codes, [
    [4001, "Session revoked"],
    [4001, "Session revoked"]
  ]);
  save("revoked tabs", codes);
  await get("/api/me", player, 401);
  assert.equal(other.socket.readyState, 1);
  save("separate session", await get("/api/me", separate));
  const current = host.events.filter((e) => e.type === "presence").at(-1);
  assert(seat(true)(current));
});
