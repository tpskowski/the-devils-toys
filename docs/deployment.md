# Deployment

## Rust host

Use the [Rust host guide](rust-host.md) for the packaged executable, settings, account recovery, maintenance, backups and rollback. Trial the native services on a separate volume. The Rust game and editor share a SQLite database. Run one of each at most. Keep the existing Node distribution and a verified offline backup from the same point in time. Review the [tested configurations, performance and remaining differences](rust-port-report.md) before trying the switch.

For recovery, stop both services and other writers and back up the **entire data directory**. Restore it to a different location and verify that both services can reopen it. A room campaign ZIP leaves out accounts and character sheets. In both hosts, it can also omit a server-wide set of tables that was imported without a room ledger entry. Keep the original table source and export any required sets separately if transferring just a room.

The default Compose file builds a Debian-based image with the two clients and a single executable. BuildKit and a current Docker Compose plugin are required. From a clean checkout, with ports 4000 and 4100 available and access restricted to the local host by your firewall, run

```sh
export DEVILS_TOYS_BUILD_COMMIT="$(git rev-parse HEAD)"
docker compose -p devils-rust-trial config -q
docker compose -p devils-rust-trial up --build -d
docker compose -p devils-rust-trial logs --tail 40
docker compose -p devils-rust-trial stop
```

The base file publishes both ports on all interfaces. To restrict them to loopback, bind the port mappings to `127.0.0.1` in a trial copy of the base file before starting. Keep the same project name across commands. A distinct project name isolates volumes and networks, while published ports must be unique across projects. The container runs as UID and GID 10001. The named volume initializes from `/data`. A restored copy needs matching write access and hard links on the same local filesystem. Never remove a volume to fix permissions. Test your restore on another copy.

Set `DEVILS_TABLES_URL` if the public editor URL differs from the default address. Proxy both HTTP and the game WebSocket upgrade. Expose the editor only to trusted users. Configure additional limits and private-source credentials through the service environment or a protected deployment override. Keep credentials out of image builds and version control.

## Upgrading a Node Compose volume

The old image created files as root. Mounting that volume hides the Rust image’s ownership settings. Changing the image alone can leave both services unable to write. Do this once per affected volume, before starting Rust.

1. Stop the old game, editor and other writers. Take a full offline backup. Keep the original volume and the previous Node image for rollback.
2. Restore the **entire** volume to a separate Compose project. Verify its name and mounts with `docker compose config`. Use the same project selection and Compose files throughout. Keep both services stopped.
3. From the Rust checkout on a POSIX shell, run the following commands against that restored project. Set `COMPOSE_PROJECT_NAME` to its actual name first.

```sh
set -e
docker compose build table tables
docker compose run --rm --no-deps -T --user 0:0 --entrypoint sh table -s < utils/prepare-node-volume.sh
docker compose run --rm --no-deps -T table migrate --data-dir /data
docker compose up -d
```

Only the ownership step runs as root. It changes root-owned entries under the mounted `/data` to UID and GID 10001, including nested uploads. It preserves file modes and other owners. Check custom ownership or ACLs separately. The migration runs as the normal service user. Stop if any command fails. Verify existing accounts, uploads and Tables before scheduling the switch. For rollback, start the old image against its untouched copy.

## Local source build

Install Rust, a C toolchain and Node.js 22.5 or later, run `npm ci`, then `npm run build` and `npm start`. Put the process behind a reverse proxy for TLS when exposing it beyond a trusted local network. Persist and back up the directory configured by `DEVILS_TOYS_DATA_DIR`.

Startup schema checks and migrations are serialized between the game and table
servers using `migration-lock.sqlite` in the data directory. A second startup
waits up to 30 seconds for the first to finish. This file stores no application
data or migration version; SQLite releases its lock when the process closes or
exits. Leave the file in place, including after a crash: deleting it while another
process holds it can allow two migrations to run at once. Stop both applications
before taking a full backup or replacing the data directory.

## Uploads, and the reverse proxy in front of them

A campaign bundle is the largest thing this application accepts: a room's maps
and music, in one zip, which is measured in hundreds of megabytes rather than the
kilobytes a game system weighs. Two limits decide whether one can arrive, and only
the second belongs to this application.

**The reverse proxy's body limit comes first**, and its default will refuse a
campaign before any of this application's own checks run. nginx allows **1 MB**
unless told otherwise, and answers a larger request with a 413 that says nothing
about what to do next:

