# Running The Devil’s Toys with the Rust host

Use this build with a new data directory or an offline copy. Keep your original server, matching clients, full data backup and configuration available. No rulebook, accounts or example game system are bundled.

## Identifying a build

Run `devils-toys --version` or open **Management** as an administrator. The Rust host reports the application version and source revision. Match these against `version` and `commit` in the extracted `release.json`. A `.dirty` suffix indicates local changes. A direct Cargo build displays `development`. Packaging from a source export without Git displays `unknown` unless the builder supplies the full Git SHA in `DEVILS_TOYS_BUILD_COMMIT`. Use a clean checkout for a release.

On Linux, run `sha256sum --check <archive>.zip.sha256` beside the downloaded ZIP before extracting it. With the complete set of ZIPs for that revision, run `sha256sum --check package-checksums.txt`. The `sha256` field inside `release.json` covers the extracted executable. Get the checksums from a trusted source.

## Upgrading from an earlier experimental build

Use the matching browser client and host. Before installing DCC 0.7.0 or Pasión 0.2.0, update both and reload any open tabs. Earlier hosts can display a room while failing to load its system. Check the character list and make a free roll after opening each test room. Older DCC clients may send a description for a choice that no longer accepts text.

Update pre-guide Pasión installations through **Systems** to 0.2.0 to enable the declared builder, portraits and playbook reservations. If an update reports a duplicate choice, resolve it in the named room and retry. The installer leaves existing sheets and the previous system in place.

The host adds a nullable column to public message history on startup. Existing rolls keep their text. New public pairs use the recorded dice appearance even if the player changes their preferences. When testing a rollback, restore the offline backup and the matching system versions together.

Build distributable packages from a clean checkout. Locally prepared licensed portraits under `client/src/assets/local-portraits/<systemId>/` belong only in local builds. Use `npm run rust:build` for a local binary with portraits. Distribution builds require gallery metadata from the current client build and reject local galleries, including inlined portraits. Rebuild older clients before using `--reuse-clients`.

## First start

