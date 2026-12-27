# Operating the server

[← Back to the admin guide](README.md)

## Where the data lives

The server's working data lives under `.data/` by default. Set `DEVILS_TOYS_DATA_DIR` to move it.

```
.data/
  devils-toys.sqlite    database including wiki, accounts and system registry
  systems/              installed game-system files
  uploads/              original uploads and portraits
  logs/server.log       server log
  backups/              default archive storage
  backup-control/       local catalogue, policy and pending operations
  backup-stage/         private working copies
  backup-rollback/      previous generations after an in-place recovery
```

Primary archives and the optional mirror can live outside the data directory. Keep encryption keys separately.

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

Open **Management → Backups** as a server administrator. Start with **Whole server → Complete → Create backup**. Expand the new row and choose **Verify & preview**. Check the rooms and system versions, then keep an encrypted copy somewhere that will survive loss of the data volume. GMs and players have no backup or restore access, even in a room they run.

The server takes a consistent SQLite snapshot while both applications run. Writes can pause briefly while it pins the matching files. A worker packages and verifies the result. It checks the archive and file hashes, SQLite integrity and foreign keys, the database inventory and the required system files. For a complete recovery point it also runs this build's migrations and loads the recovered systems on a separate copy. Only a successful rehearsal permits a restore.

### Choose a schedule

Backups are local by default. Automatic jobs and both safety-copy options start **off**. Turn on **Schedule → Enable schedule** and save. The suggested jobs run in UTC.

| Job           | When                          | What it saves                                                   | Default retention  |
| ------------- | ----------------------------- | --------------------------------------------------------------- | ------------------ |
| Weekly        | Sunday 03:00                  | A complete, independent recovery point                          | 56 days            |
| Daily         | Monday through Saturday 03:00 | A differential against the most recent matching complete backup | 30 days            |
| Recovery test | Sunday 04:00                  | Rehearses the latest full or differential server backup         | Result in Activity |

A **differential** always contains a fresh database, all installed systems, Markdown handouts and any new or changed media. Unchanged uploads come from the complete base by hash. Recover any day with just that day and its exact base. No intervening daily files are needed. Missing or unusable bases cause the next differential job to write a complete backup. Identical original uploads can share one stored copy.

To save **only text and database changes between weekly media copies**, choose **Compact** for the daily job. It includes a full database, systems and Markdown, omitting other uploads. **Database only** also omits the systems and all uploads. Both record a file inventory. When anything is external, the point is marked partial until you supply all matching files with `--assets`. A Sunday media copy cannot recover a new map uploaded Wednesday. Use the differential schedule to avoid that gap.

If a referenced upload is already missing or truncated, **Database only** still saves the database. Its report identifies unavailable originals. Keep a full backup from this installation that contains those files. Recovery requires that archive as well as the other matching external files. A full or differential backup requires intact originals.

Change times, days, profiles, retention and optional logging per job. Saving a new schedule starts it at the next slot. The game server checks every minute and catches up once per missed job after downtime. Failures retry after five minutes with increasing delays up to six hours. Review **Activity** and server logs for errors. Pending restores suspend scheduled work.

Retention works separately for each installation. It keeps the first scheduled complete backup in each of the last 12 represented months by default, the latest good full and server recovery point, and every required differential base. Both automatic cleanup and manual deletion require a replacement full backup from the same installation with a valid checksum. Only backups from the running installation count towards its last verified backup, differential base selection and scheduled recovery tests. Manual, named room and imported points stay until explicitly removed. Invalid and unmirrored points need attention before automatic cleanup.

After upgrading from an earlier experimental build, use **Verify & preview** on older archives so the catalogue can identify their installation. Unidentified archives stay protected from automatic cleanup and cannot count as replacements. A restore queued by a build that used a separate `pending.json` file needs fresh confirmation. Review and queue it again after upgrading.

