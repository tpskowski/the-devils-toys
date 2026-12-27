// Opt-in observer used by the existing smoke tests. The verifier has no
// connection to SQLite or HTTP. Only selected response bodies and frames
// reach it over stdin. Keep credentials, cookies and raw responses out of logs.
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

function difference(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return a === 0 && b === 0 ? " (negative zero)" : "";
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!isDeepStrictEqual(a[key], b[key]))
      return "." + (/^[a-zA-Z0-9_]+$/.test(key) ? key : "*") + difference(a[key], b[key]);
  }
  return "";
}

export function observeWire(binary) {
  const samples = [];
  const counts = new Map();
  const add = (name, value, label = name) => {
    if (value === undefined || value === null) return;
    const n = counts.get(label) ?? 0;
    // Bound memory for long-running tests, in particular dice animations.
    if (n >= (name === "HelpPayload" ? 1 : 24)) return;
    counts.set(label, n + 1);
    samples.push([name, structuredClone(value)]);
  };
  const many = (name, values) => {
    if (Array.isArray(values)) for (const value of values) add(name, value);
  };
  function http(url, body) {
    if (!body || typeof body !== "object") return;
    const path = url.split("?")[0];
    if (path === "/api/maintenance" && "enabled" in body) add("MaintenanceStatus", body);
    if (path === "/api/management/maintenance" && "enabled" in body) add("MaintenanceState", body);
    if (path.endsWith("/private-rolls/clear-preview") && "lastId" in body) add("PrivateRollClearPreview", body);
    if (path === "/api/help") add("HelpPayload", body);
    if (["/api/me", "/api/login", "/api/setup"].includes(path) || path.endsWith("/redeem"))
      add("Account", body.account);
    if (path === "/api/rooms") many("RoomSummary", body.rooms);
    if (path === "/api/room-config/rooms") many("RoomConfigRoom", body.rooms);
    if (/^\/api\/room-config\/\d+$/.test(path)) add("RoomConfigPayload", body);
    if (path === "/api/table-tags") {
      many("TagWithUsage", body.tags);
      add("TableTagDefinition", body.tag);
    }
    if (path === "/api/table-sets" || /\/rooms\/\d+\/tables$/.test(path)) many("RollTableSet", body.sets);
    if (!/^\/api\/rooms\/\d+/.test(path)) return;
    if (path.endsWith("/media") && "library" in body) add("RoomMediaState", body);
    if (body.media?.filename) add("MediaAsset", body.media);
    if (body.track?.filename) add("MediaAsset", body.track);
    if (path.endsWith("/audio") && "tracks" in body) add("RoomAudioState", body);
    if (path.includes("/audio")) add("AudioPlaybackState", body.playback);
    if (body.playlist?.trackIds) add("RoomPlaylist", body.playlist);
    if (path.endsWith("/tables/roll")) {
      add("TableRollResult", body.roll);
      many("TableRollResult", body.followUps);
    }
    if (path.includes("/tables/") && body.table?.rows) add("Table", body.table);
    if (path.includes("notation")) {
      add("MapNotation", body.notation);
      many("MapNotation", body.notations);
    }
    many("SystemOptionalRule", body.optionalRules);
    if (path.endsWith("/characters")) {
      add("CharacterSheetDefinition", body.sheetDefinition);
      many("CharacterVice", body.viceCatalogue);
      for (const list of Object.values(body.itemCatalogue ?? {})) many("CharacterItem", list);
      for (const choices of Object.values(body.entryCatalogues ?? {})) many("CharacterEntryOption", choices);
    }
    if (path.endsWith("/roulette")) many("CoreRoulettePending", body.pending);
    if (path.endsWith("/rolls/pending")) many("PendingMatchingResult", body.rolls);
    if (body.roll?.matchingPool?.successes) add("MatchingPoolResult", body.roll.matchingPool);
    add("MatchingRollProgress", body.matchingProgress);
    add("KeptMatchingResult", body.message?.keptMatchingResult);
    many("PresenceMember", body.presence);
    if (path.includes("/calendar") || /^\/api\/rooms\/\d+$/.test(path))
      add("Calendar", body.calendar ?? body.room?.calendar);
    if (path.includes("/calendar/") && body.entry?.cadence) add("Event", body.entry);
    if (body.message?.roomId) add("ChatMessage", body.message);
    many("ChatMessage", body.messages);
  }
  function finish() {
    if (!samples.length) return;
    const result = spawnSync(binary, ["--verify"], {
      input: JSON.stringify(samples),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error(result.stderr || "Wire verification failed.");
    const values = JSON.parse(result.stdout);
    if (values.length !== samples.length) throw Error("Missing responses from wire verifier");
    samples.forEach(([name, value], index) => {
      if (!isDeepStrictEqual(value, values[index]))
        throw Error("Wire round trip changed " + name + difference(value, values[index]) + " at sample " + index);
    });
    console.log("Wire round trips", samples.length, JSON.stringify(Object.fromEntries(counts)));
  }
  return {
    http,
    document: add,
    finish,
    frame: (frame) => add("ServerEvent", frame, "ws." + frame.type),
    command: (command) => add("ClientCommand", command, "command." + command.type)
  };
}