1. Compare the ZIP's SHA-256 with the checksum supplied alongside it. Extract the whole ZIP and keep the notices with the executable. On Unix, restore the execute bit with `chmod +x devils-toys` if necessary. A checksum detects corruption. This experimental build is unsigned.
2. Pick a private, writable directory on a local filesystem with SQLite locking, atomic rename and hard links. Keep databases, uploads, incoming files and exports on the same volume. Allow space for staged imports, exported campaigns, backups and temporary copies. Keep this directory outside the application and any public web root.
3. Open a terminal in the extracted directory. Start the game on loopback, visit [the tabletop](http://127.0.0.1:4000/), and make the initial administrator account before opening access to others. Install a system under **Systems**, then create a room. The server needs no Node installation or separate SQLite program.
4. The optional editor uses the same data and account sessions. Start it in a second terminal and use [The Devil’s Tables](http://127.0.0.1:4100/) on the same hostname. Only run one game process and one editor against a directory. Stop each with Ctrl+C and wait for it to exit.

During shutdown the host gives current HTTP transfers up to five seconds to finish. Larger transfers may need to be retried. The server waits for its database worker to exit. Always wait for the process to stop before copying its files.

On Linux and macOS, use the same path in both terminals.

```sh
./devils-toys serve --host 127.0.0.1 --data-dir "$HOME/devils-toys-trial"
./devils-toys tables --host 127.0.0.1 --data-dir "$HOME/devils-toys-trial"
```

On Windows, use PowerShell with a Windows build.

```powershell
.\devils-toys.exe serve --host 127.0.0.1 --data-dir "$HOME\devils-toys-trial"
.\devils-toys.exe tables --host 127.0.0.1 --data-dir "$HOME\devils-toys-trial"
```

The packaged launchers `./run-rust.sh` and `.\run-rust.ps1` select the trial directory above and loopback when the corresponding environment variables are unset. With no arguments they start the game. Pass `tables` to run the editor or `--help` for all commands.

Platform examples describe the command interface. Check the test report for the platforms actually qualified. A Linux binary requires a compatible glibc system and the host's CA certificates for HTTPS. It cannot run directly on Windows, macOS or Alpine Linux.

## Settings and access

The executable reads process environment variables. Pass an absolute `--data-dir` or set `DEVILS_TOYS_DATA_DIR` in both processes. The default is `.data` relative to the working directory. A new, empty instance often means the process started in a different directory.

| Setting                                                             | Default and use                                                                                                                                                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `HOST`, `PORT`, `DEVILS_TABLES_PORT`                                | The default listen address is `0.0.0.0`. Game uses 4000, editor uses 4100. Override either with `--host` and `--port`. Use loopback during setup.                                                                              |
| `DEVILS_TABLES_URL`                                                 | Optional browser-facing URL for the editor. Local discovery checks the editor port. Two domains may require separate logins. `DEVILS_TABLES_COMPOSE=1` selects the Compose service named `tables`.                             |
| `DEVILS_TOYS_LOG_LEVEL`                                             | `info` by default. Logs go to standard output and `logs/server.log` in the data directory.                                                                                                                                     |
| `DEVILS_TOYS_UPLOAD_LIMIT_MB`                                       | Total stored uploads default to 1024 MiB. The per-file settings `DEVILS_TOYS_SCENE_IMAGE_LIMIT_MB`, `DEVILS_TOYS_REFERENCE_IMAGE_LIMIT_MB` and `DEVILS_TOYS_AUDIO_LIMIT_MB` default to 60, 20 and 50.                          |
| `DEVILS_TOYS_CAMPAIGN_LIMIT_MB`, `DEVILS_TOYS_CAMPAIGN_ENTRY_LIMIT` | Campaigns default to 2048 MiB and 5000 entries. Text has a separate `DEVILS_TOYS_CAMPAIGN_TEXT_LIMIT_MB` budget of 64 MiB. `DEVILS_TOYS_CAMPAIGN_STAGE_TTL_HOURS` defaults to 24. Check the storage allowance before applying. |
| `DEVILS_TOYS_SYSTEM_LIMIT_MB`                                       | The system download and upload limit defaults to 25 MiB.                                                                                                                                                                       |
| `DEVILS_TOYS_SYSTEM_CATALOG_URL`, `DEVILS_TOYS_THEME_CATALOG_URL`   | Set to empty strings for an offline trial. The system catalogue cache uses `DEVILS_TOYS_SYSTEM_CATALOG_TTL` in seconds, default 300.                                                                                           |
| `DEVILS_TOYS_SYSTEM_HOSTS`, `DEVILS_TOYS_THEME_HOSTS`               | Comma-separated trusted hostnames for HTTPS. Redirects are checked again. Keep these lists narrow. Use a private secret store for the optional `DEVILS_TOYS_GITHUB_TOKEN`.                                                     |
| `DEVILS_TOYS_DICE_ENGINE`                                           | Leave unset. The host always uses native physics. An explicit `native` remains valid. Remove older `cannon` or `rapier` settings before startup.                                                                               |

Only one game process can own a data directory. It holds `.game-transfers.lock` until exit. Leave the lock file in place. The operating system releases the lock even after a crash. The next game startup removes abandoned `incoming/request-…` uploads and `exports/job-…` work directories. Keep personal files outside those scratch directories. Editor startup and offline commands leave active transfers alone.

Each campaign export pins its source uploads and builds a private ZIP on disk. The host checks that stored media and the minimum ZIP headers fit before writing. Leave room for compressed text and other activity too. A full disk can still interrupt the export. Up to two exports can be in progress, including downloads. If the host reports that both slots are busy, finish or cancel an existing download before retrying.

For remote access, terminate HTTPS at a trusted reverse proxy. Forward the entire application including `/api`, static assets and the `/ws` WebSocket upgrade. Preserve the host and scheme, set upload and idle timeouts appropriate to campaigns, and restrict direct access to the listening ports. Give the editor its own origin. Avoid logging cookies, invitation links, API keys or uploaded material. The service does not provide a public file browser for the data directory.

## Pause a running server

An administrator can toggle maintenance in Management or use the command below while the game and editor are running. Use the same data directory as both services. The message is visible to anyone who visits. Keep it free of sensitive information.

```sh
./devils-toys maintenance --data-dir "$HOME/devils-toys-trial" enable "Back after the backup"
./devils-toys maintenance --data-dir "$HOME/devils-toys-trial" status
./devils-toys maintenance --data-dir "$HOME/devils-toys-trial" disable
```

The pause blocks player access while preserving administrator access and recovery. Pending matching rolls can finish after service resumes. Maintenance alone does not make a live directory safe to copy. Stop both processes and any other writers before a filesystem backup.

## Administration and authoring

Replace the directory in these examples with the exact one used to start the game. Stop both services before offline administration. Use interactive password prompts for recovery. A reset revokes the account's sessions.

```sh
./devils-toys accounts --data-dir "$HOME/devils-toys-trial" list
./devils-toys accounts --data-dir "$HOME/devils-toys-trial" reset MyAdmin
./devils-toys systems validate /path/to/my-system
./devils-toys themes validate /path/to/my-theme
./devils-toys campaign check /path/to/adventure --system /path/to/my-system
./devils-toys campaign build /path/to/adventure --out /path/to/output
```

See `devils-toys --help` and each subcommand's `--help`. `systems tables` rebuilds classified tables from a system repository. `tables import` is for maintainers updating repository tables in a source checkout. Embedding changes to those tables requires rebuilding the host. The in-app editor handles ordinary table edits. `assets` lists the embedded asset names, lengths and SHA-256 values.

## Back up, rehearse, and roll back

1. Stop both services and other writers. Record the running version and settings. Copy the **whole** data directory, including SQLite side files, installed systems, imports and uploads. Protect the copy like the original. A campaign export alone cannot restore accounts or the whole server.
2. Restore the backup into a separate directory. Run `devils-toys migrate --data-dir /absolute/trial` twice there. Startup also migrates. Never try a new build on the sole copy of a database.
3. Start the candidate on isolated ports with catalogues off. Check an administrator, a player, private data, existing room URLs, the editor, media, rolls and a campaign round trip. Stop both processes and verify the resulting copy with the previous version. Avoid any production switch until the restore is proven.
4. If a trial fails, stop it and preserve the failed copy and logs. Return to the matched previous build and the untouched backup. If users made new writes, preserve those separately and verify cross-opening before attempting to keep them. A snapshot restore discards later writes. Do not downgrade a live database in place.

The native host shares the existing SQLite format. The host uses embedded JavaScript for selected syntax parsers. The browser runs the existing clients, with an optional accelerated editor. The previous Node distribution remains available separately.
