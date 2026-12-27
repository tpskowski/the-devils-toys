# Operating the server

[← Back to the admin guide](README.md)

## Where the data lives

Everything mutable sits under one directory — `.data/` by default, moved with
`DEVILS_TOYS_DATA_DIR`:

```
.data/
  devils-toys.sqlite    the database
  systems/              installed game-system bundles
  uploads/              every uploaded file
  logs/server.log       the server log
```

They are kept together deliberately, so one filesystem copy is a complete
backup. Nothing the application writes lives anywhere else. Wiki pages, folders,
their private/shared state, and map-legend bindings are rows in that database;
they travel with the same stopped-server backup as every other room record.

## Maintenance mode

Maintenance is off by default. It applies to The Devil’s Toys and The Devil’s
Tables wherever they share the same database. The setting and message survive
restarts. You can turn it off from either control, even if you used the other
one to start it.

1. Sign in as an administrator in The Devil’s Toys and open **Management → Maintenance**.
2. Optionally enter a public message of up to 500 characters. Give the reason
   and an expected return time if you know it. Anyone visiting either app can
   see this text.
3. Choose **Start maintenance**. Administrators retain access and see
   **Maintenance active**. Other visitors, including GMs, see the maintenance
   page within a few seconds.
4. When the work is complete, choose **End maintenance**. Both apps resume
   automatically without a restart.

### From the server

Run the following commands from the repository root using the same
`DEVILS_TOYS_DATA_DIR` as the servers. The operator needs filesystem access to
the database. The commands work with either or both servers stopped.

```sh
npm run maintenance -- enable "Replacing storage. Back at 20:00 UTC."
npm run maintenance -- status
npm run maintenance -- disable
```

Omit the message for the default notice. To replace a notice from the terminal,
run `enable` again with a new message. If you lose access, use **Administrator
sign-in** on the maintenance page, an administrator password reset link in The
Devil’s Toys, or `npm run accounts reset <username>` on the server. If you enabled
maintenance before creating the first account, use `disable` to finish setup.

### During a pause

Keep tabs open to retain unsaved work. Reloading or closing a tab can discard
local drafts. Sessions stay signed in until they expire or are revoked. Blocked
HTTP requests return status `503` with code `MAINTENANCE` and the public message
in `error`. The servers reject uploads and live socket actions from non-admins.
After access returns, review unsaved edits and save again. Rejected requests
are never queued for later.

If a matching roll accepted before maintenance reaches its automatic keep
deadline during the pause, the running server waits for maintenance to end
before applying the result. Pending rolls are held in memory and do not
survive a server restart.

Administrators can still change data while maintenance is active. For a
filesystem backup, follow the shutdown procedure below.

## Configuration

Set through the environment; `.env.example` in the repository lists them all.

| Variable                               | Default | What it does                                                                  |
| -------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `PORT`                                 | `4000`  | The game server's port.                                                       |
| `DEVILS_TABLES_PORT`                   | `4100`  | The table editor's port.                                                      |
| `DEVILS_TABLES_URL`                    | —       | Where a browser can reach the editor. Set only when a reverse proxy moves it. |
| `DEVILS_TOYS_DATA_DIR`                 | `.data` | Everything above.                                                             |
| `DEVILS_TOYS_LOG_LEVEL`                | `info`  | Log verbosity.                                                                |
| `DEVILS_TOYS_UPLOAD_LIMIT_MB`          | `1024`  | Total upload storage for the whole server.                                    |
| `DEVILS_TOYS_SCENE_IMAGE_LIMIT_MB`     | `60`    | Largest single map or scene.                                                  |
| `DEVILS_TOYS_REFERENCE_IMAGE_LIMIT_MB` | `20`    | Largest single reference.                                                     |
| `DEVILS_TOYS_AUDIO_LIMIT_MB`           | `50`    | Largest single MP3.                                                           |
| `DEVILS_TOYS_SYSTEM_LIMIT_MB`          | `25`    | Largest game-system bundle accepted by the admin importer.                    |

## Storage, and what counts toward it

`DEVILS_TOYS_UPLOAD_LIMIT_MB` is one allowance for the **whole server**, not per
room and not per account. Counted against it:

- every map, scene, reference, and audio track in every room;
- character portraits;
- hireling and shared-asset portraits.

Installed system files are not part of that media allowance. The separate
`DEVILS_TOYS_SYSTEM_LIMIT_MB` is a per-bundle import limit, not a total storage
quota for installed systems.

Character portraits are additionally capped at 5 MB each and must be PNG, JPEG,
or WebP.

When the allowance is reached, uploads are refused with _The server
upload-storage allowance has been reached._ Nothing is deleted to make room and
nothing warns you as it fills up, so if your table is media-heavy, watch the
size of `uploads/` rather than waiting to be told. Raising the limit takes a
restart; deleting a room reclaims its files immediately.

## Backups

The whole procedure:

1. **Stop the server.**
2. Copy the entire data directory somewhere else.
3. Start the server.

Restore by stopping the server, replacing that directory with a copy taken while
the server was stopped, and starting it again.

An installed game system has files under `systems/` and a registry row in the
database. Neither half is a useful backup by itself. The whole-directory
procedure above preserves both.

Copy it _stopped_. The database runs in WAL mode, so a copy taken from a running
server can be an inconsistent snapshot — one that appears to work and is missing
the most recent writes.

**Back up before every upgrade.** Schema migrations run automatically at start
and are not reversible. Restoring the directory is the only way back.