The optional safety copies run independently of scheduled jobs. They keep three backups before application build changes and five before system replacement by default. If a restart also has a queued restore, the upgrade safety copy captures the live data first. A failed local safety copy blocks the change. Take a manual full backup before the first upgrade and keep the old application build available.

### Recover one room

1. Under **New recovery point**, choose a room, a complete or differential profile and a label such as “Before the siege”. Save the room point. A named point can restore only that room. **The archive contains private data from the entire server.** Keep it with the other server backups.
2. Alternatively, open an ordinary complete or differential server backup, choose **Verify & preview** and select the room under **Restore scope**. TDT rehearses the merge with current data.
3. Review the result and use **Restore room**. Confirm your administrator password and queue the restore. Follow the restart procedure below.

The merge rewinds the room's state and content, including chat and private rolls, encounters, wiki, library, group records and exclusively owned character sheets. Shared, visiting, transferred and later-created characters keep their current sheets, advancement grants and Death Roulette outcomes. Recovery can repair missing or damaged originals owned exclusively by the restored room. Missing files needed by another room or a retained character block the merge. Current accounts, permissions, invitations, other rooms, global tables and system installations remain in place. A deleted room returns with only its original eligible GM. Re-invite its players.

A room merge needs the same installation identity and exact system version and files. Conflicting or reused IDs, missing dependencies and incompatible systems block recovery. For a lost server, restore a complete server point first. For a conflict, inspect a separate server restored from an ordinary server backup. A room point is unsuitable for transferring a game between installations.

### Recover the server or apply a queued restore

For all rooms, verify an ordinary backup with **Whole server** selected, inspect **Application and system versions**, then choose **Restore server** and confirm your password. The server rechecks the selected archive, its dependencies and the requesting administrator on startup.

**Stop both the game and table editor before starting either again.** Start them within one hour of queuing. Starting one while the other is still running can reject the request. Cancel in Management or use `npm run backup -- cancel` before restarting if plans change. Changes in the chosen scope since the point will be replaced. Check **Activity**, sign in and inspect the rooms and media before reopening play.