```nginx
client_max_body_size 2048m;
```

Set it at least as high as `DEVILS_TOYS_CAMPAIGN_LIMIT_MB`, and give the upload
room to finish. The timeout that bites here is **`client_body_timeout`**, which
is the gap nginx will wait between reads _from the browser_ — its 60-second
default ends a slow upload with a 408 before this application is handed the
request at all, so nothing in the logs here explains it:

```nginx
client_body_timeout 300s;
```

`proxy_read_timeout` and `proxy_send_timeout` are a different thing — they govern
waiting on the application's own response — and are worth raising too, but they
are not what refuses a slow upload. Apache's `LimitRequestBody`, Caddy's
`request_body max_size`, and a cloud load balancer's own ceiling are the same
setting under other names. A platform whose limit cannot be raised is a platform
where campaigns have to be split.

**Then this application's own limits**, all optional and all documented in
`.env.example`:

| Setting                                | Default | What it holds                              |
| -------------------------------------- | ------- | ------------------------------------------ |
| `DEVILS_TOYS_CAMPAIGN_LIMIT_MB`        | 2048    | One campaign, expanded                     |
| `DEVILS_TOYS_CAMPAIGN_ENTRY_LIMIT`     | 5000    | Files in one campaign                      |
| `DEVILS_TOYS_UPLOAD_LIMIT_MB`          | 1024    | Everything this instance stores, all rooms |
| `DEVILS_TOYS_CAMPAIGN_STAGE_TTL_HOURS` | 24      | How long an unconfirmed upload waits       |

The instance allowance is the one that usually bites: a campaign is refused when
it would take the total past `DEVILS_TOYS_UPLOAD_LIMIT_MB`, whatever the campaign
limit says, and the preview shows that arithmetic before anything is written.

**Disk.** An import needs room for the campaign twice over while it is in
progress — once staged, once stored — because the upload is expanded under
`<dataDir>/imports/` before it lands in `<dataDir>/uploads/`. The move between
them is a rename rather than a copy, so the second copy is transient, but the
free space has to be there. Unconfirmed uploads are reaped on their TTL, and
`<dataDir>/imports/` is safe to empty while the server is stopped.

A campaign too large for any of this is split into parts that share a
`campaignId` and imported one after another, which is what the refusal says.

## The Devil's Tables

The table editor is a second process, started with `npm run start:tables` and listening on `DEVILS_TABLES_PORT` (4100 by default). It is optional: the game server does not need it, and it can be stopped and restarted while a game is running.

Give it the same `DEVILS_TOYS_DATA_DIR` as the game server — sharing the database is the point of it. Both processes open the same SQLite file in WAL mode with a busy timeout, and both apply the same idempotent schema on start, so the order they come up in does not matter. Only the game server holds WebSockets, so the single-process constraint below is unaffected.

Serve both from the same host. The session cookie is `sameSite=strict` and scoped by host rather than by port, so a reverse proxy that puts them on one hostname and different paths or ports keeps sign-in working across the two; putting them on different hostnames would not.

The game's left rail links to the editor for admins and GMs. It works that address out from the one the game was reached on plus `DEVILS_TABLES_PORT`, which is right for a direct deployment. Behind a reverse proxy that moves the editor, set `DEVILS_TABLES_URL` to the address a browser should use.

Because it is a second door onto the same data, restrict it at the network layer as you would the game server. A signed-in player can read every custom table's full text there, which the roller in a game deliberately does not show them.

## Docker

Run `docker compose up --build -d`. The included compose file publishes port 4000 for the game and 4100 for the table editor, both backed by the same `devils-toys-data` volume. Back up that volume while the containers are stopped. Run `docker compose up -d table` alone if the editor is not wanted.

## Cloud-ready operation

Use one game instance with a persistent volume mounted at `/data`; the first release does not coordinate multiple game processes. Set `DEVILS_TOYS_DATA_DIR=/data`, terminate TLS at the platform edge, and make sure WebSocket upgrades reach the same process. Do not use an ephemeral filesystem for `/data`.

The table editor may run beside it as a second process on the same volume, but only one of it as well. It writes to `table_sets` and `table_tags`, and a second writer on those would race the first. It sends no realtime events, so a game client picks up a table written there the next time the roller is opened. It does notice a game system installed on the other process since it started, so an install does not need it restarted.

The application collects no telemetry. Restrict the service at the network or reverse-proxy layer until the initial GM account has been created.
