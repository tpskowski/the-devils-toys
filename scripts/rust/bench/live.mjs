// A GM and ten players each hold two real /ws connections. Sample both
// protocol pongs and application-level scene ping echoes while the room
// posts rolls and reads its history. Bound each user's in-flight
// HTTP work so an overloaded host cannot consume the benchmark client.
import { WebSocket } from "ws";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { api, stats, round } from "./common.mjs";
import assert from "node:assert/strict";
export async function activeTable(ctx, { physical = false } = {}) {
  const expected = new Map();
  const delivered = [];
  const signature = (animation) => [animation.total, animation.physics.frames.length].join("/");
  let deliveries = 0;
  let duplicates = 0;
  const roomId = Number(ctx.room.split("/").at(-1));
  const sockets = [];
  const drops = [];
  const failureCounts = {};
  function failed(name) {
    failureCounts[name] = (failureCounts[name] ?? 0) + 1;
    failures++;
  }
  function httpFailure(error) {
    if (error.name === "TimeoutError") return "timeout";
    const status = /^Unexpected HTTP (\d{3}) during benchmark$/.exec(error.message);
    if (status) return "http" + status[1];
    if (error.code === "ERR_ASSERTION") return "bad-response";
    const code = error.cause?.code;
    return typeof code === "string" && /^[A-Z0-9_]{2,30}$/.test(code) ? code : "transport";
  }
  let stopping = false;
  const pongs = [],
    echoes = [],
    reads = [],
    rolls = [];
  const pending = new Map();
  const events = new Map();
  let sequence = 0,
    queued = 0,
    maxCarriedOver = 0,
    maxUnansweredPings = 0,
    peak = 0,
    skipped = 0,
    failures = 0,
    rounds = 0;
  const started = performance.now();
  async function join(user) {
    const socket = new WebSocket(ctx.base.replace("http:", "ws:") + "/ws", { headers: { cookie: user.cookie } });
    sockets.push(socket);
    const received = new Map();
    if (physical) delivered.push(received);
    const ready = Promise.withResolvers();
    socket.on("close", () => {
      if (!stopping) drops.push(1);
    });
    socket.on("error", () => {
      if (!stopping) failed("socket");
    });
    socket.on("message", (data) => {
      const frame = JSON.parse(data);
      if (physical && frame.type === "dice-roll") {
        const { animation } = frame;
        if (received.has(animation.id)) duplicates++;
        else if (!animation.physics?.frames?.length) failed("bad-replay");
        else {
          received.set(animation.id, signature(animation));
          deliveries++;
        }
      }
      if (frame.type === "presence" && frame.members.some((m) => m.accountId === user.account.id && m.online))
        ready.resolve();
      if (frame.type === "scene-ping" && socket === sockets[0]) {
        const id = Math.round(frame.ping.x * 1_000_000);
        if (events.has(id)) {
          echoes.push(performance.now() - events.get(id));
          events.delete(id);
        }
      }
    });
    socket.on("pong", (data) => {
      const id = Number(data.toString());
      if (pending.has(id)) {
        pongs.push(performance.now() - pending.get(id));
        pending.delete(id);
      }
    });
    await once(socket, "open", { signal: AbortSignal.timeout(10000) });
    socket.send(JSON.stringify({ type: "join", roomId }));
    const timer = setTimeout(() => ready.reject(Error("Presence timeout")), 10000);
    try {
      await ready.promise;
    } finally {
      clearTimeout(timer);
    }
  }
  const close = () => {
    stopping = true;
    for (const s of sockets) s.terminate();
  };
  try {
    for (const user of ctx.users) {
      await join(user);
      await join(user);
    }
  } catch (e) {
    close();
    throw e;
  }
  const busy = new Set();
  function send() {
    rounds++;
    maxCarriedOver = Math.max(maxCarriedOver, busy.size);
    maxUnansweredPings = Math.max(maxUnansweredPings, pending.size);
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const id = ++sequence;
      pending.set(id, performance.now());
      socket.ping(String(id));
    }
    if (sockets[0].readyState === WebSocket.OPEN) {
      events.set(sequence, performance.now());
      sockets[0].send(JSON.stringify({ type: "scene-ping", x: sequence / 1_000_000, y: 0.5 }));
    }
    for (const [index, user] of ctx.users.entries()) {
      if (busy.has(index)) {
        skipped++;
        continue;
      }
      const roll = (index + rounds) % 5 === 0;
      busy.add(index);
      peak = Math.max(peak, ++queued);
      const t = performance.now();
      api(ctx, ctx.room + (roll ? "/rolls" : "/messages"), roll ? { expression: "2d6" } : undefined, user)
        .then((value) => {
          if (roll) {
            assert.equal(value.diceAnimations.length, physical ? 1 : 0);
            if (physical) {
              const [animation] = value.diceAnimations;
              assert.equal(animation.total, value.roll.total);
              assert.equal(animation.physics.frames.at(-1).length, 14);
              assert(!expected.has(animation.id));
              expected.set(animation.id, signature(animation));
            }
          } else assert(Array.isArray(value.messages));
          (roll ? rolls : reads).push(performance.now() - t);
        })
        .catch((error) => {
          failed(httpFailure(error));
        })
        .finally(() => {
          busy.delete(index);
          queued--;
        });
    }
  }
  const loadStart = performance.now();
  send();
  const timer = setInterval(send, 200);
  return async () => {
    clearInterval(timer);
    const deadline = performance.now() + 10000;
    while (
      (events.size || pending.size || busy.size || deliveries < expected.size * sockets.length) &&
      performance.now() < deadline
    )
      await delay(10);
    const summary = {
      users: ctx.users.length,
      tabs: sockets.length,
      joinMs: round(loadStart - started),
      activeMs: round(performance.now() - loadStart),
      rounds,
      peakClientRequests: peak,
      maxCarriedOver,
      maxUnansweredPings,
      skippedRequests: skipped,
      failed: failures,
      failureCounts,
      connectionsLost: drops.length,
      pendingRequests: busy.size,
      pongsMissing: pending.size,
      echoesMissing: events.size,
      pongMs: stats(pongs),
      sceneMs: stats(echoes),
      historyMs: stats(reads),
      rollMs: stats(rolls)
    };
    if (physical) {
      let missing = 0,
        unexpected = 0,
        mismatched = 0;
      for (const received of delivered) {
        for (const [id, replay] of expected) {
          if (!received.has(id)) missing++;
          else if (received.get(id) !== replay) mismatched++;
        }
        for (const id of received.keys()) if (!expected.has(id)) unexpected++;
      }
      summary.replays = { deliveries, missing, duplicates, unexpected, mismatched };
    }
    close();
    return summary;
  };
}
