import { execFile } from "node:child_process";
import { promisify } from "node:util";
import bcrypt from "bcryptjs";
import { expect, it } from "vitest";
import { db } from "./db.js";
import { projectFile } from "./paths.js";

const execute = promisify(execFile);
const initialPassword = " initial test password ";
function ensure(username: string, role: string, password = "") {
  const native = process.env.DEVILS_TEST_ACCOUNTS_BIN;
  return execute(
    native ?? process.execPath,
    [
      ...(native ? ["accounts"] : ["--import", "tsx", projectFile("server/src/accounts-cli.ts")]),
      "ensure",
      username,
      "--role",
      role,
      "--password-env",
      "TEST_INITIAL_PASSWORD"
    ],
    { env: { ...process.env, TEST_INITIAL_PASSWORD: password } }
  );
}

it("can retry concurrent provisioning and preserves credentials, role and sessions", async () => {
  const results = await Promise.all([
    ensure("Director", "admin", initialPassword),
    ensure("Director", "admin", initialPassword)
  ]);
  expect(results.filter(({ stdout }) => stdout.includes("Created Director"))).toHaveLength(1);
  const query = db.prepare("SELECT id, password_hash, account_role, is_admin FROM accounts WHERE username = ?");
  const account = query.get("Director")!;
  expect(account).toMatchObject({ account_role: "admin", is_admin: 1 });
  expect(await bcrypt.compare(initialPassword, String(account.password_hash))).toBe(true);
  db.prepare("INSERT INTO sessions (id, account_id, expires_at) VALUES ('existing', ?, '2099-01-01')").run(account.id);

  await ensure("director", "admin");
  await expect(ensure("Director", "player")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("already has role admin")
  });
  expect(query.get("Director")).toEqual(account);
  expect(db.prepare("SELECT id FROM sessions WHERE account_id = ?").get(account.id)?.id).toBe("existing");
}, 30000);

it.each(["\n", "\r", "\r\n"])("rejects a line break (%j) in a provisioned secret", async (lineBreak) => {
  const result = ensure("Multiline", "gm", initialPassword + lineBreak);
  await expect(result).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("TEST_INITIAL_PASSWORD must be a single line")
  });
  await expect(result).rejects.toMatchObject({ stderr: expect.not.stringContaining(initialPassword) });
  expect(db.prepare("SELECT id FROM accounts WHERE username = 'Multiline'").get()).toBeUndefined();
});

it("preserves piped spaces for ensure and trims both piped reset entries", async () => {
  const native = process.env.DEVILS_TEST_ACCOUNTS_BIN;
  const cli = native ? ["accounts"] : ["--import", "tsx", projectFile("server/src/accounts-cli.ts")];
  const create = execute(native ?? process.execPath, [...cli, "ensure", "Warden", "--role", "gm"]);
  create.child.stdin!.end(`${initialPassword}\n${initialPassword}\n`);
  await create;
  const storedPassword = () =>
    String(db.prepare("SELECT password_hash FROM accounts WHERE username = 'Warden'").get()!.password_hash);
  expect(await bcrypt.compare(initialPassword, storedPassword())).toBe(true);

  const reset = execute(native ?? process.execPath, [...cli, "reset", "Warden"]);
  reset.child.stdin!.end(`${initialPassword}\n${initialPassword.trim()}\n`);
  await reset;
  expect(await bcrypt.compare(initialPassword.trim(), storedPassword())).toBe(true);
}, 30000);
