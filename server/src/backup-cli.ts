import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { generateKey } from "./backups/archive.js";
import { data, idPattern, publicError, readJson } from "./backups/files.js";
import { profile } from "./backups/manifest.js";
import { create, importArchive, previousBuild, runDue, sourceFor, mirrorArchive } from "./backups/operations.js";
import {
  dashboard,
  history,
  job,
  lookup,
  pending,
  legacyPendingFile,
  prune,
  removeEntry,
  setSettings,
  settings
} from "./backups/policy.js";
import { prepareRollback, promote, recoverSwitch } from "./backups/promote.js";
import { restore, applyPending } from "./backups/restore.js";
import { serviceLock } from "./backups/runtime.js";
import { refuseUnisolatedTestDatabase } from "./test-data-guard.js";

const help = `TDT backup and recovery — use npm run backup -- <command>
  list | settings | configure <settings.json> | run-due | prune
  create [full|differential|compact|database] [--label NAME] [--logs] [--room ID]
  verify <ID|FILE> [--base FILE] [--assets DIR] [--room ID]
  restore <ID|FILE> [--base FILE] [--assets DIR] [--room ID] [--to EMPTY_DIR | --replace]
  rollback <ID> --replace | recover-switch | cancel
  import <FILE> | mirror <ID> | delete <ID> | keygen <FILE>

Paths are relative to the directory where you ran npm. Restore defaults to preview.
Stop both services before --replace. Only open backups you trust.
A named room point contains private server data and can only restore its named room.`;

function positive(value?: string) {
  if (value === undefined) return;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error("Expected a positive numeric ID.");
  return Number(value);
}
const resolve = (p: string) => path.resolve(process.env.INIT_CWD || process.cwd(), p);

async function main() {
  refuseUnisolatedTestDatabase();
  const {
    positionals: [command, arg, ...extra],
    values
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean" },
      room: { type: "string" },
      logs: { type: "boolean" },
      label: { type: "string" },
      to: { type: "string" },
      replace: { type: "boolean" },
      base: { type: "string" },
      assets: { type: "string" },
      digest: { type: "string" },
      by: { type: "string" }
    }
  });
  if (!command || values.help || command === "help") return help;
  if (extra.length) throw Error(help);
  // parseArgs knows the union of all flags. Reject any that this command
  // would ignore, especially scope and destination on an offline rollback.
  const allowed = new Map<string, string[]>([
    ["create", ["room", "logs", "label"]],
    ["verify", ["room", "base", "assets", "digest"]],
    ["restore", ["room", "base", "assets", "to", "replace", "digest"]],
    ["queue", ["room", "digest", "by"]],
    ["rollback", ["replace"]]
  ]);
  for (const key of Object.keys(values)) {
    if (!allowed.get(command)?.includes(key)) throw Error(command + " does not accept --" + key + ".");
  }
  if (values.to !== undefined && (!values.to.trim() || values.replace))
    throw Error("Choose an empty --to directory or --replace.");
  const roomId = positive(values.room);
  if (command === "list") return dashboard();
  if (command === "settings") return settings();
  if (command === "keygen" && arg) {
    generateKey(resolve(arg));
    return { created: true };
  }
  if (command === "recover-switch") {
    const lock = serviceLock(data, true);
    try {
      return { recovered: recoverSwitch(data) };
    } finally {
      lock.close();
    }
  }
  return job(command, async (state, scratch) => {
    if (command === "cancel") {
      fs.rmSync(legacyPendingFile, { force: true });
      delete state.pending;
      history(state, command, true, "Cancelled pending restore.");
      return { cancelled: true };
    }
    if (command === "apply-pending") return applyPending(state, scratch);
    if (command === "configure" && arg) return setSettings(state, readJson(resolve(arg), null));
    if (command === "run-due") {
      const results = await runDue(state, scratch);
      if (results.some((r) => !r.ok)) process.exitCode = 2;
      return results;
    }
    if (command === "prune") return { removed: await prune(state, settings()) };
    if (command === "delete" && arg) {
      await removeEntry(state, arg);
      history(state, command, true, "Removed " + arg);
      return { removed: true };
    }
    if (command === "mirror" && arg) {
      await mirrorArchive(state, lookup(state, arg));
      return { mirrored: lookup(state, arg).mirrored };
    }
    if ((command === "import" || command === "import-encrypted") && arg)
      return importArchive(state, scratch, resolve(arg), command === "import-encrypted");
    if (command === "before-upgrade" || command === "before-system") {
      const upgrade = command === "before-upgrade";
      return create(
        state,
        scratch,
        {
          profile: "full",
          label: upgrade ? "Before application upgrade" : "Before system change " + (arg ?? ""),
          build: upgrade ? previousBuild() : undefined
        },
        upgrade ? "upgrade" : "system"
      );
    }
    if (command === "create") {
      const mode = profile.parse(arg ?? (roomId ? "differential" : "full"));
      if (roomId && (mode === "compact" || mode === "database"))
        throw Error("Room restore points need a full or differential backup.");
      return create(
        state,
        scratch,
        { profile: mode, roomId, logs: values.logs, label: values.label },
        roomId ? "room" : "manual"
      );
    }
    if (command === "rollback" && arg && values.replace) {
      if (pending(state)) throw Error("Cancel the pending restore before rolling back.");
      const lease = serviceLock(data, true);
      try {
        const stage = path.join(scratch, "rollback");
        const room = await prepareRollback(data, arg, stage);
        const rollback = promote(data, stage, room);
        history(state, command, true, "Rolled back to " + arg + ". Previous generation " + rollback);
        return { applied: true, rollback };
      } finally {
        lease.close();
      }
    }
    if (["verify", "restore", "queue"].includes(command) && arg) {
      const entry = idPattern.test(arg) ? arg : undefined;
      if (command === "queue" && (!entry || !values.by || !values.digest))
        throw Error("Review the backup before requesting a restore.");
      if (values.replace && pending(state)) throw Error("Cancel the pending restore before replacing the server.");
      const source = entry ? sourceFor(state, entry) : { file: resolve(arg) };
      const details = await restore(
        state,
        scratch,
        {
          ...source,
          ...(values.base ? { base: resolve(values.base) } : {}),
          assets: values.assets ? resolve(values.assets) : undefined
        },
        {
          entry,
          roomId,
          queueBy: command === "queue" ? positive(values.by) : undefined,
          digest: values.digest,
          to: values.to ? resolve(values.to) : undefined,
          replace: values.replace
        }
      );
      if (details.status !== "complete") process.exitCode = 2;
      return details;
    }
    throw Error(help);
  });
}

try {
  const result = await main();
  console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
} catch (error) {
  console.error(publicError(error));
  process.exitCode = 1;
}
