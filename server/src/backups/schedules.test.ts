import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { db } from "../db.js";
import { installToybox } from "../test-fixture.js";
import { data, newId } from "./files.js";
import { catalog, defaults, job, save, setSettings } from "./policy.js";
import { runDue } from "./operations.js";

it("catches up in dependency order, rehearses and retries only the failed slot", async () => {
  installToybox();
  const sunday = Date.parse("2026-12-27T05:00:00Z");
  const monday = sunday + 86400000;
  const run = (at: number) => job("run-due", (state, scratch) => runDue(state, scratch, at));
  setSettings(catalog(), { ...defaults, enabled: true, jobs: defaults.jobs.slice().reverse() }, sunday - 14 * 86400000);
  const results = await run(sunday);
  expect(results.map((r) => [r.job, r.ok])).toEqual([
    ["weekly", true],
    ["daily", true],
    ["test", true]
  ]);
  const [full, daily, test] = results.map((r) => {
    if (!r.ok || !r.entry) throw Error("Expected a completed job");
    return r.entry;
  });
  expect(full).toMatchObject({ profile: "full", reason: "scheduled", status: "complete", protected: false });
  expect(daily).toMatchObject({ profile: "differential", base: full.id, status: "complete" });
  expect(test.id).toBe(daily.id);
  expect(await run(sunday + 5000)).toEqual([]);
  expect(catalog().entries).toHaveLength(2);

  // A queued operation suspends scheduling. A missing upload fails closed,
  // then the delayed retry creates one differential against the same base.
  const state = catalog();
  save({ ...state, pending: { id: full.id, digest: "test", token: "test", by: 1, until: "2099-01-01T00:00:00Z" } });
  expect(await run(monday)).toEqual([]);
  save(state);
  db.exec(`
    INSERT INTO accounts(id,username,password_hash,is_admin,account_role) VALUES(1,'admin','hash',1,'admin');
    INSERT INTO rooms(id,name,slug,system,theme,created_by) VALUES(1,'Session','session','toybox','used',1);
    INSERT INTO room_state(room_id) VALUES(1);
    INSERT INTO media(room_id,uploaded_by,kind,filename,stored_name,mime_type,size)
    VALUES(1,1,'reference','memo.md','memo.md','text/markdown',4);`);
  expect(await run(monday)).toMatchObject([{ job: "daily", ok: false, problem: expect.stringMatching(/Missing/) }]);
  expect(catalog().history[0]).toMatchObject({ ok: false, action: "daily" });
  expect(catalog().entries).toHaveLength(2);
  fs.writeFileSync(path.join(data, "uploads", "memo.md"), "text");
  const mixed = catalog();
  const foreign = {
    ...mixed.entries.find((e) => e.id === full.id)!,
    id: newId(),
    instance: "foreign",
    created: "2099-01-01T00:00:00.000Z"
  };
  mixed.entries.unshift(foreign);
  save(mixed);
  expect(await run(monday + 299999)).toEqual([]);
  expect(await run(monday + 300000)).toMatchObject([
    { job: "daily", ok: true, entry: { profile: "differential", base: full.id, status: "complete" } }
  ]);
  expect(catalog().jobs.daily.retry).toBeUndefined();
  expect(await run(monday + 300001)).toEqual([]);

  // A later successful rehearsal must not hide failure of the backup job.
  fs.unlinkSync(path.join(data, "uploads", "memo.md"));
  expect(await run(sunday + 7 * 86400000)).toMatchObject([
    { job: "weekly", ok: false },
    { job: "daily", ok: false },
    { job: "test", ok: true }
  ]);
  expect(catalog().entries.find((e) => e.id === foreign.id)?.status).toBe("complete");
}, 30000);
