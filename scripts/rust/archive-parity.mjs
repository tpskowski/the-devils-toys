// node --import tsx scripts/rust/archive-parity.mjs <rust binary> [importer repo]
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { unzipSync } from "fflate";

const [binary, importer] = process.argv.slice(2);
assert.ok(binary, "Supply the path to devils-toys");
const dir = mkdtempSync(path.join(tmpdir(), "devils-port-export-"));
process.env.DEVILS_TOYS_DATA_DIR = dir;
process.env.DEVILS_TOYS_SYSTEM_CATALOG_URL = "";
let db;
try {
  const { config } = await import("../../server/src/config.ts");
  assert.equal(config.dataDir, dir);
  ({ db } = await import("../../server/src/db.ts"));
  const { installToybox } = await import("../../server/src/test-fixture.ts");
  const { exportRoomCampaign, planRoomCampaign } = await import("../../server/src/campaign-export.ts");
  const { stageCampaignArchive } = await import("../../server/src/campaign-staging.ts");
  const { DIRECTOR_GROUP_PREFIX } = await import("../../shared/src/group-privacy.ts");
  installToybox();
  db.exec(`INSERT INTO accounts (id, username, password_hash, is_admin, account_role) VALUES (1, 'Sample', '', 1, 'admin');
      INSERT INTO rooms (id, name, system, theme, created_by) VALUES (1, 'Sample', 'toybox', 'grim', 1);
      INSERT INTO custom_npcs (room_id,created_by,name,statblock_json) VALUES (1,1, 'Tester','{"hp":5}')`);
  const add = db.prepare(
    "INSERT INTO media(room_id,uploaded_by,kind,category,filename,display_name,stored_name,mime_type,size) VALUES(1,1,'scene','map',?,?,?,'image/png',?)"
  );
  for (let i = 0; i < 3; i++) {
    const data = Buffer.alloc(1234567 + i, i + 1);
    Buffer.from("89504e470d0a1a0a", "hex").copy(data);
    const name = "file-" + i + ".png";
    writeFileSync(path.join(dir, "uploads", name), data);
    add.run(name, "Duplicate", name, data.length);
  }
  for (const version of [3, 4]) {
    const state = version === 3 ? {} : { [DIRECTOR_GROUP_PREFIX + "sample"]: "test" };
    db.prepare("INSERT OR REPLACE INTO room_state (room_id,group_json) VALUES (1,?)").run(JSON.stringify(state));
    const expected = unzipSync(exportRoomCampaign(1).archive);
    const plan = planRoomCampaign(1);
    const job = path.join(dir, String(version));
    mkdirSync(path.join(job, "files"), { recursive: true });
    writeFileSync(path.join(job, "plan.json"), JSON.stringify(plan.files));
    for (const { upload } of Object.values(plan.files)) {
      if (upload) linkSync(path.join(dir, "uploads", upload), path.join(job, "files", upload));
    }
    execFileSync(binary, ["pack-job", job]);
    const file = path.join(job, "campaign.zip");
    const actual = unzipSync(readFileSync(file));
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
    for (const key in actual) {
      if (key === "manifest.json") {
        const stripTime = (bytes) => ({ ...JSON.parse(new TextDecoder().decode(bytes)), exportedAt: null });
        assert.deepEqual(stripTime(actual[key]), stripTime(expected[key]));
      } else assert.deepEqual(actual[key], expected[key], key);
    }
    const staged = stageCampaignArchive(file, { roomId: 1, accountId: 1, archiveName: plan.filename });
    assert.equal(staged.campaign.manifest.bundleVersion, version);
    assert.deepEqual(staged.campaign.room.groupState ?? {}, state);
    if (importer) {
      const { check } = await import(pathToFileURL(path.resolve(importer, "tools/check.mjs")).href);
      assert.deepEqual(check(staged.directory).problems, []);
    }
    console.log("Campaign v" + version + " passed, " + Object.keys(expected).length + " files");
  }
} finally {
  db?.close();
  rmSync(dir, { recursive: true, force: true });
}