Whole-server recovery replaces accounts and their password hashes with those from the backup. Sessions and password reset links are removed and outstanding invitations revoked. Use the [account tools](#account-tools-from-the-command-line) if needed. A room recovery leaves sign-ins elsewhere intact. Every in-place restore keeps a previous generation under `backup-rollback/`. Its ID appears in Activity or the CLI result. Protect these unencrypted directories like the live database and remove old generations manually after checking the result.

When recovery repairs an upload referenced by the previous database, TDT saves an independent verified copy with the rollback generation. Rolling back restores the previous database and keeps those repairs. A room replacement stops if an original needed for rollback is missing from both the live server and the backup. Whole-server disaster recovery can still proceed when the previous data is unreadable or incomplete. Check Activity for a warning about rollback availability.

### Recovery from the host

From the project root, use the same environment as the server. The CLI works without a running web application. Use a current build. Replace the example IDs, paths and room number with your own.

```sh
npm run backup -- create full --label "Before upgrade"
npm run backup -- create differential --room 12 --label "Before the siege"
npm run backup -- list
npm run backup -- verify BACKUP_ID
npm run backup -- restore BACKUP_ID --room 12
npm run backup -- restore BACKUP_ID --to /srv/tdt-test
```

Without `--to` or `--replace`, restore is a preview. An empty `--to` directory must be outside the current data directory. For a room trial the new directory contains the current server with the selected room merged in. Test it privately on different ports and with separate backup storage. Check a sign-in, a message, a map, a character and a system rule.

If the catalogue or host is lost, install the matching TDT build, recover your key and pass archive paths directly. Keep the original filenames together or specify `--base`. You can also import a complete archive first, then its differential. If the local catalogue survives loss or corruption of an archive, import the identical mirror copy to repair its entry. The browser accepts only authenticated encrypted imports with the matching host key. Use trusted files only. Checksums on plaintext archives do not prove who created them.

```sh
npm run backup -- verify /vault/daily.tdtbackup.zip.enc --base /vault/weekly.tdtbackup.zip.enc
npm run backup -- restore /vault/daily.tdtbackup.zip.enc --base /vault/weekly.tdtbackup.zip.enc --to /srv/tdt-new
npm run backup -- restore COMPACT_ID --assets /srv/matching-data --to /srv/tdt-trial
npm run backup -- restore DATABASE_ID --assets /srv/matching-data --base /vault/weekly.tdtbackup.zip.enc --to /srv/tdt-repair
```

`--assets` expects the original directory layout, including `uploads/` and, for database-only recovery, `systems/`. Every required size and digest must match. For uploads unavailable at capture, use `--base` to supply a trusted full archive from the same installation with the original upload names and bytes. A loose file alone cannot establish the missing digest. A partial or invalid preview exits unsuccessfully. No partial restore is applied.

For an in-place restore or rollback, **stop both processes first**. Run only the command you intend. Rollback is a whole-server reversal, even after room recovery. Do it before accepting new work. The journal can undo an interrupted file switch at startup. Use `npm run backup -- recover-switch` offline if instructed. Leave the SQLite lock files in place.

```sh
npm run backup -- restore BACKUP_ID --replace
npm run backup -- restore BACKUP_ID --room 12 --replace
npm run backup -- rollback ROLLBACK_ID --replace
```

Use `npm run backup -- help` for other commands. To configure jobs from a file, save `node server/backup.mjs settings > policy.json`, edit the JSON, then run `npm run backup -- configure policy.json`. Days run from 0 (Sunday) to 6 (Saturday). `run-due` returns a JSON array with each job's name, success flag and result or failure message. An empty array means nothing ran. Exit code 2 indicates at least one job or mirror operation failed, even if another succeeded. `prune` applies retention and `mirror BACKUP_ID` retries the second copy.

### Storage, encryption and disaster recovery

- Archives default to `<dataDir>/backups/`. Set `DEVILS_TOYS_BACKUP_DIR` to use a dedicated directory outside live data. Configure **both** processes and the CLI identically. Keep the SQLite data and control files on a filesystem with working SQLite locks.
- For encryption, run `npm run backup -- keygen /secure/tdt.tdtbackup.key` once in a protected directory. Store a separate offline copy. Set `DEVILS_TOYS_BACKUP_KEY_FILE` to that path and restart both processes. New archives use AES-256-GCM. Previous backups retain their original protection. A lost key makes its backups unusable. Keep keys outside the project, live data and backup destinations.
- Optionally mount an independent destination and set `DEVILS_TOYS_BACKUP_MIRROR_DIR`. TDT copies verified encrypted archives and required bases there and checks their hashes. If unavailable, the local backup remains and the game retries. After an interruption the game checks for unfinished copies on startup, even with scheduled backups disabled. Local pruning never prunes the mirror. Manage off-site retention separately and test recovery from it. No cloud service is contacted by TDT for backups.
- The manifest records the TDT version and build, Node.js and SQLite versions, schema fingerprint, rooms, counts, system release, source when available, retirement state and content hashes. Unversioned systems are identified by their files. `configuration.json` records portable size limits for reference. Keep deployment configuration, keys, backup policy and the matching application release separately. Restores leave host settings, schedules and the local catalogue in place.
- Logs are optional and may contain sensitive information. Backups exclude generated thumbnails, incomplete imports, unreferenced uploads and other backups. The service regenerates thumbnails. Protect archives, temporary files, rollback copies and downloads. They may contain private messages, password hashes and licensed materials.
- Plan space for the archive, any decrypted archives, the expanded recovery and, for room recovery, a second staged copy. The default expanded size limit is 65,536 MiB, configurable with `DEVILS_TOYS_BACKUP_LIMIT_MB`. Review the source sizes and free space in Management. Backup space is separate from the upload quota.

A cold filesystem copy remains an option. Stop both applications first, copy the entire data directory and any separate backup storage, then restart. Never copy just the live SQLite file. Committed changes can still be in its WAL.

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
