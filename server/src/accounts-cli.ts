/**
 * Account provisioning and recovery from the machine the server runs on.
 *
 *   npm run accounts -- ensure <username> --role <role> [--password-env <name>]
 *   npm run accounts list
 *   npm run accounts reset <username>
 *   npm run accounts delete <username>
 *
 * This deliberately answers to the filesystem rather than to a password:
 * whoever can read the database can already read every session token in it and
 * write any row they like. It grants no authority that a person with the
 * database did not already have. It does take care not to *hand out* any:
 *
 * - a password is never taken as an argument, because argv is visible to every
 *   other process on the machine and lands in shell history;
 * - it is requested twice with echo off, or read from a named variable for ensure;
 * - it is hashed at the same cost the application uses, and every existing
 *   session for a password reset is dropped, so a stolen cookie does not outlive the
 *   reset;
 * - nothing here ever prints a hash.
 */
import { parseArgs } from "node:util";
import { accountRoleSchema, usernameSchema } from "./account-schema.js";
import bcrypt from "bcryptjs";
import { createInterface } from "node:readline/promises";
import { all, db, one } from "./db.js";
import { config } from "./config.js";
import { maintenanceInput, readMaintenance, setMaintenance } from "./maintenance.js";
import { MAINTENANCE_MESSAGE_LIMIT } from "@devils-toys/shared";

/** The cost the application hashes with. Kept in step deliberately. */
const BCRYPT_COST = 12;
/** The same bounds the HTTP routes enforce, so the two cannot disagree. */
const MIN_PASSWORD = 14;
const MAX_PASSWORD = 128;

interface AccountRow {
  id: number;
  username: string;
  is_admin: number;
  account_role: string;
  created_at: string;
}

function accounts(): AccountRow[] {
  return all<AccountRow>("SELECT id, username, is_admin, account_role, created_at FROM accounts ORDER BY id");
}

/** `COLLATE NOCASE` on the column, so this matches the way signing in does. */
function findAccount(username: string) {
  return one<AccountRow>(
    "SELECT id, username, is_admin, account_role, created_at FROM accounts WHERE username = ?",
    username
  );
}

function adminCount() {
  return one<{ count: number }>("SELECT COUNT(*) AS count FROM accounts WHERE account_role = 'admin'")?.count ?? 0;
}

/**
 * Input comes from one of two places, and they are not the same problem.
 *
 * A terminal is asked question by question, with the echo off for a secret. A
 * pipe is read once, whole, and consumed a line at a time — because readline
 * over a pipe answers the first `question()` and then never resolves the second,
 * which fails by hanging rather than by saying anything. Two piped lines, for a
 * password and its confirmation, is exactly that case.
 */
let piped: string[] | undefined;
let reader: ReturnType<typeof createInterface> | undefined;

async function pipedLines() {
  if (piped) return piped;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  piped = Buffer.concat(chunks).toString("utf8").split(/\r?\n/);
  return piped;
}

function terminal() {
  reader ??= createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return reader;
}

export function closeInput() {
  reader?.close();
  reader = undefined;
}

/** The next line of piped input, or an empty string once it has run out. */
async function nextPipedLine() {
  return (await pipedLines()).shift() ?? "";
}

/**
 * Reads a secret without echoing it. Piped input is read as a plain line — there
 * is nothing to hide it from — so the command can be scripted without ever
 * putting a password in argv, where every other process on the machine can read
 * it and the shell writes it to history.
 */
async function askSecret(prompt: string, trimPipedInput: boolean): Promise<string> {
  if (!process.stdin.isTTY) {
    const line = await nextPipedLine();
    return trimPipedInput ? line.trim() : line;
  }

  const rl = terminal();
  process.stdout.write(prompt);
  const stream = process.stdout;
  const write = stream.write.bind(stream);
  // Everything typed between the prompt and the newline is the secret.
  stream.write = ((chunk: string, ...rest: unknown[]) =>
    typeof chunk === "string" && !chunk.includes("\n") ? true : write(chunk, ...(rest as []))) as typeof stream.write;
  try {
    return await rl.question("");
  } finally {
    stream.write = write;
    process.stdout.write("\n");
  }
}

async function askLine(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return (await nextPipedLine()).trim();
  return (await terminal().question(prompt)).trim();
}

function refuseUnusablePassword(password: string) {
  if (password.length < MIN_PASSWORD) throw new Error(`A password is at least ${MIN_PASSWORD} characters.`);
  if (password.length > MAX_PASSWORD) throw new Error(`A password is at most ${MAX_PASSWORD} characters.`);
}