## Account tools from the command line

Three things can be done to accounts from the machine the database is on, for
when they cannot be done through the application:

```bash
npm run accounts list                 # id, username, role, created
npm run accounts reset <username>     # asks twice, hidden; signs that account out everywhere
npm run accounts delete <username>    # only for an account that has done nothing
```

Set `DEVILS_TOYS_DATA_DIR` if the data directory is not the default; in a
container, exec into it or run against the mounted volume. They can be run while
the server is running — the next request reads the changed row.

These answer to the filesystem rather than to a password, which is the honest
trust boundary: anyone who can read the database can already read every session
token in it. They grant no authority that reading the file did not already give,
and they take care not to hand any out — a password is asked for rather than
taken as an argument, since an argument is visible to other processes and lands
in shell history, and a reset drops every existing session so a stolen cookie
cannot outlive it.

`delete` refuses the only admin, and refuses an account that created a room,
wrote a message, uploaded a file, or made a table set — those records name the
account. Reset the password instead: it keeps the history and takes back the
access.

## Logs

`logs/server.log` in the data directory, at the verbosity
`DEVILS_TOYS_LOG_LEVEL` sets. One JSON object per line, written to the file and
to standard output.

Fields whose names look like a secret — password, token, secret, authorization,
cookie — are written as `[redacted]`. This is field-name redaction, not a scan
of arbitrary text; review logs before sharing them.

### Tracking room disconnects

The default `info` level records WebSocket connections, room joins and watches,
closes, brief reconnects, and confirmed departures. No extra logging setting is
needed. Filter for messages beginning with `WebSocket` or `Room departure`.

Each connection has a random `connectionId`; `accountId`, `roomId`, and
`watchingRoomId` identify who and where without recording cookies, session IDs,
chat contents, or browser-supplied close reasons. A `WebSocket closed` entry
includes `closeCode`, `durationMs`, and, when available, `lastPongAgoMs` and
`lastMessageAgoMs`. A reconnect within the grace period records
`previousConnectionId` and `reconnectGapMs`, so it remains visible in the log
even though it no longer adds messages to the GM's chat.

| Diagnostic                                       | Meaning                                                                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `closeCode: 1000` or `1001`                      | The peer completed a normal close or reported going away.                                                                   |
| `closeCode: 1005`                                | The peer closed without providing a status code.                                                                            |
| `closeCode: 1006`                                | The connection ended without completing a close handshake; this alone does not identify the network cause.                  |
| `closeCause: heartbeat-timeout`                  | No pong arrived by the next heartbeat, so the server terminated the connection.                                             |
| `closeCause: session-revoked`, `closeCode: 4001` | The application closed the connection because its session expired or was revoked.                                           |
| `closeCause: socket-error`                       | A socket or WebSocket protocol error occurred; the preceding `WebSocket error` entry includes an error code when available. |

Unexpected closes, heartbeat timeouts, and socket errors are warnings. Successful
pings and pongs are not logged individually. The server sends a protocol ping
every 25 seconds, and the browser answers automatically. A missing answer is
detected at the next heartbeat. This keeps idle connections active through
proxies whose idle timeout exceeds that interval.

After the last connection for an account in a room closes, its leave notice
waits 10 seconds. Rejoining the same room within that window cancels both the
leave and the new join notice. The online indicator still reflects live
connections immediately, and session revocation is immediate. Switching rooms
in the browser closes the old connection, so its departure notice also waits
10 seconds; joining the new room is announced immediately. Room Config watchers
never produce presence notices.

If drops continue, compare `durationMs`, timestamps, and `accountId` across
several closes. A regular cadence suggests a timeout; many accounts dropping
together suggests a shared server or network interruption. Those are clues,
not proof: correlate the entries with proxy logs and server restarts.

Nothing rotates it. On a long-lived instance, truncate or rotate it yourself.

## Upgrading

```bash
git pull && npm install && npm run build
```

Then restart. The database migrates itself on start; there is nothing to run by
hand.

Take a backup first. See above — this is the paragraph you will wish you had
read.

## The Devil's Tables

The random-table editor is a **second process** against the same database, on
`DEVILS_TABLES_PORT`:

```bash
npm run start:tables
```

It has no rooms, no media, and no WebSockets, and it starts and runs with the
game server stopped. Nothing about a game depends on it being up: when it is not
answering, the game's rail says _Not running_ and offers the command that starts
it rather than a link that fails.

It shares the session cookie, which is scoped by host rather than port, so
signing in to either signs you in to both.

Three levels apply there, and the top one is yours alone:

- anyone signed in **reads** the catalogue;
- a GM **authors** tables for this instance;
- an **admin** also merges, retires, and re-slugs tags, and produces repository
  bundles.

Those are admin-only for a reason worth remembering before you use them:
re-slugging or retiring a tag **rewrites every set that uses it**, including
sets a GM wrote and you have never read. A repository bundle is a change to the
application rather than to this instance.

Using the editor — adding tables, tagging, CSV import, moving sets between
instances — is written up in
[devils-tables.md](../../../devils-tables.md), which the editor serves as its
own **Guide** page.

## Content and licensing

The bundled rulebooks are redistributed under their authors' licences, and what
is deliberately _not_ redistributed is recorded in
[NOTICE.md](../../../NOTICE.md). If you are running this for a group, that file
is the one to read before you put a copy of a book anywhere public.

---

[← Rooms](rooms.md) · [Back to the admin guide](README.md)