function list() {
  const rows = accounts();
  if (!rows.length) {
    console.log("This server has no accounts. Use ensure or open it in a browser to create the first one.");
    return;
  }
  const width = Math.max(8, ...rows.map((row) => row.username.length));
  console.log(`${"ID".padStart(4)}  ${"USERNAME".padEnd(width)}  ROLE   CREATED`);
  for (const row of rows) {
    console.log(
      `${String(row.id).padStart(4)}  ${row.username.padEnd(width)}  ${row.account_role.padEnd(6)} ${row.created_at}`
    );
  }
  const admins = adminCount();
  console.log(`\n${rows.length} account${rows.length === 1 ? "" : "s"}, ${admins} admin${admins === 1 ? "" : "s"}.`);
}

async function confirmedPassword(command: "ensure" | "reset") {
  const password = await askSecret("New password: ", command === "reset");
  refuseUnusablePassword(password);
  const again = await askSecret("Again: ", command === "reset");
  if (password !== again) throw new Error("Those did not match. Nothing has been changed.");
  return password;
}

const ensureUsage = "npm run accounts -- ensure <username> --role <admin|gm|player> [--password-env <name>]";

async function ensure(args: string[]) {
  const [name, ...options] = args;
  const username = name?.trim();
  const { values } = parseArgs({
    args: options,
    options: { role: { type: "string" }, "password-env": { type: "string" } }
  });
  const parsedRole = accountRoleSchema.safeParse(values.role);
  if (!username || !parsedRole.success) throw new Error(ensureUsage);
  const role = parsedRole.data;
  const variable = values["password-env"];
  if (variable !== undefined && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(variable))
    throw new Error("--password-env requires an environment variable name.");

  function reportExisting(account: AccountRow) {
    if (account.account_role !== role)
      throw new Error(`${account.username} already has role ${account.account_role}; requested ${role}.`);
    console.log(`${account.username} already exists with role ${account.account_role}.`);
  }

  const existing = findAccount(username);
  if (existing) return reportExisting(existing);
  const validName = usernameSchema.safeParse(username);
  if (!validName.success) throw new Error(validName.error.issues[0].message);

  const password = variable === undefined ? await confirmedPassword("ensure") : process.env[variable];
  if (password === undefined) throw new Error(`Set the password environment variable ${variable}.`);
  if (/[\r\n]/.test(password)) {
    const source = variable ? `Password in ${variable}` : "Password";
    throw new Error(`${source} must be a single line.`);
  }
  refuseUnusablePassword(password);
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  // A second provisioner can create the account while the password is being hashed.
  const result = db
    .prepare(
      `INSERT INTO accounts (username, password_hash, is_admin, account_role) VALUES (?, ?, ?, ?)
       ON CONFLICT(username) DO NOTHING`
    )
    .run(username, hash, role === "admin" ? 1 : 0, role);
  if (result.changes) {
    console.log(`Created ${username} with role ${role}.`);
    return;
  }
  const concurrent = findAccount(username);
  if (!concurrent) throw new Error("The account was removed during creation. Run ensure again.");
  reportExisting(concurrent);
}

async function reset(username: string) {
  const account = findAccount(username);
  if (!account) throw new Error(`No account called "${username}". Run 'list' to see what there is.`);

  console.log(`Resetting the password for ${account.username} (${account.account_role}).`);
  const hash = await bcrypt.hash(await confirmedPassword("reset"), BCRYPT_COST);
  // Both together: a reset that left the old sessions alive would not lock out
  // whoever the reset was prompted by.
  db.exec("BEGIN");
  let dropped = 0;
  try {
    db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(hash, account.id);
    dropped = Number(db.prepare("DELETE FROM sessions WHERE account_id = ?").run(account.id).changes);
    db.exec("COMMIT");
  } catch (cause) {
    db.exec("ROLLBACK");
    throw cause;
  }

  console.log(`\n${account.username} can sign in with the new password.`);
  if (dropped) console.log(`${dropped} existing session${dropped === 1 ? "" : "s"} signed out.`);
}

/**
 * What an account has made that would be orphaned by deleting it.
 *
 * Six tables reference an account with no `ON DELETE` rule, so the delete would
 * fail on a foreign key. That is the right answer — a room's creator is part of
 * its record — but "FOREIGN KEY constraint failed" is not, so each one is
 * counted and named instead.
 */
function belongings(accountId: number) {
  const kinds: { one: string; many: string; sql: string }[] = [
    { one: "room created", many: "rooms created", sql: "SELECT COUNT(*) AS count FROM rooms WHERE created_by = ?" },
    { one: "message", many: "messages", sql: "SELECT COUNT(*) AS count FROM messages WHERE account_id = ?" },
    {
      one: "private roll",
      many: "private rolls",
      sql: "SELECT COUNT(*) AS count FROM private_rolls WHERE account_id = ?"
    },
    { one: "upload", many: "uploads", sql: "SELECT COUNT(*) AS count FROM media WHERE uploaded_by = ?" },
    { one: "table set", many: "table sets", sql: "SELECT COUNT(*) AS count FROM table_sets WHERE created_by = ?" },
    { one: "custom NPC", many: "custom NPCs", sql: "SELECT COUNT(*) AS count FROM custom_npcs WHERE created_by = ?" },
    { one: "encounter", many: "encounters", sql: "SELECT COUNT(*) AS count FROM encounters WHERE created_by = ?" }
  ];
  return kinds
    .map((kind) => ({ ...kind, count: countOf(kind.sql, accountId) }))
    .filter((entry) => entry.count > 0)
    .map((entry) => `${entry.count} ${entry.count === 1 ? entry.one : entry.many}`);
}

function countOf(sql: string, accountId: number) {
  return one<{ count: number }>(sql, accountId)?.count ?? 0;
}

async function remove(username: string, options: { yes: boolean }) {
  const account = findAccount(username);
  if (!account) throw new Error(`No account called "${username}". Run 'list' to see what there is.`);

  // A server with no admin can no longer install a system, make a room, or add
  // an account, and there is no way back in through the application.
  if (account.account_role === "admin" && adminCount() === 1)
    throw new Error(
      `${account.username} is this server's only admin. Make another admin first, or the server cannot be administered at all.`
    );

  const held = belongings(account.id);
  if (held.length) {
    throw new Error(
      `${account.username} cannot be deleted: ${held.join(", ")}. Those records name this account and would be left pointing at nothing. ` +
        `Delete or reassign them first — or reset the password instead, which keeps the history and takes back the access.`
    );
  }

  if (!options.yes) {
    const typed = await askLine(`Type ${account.username} to delete the account, or anything else to stop: `);
    if (typed !== account.username) {
      console.log("Nothing has been changed.");
      return;
    }
  }

  // Sessions, memberships, invitations, and revealed references cascade.
  db.prepare("DELETE FROM accounts WHERE id = ?").run(account.id);
  console.log(`${account.username} has been deleted.`);
}

const args = process.argv.slice(2);
const [command, ...rest] = args.filter((argument) => argument !== "--yes");
const yes = process.argv.includes("--yes");
const target = rest[0];

const usage = `Account tools — run on the machine the server's database is on.

  ${ensureUsage}
  npm run accounts list
  npm run accounts reset <username>
  npm run accounts delete <username> [--yes]
  npm run maintenance -- enable [message] | disable | status

Reading ${config.dataDir}. Set DEVILS_TOYS_DATA_DIR to point elsewhere.
Use --password-env to read the initial password from the named variable, or enter it when prompted.`;

try {
  if (command === "maintenance") {
    const [action, message, ...extra] = args.slice(1);
    if (
      !["enable", "disable", "status"].includes(action) ||
      extra.length ||
      (message !== undefined && action !== "enable")
    )
      throw new Error("Usage: npm run maintenance -- enable [message] | disable | status");
    const input = maintenanceInput.safeParse({ enabled: action === "enable", message });
    if (!input.success) throw new Error(`Use a message of at most ${MAINTENANCE_MESSAGE_LIMIT} characters.`);
    const state = action === "status" ? readMaintenance() : setMaintenance(input.data);
    console.log(state.enabled ? `Maintenance enabled. ${state.message}` : "Maintenance disabled.");
  } else if (command === "list") list();
  else if (command === "ensure") await ensure(args.slice(1));
  else if (command === "reset") {
    if (!target) throw new Error("Name the account to reset.\n\n" + usage);
    await reset(target);
  } else if (command === "delete") {
    if (!target) throw new Error("Name the account to delete.\n\n" + usage);
    await remove(target, { yes });
  } else {
    console.log(usage);
    process.exitCode = command ? 1 : 0;
  }
} catch (cause) {
  console.error(`\n${cause instanceof Error ? cause.message : String(cause)}`);
  process.exitCode = 1;
} finally {
  closeInput();
}
