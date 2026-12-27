# Rust port plan for The Devil’s Toys

**Proposed outcome** — A host downloads one executable per platform. It can run the tabletop, run The Devil’s Tables independently, recover accounts, validate systems and prepare campaigns. Both existing React interfaces keep working. Hosting a game requires no Node installation, package manager or container. Existing containers remain supported.

This is a planning document. The reference implementation is the tabletop at `7d3b6d4` and the separate campaign importer at `108a2a4`. The [migration inventory](rust-port-inventory.md) assigns every explicit HTTP route, database table and server/shared source module to a phase. Keep that checklist current as the alpha evolves.

| Milestone              | What a host can use                                                                   |    Cumulative effort |
| ---------------------- | ------------------------------------------------------------------------------------- | -------------------: |
| First trial            | Export a large campaign with bounded memory and read it back through the current app. |   5–8 engineer-weeks |
| First complete service | Run The Devil’s Tables in Rust alongside the existing Node game.                      | 14–23 engineer-weeks |
| Full release           | Switch the game as one process after all gameplay, data and distribution checks pass. | 50–85 engineer-weeks |

These are rough estimates for a stable scope. The current Node game stays usable throughout development. If the only goal is faster rolls and lower peak memory, measure a worker pool and streaming export before funding the full rewrite.

## 1. What moves

| Area                                                                                                                           | Destination                                                                | Boundary                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Both HTTP servers, WebSockets, authentication, account recovery, logging and configuration                                     | Native Rust                                                                | Preserve HTTP, cookie and socket behavior. Keep one game process and an independently launchable editor.                                         |
| SQLite, migrations, content registry, paths, backups and file operations                                                       | Native Rust using SQLite                                                   | Open the existing directory and schema. Preserve the old server’s ability to reopen them through the rollback window.                            |
| Dice, saves, matching pools, character creation, warnings, composition, combat, group rules, calendar and table interpretation | Pure Rust libraries                                                        | The server validates every action. Compile the subset needed for local previews and editing to WebAssembly where it earns its cost.              |
| 3D simulation                                                                                                                  | Rust physics worker, conditional on fairness and replay tests              | Three.js draws recorded poses. A change of physics engine can change outcomes. Treat it as a separate release decision.                          |
| Systems, tables, campaign formats, import/export, file validation, media metadata, thumbnail generation                        | Rust libraries shared by services and command-line tools                   | Respect each format’s separate limits, trust rules, compatibility versions and partial-failure behavior.                                         |
| API types and schema publishing                                                                                                | Rust-owned definitions with generated TypeScript and versioned JSON Schema | Preserve the existing wire and file formats. Keep the current Zod generator until the new generator passes comparison.                           |
| Game, Tables and Room Config screens                                                                                           | React, TypeScript, CSS and browser APIs                                    | Keep DOM, state, drafts, local storage, accessibility, touch, map gestures, Three.js, Web Audio, Milkdown and Markdown rendering in the browser. |
| Browser tests, UI build, artwork and development tooling                                                                       | Vite, Playwright, Node and small platform launchers where useful           | Keep the tools that drive real browsers or author static assets. Ship their outputs. The fonts repository and game-system content remain data.   |

The current checkout has **231 distinct explicit API method/path pairs**, including 15 shared between servers, plus player-preview middleware, two static applications and a WebSocket protocol. There are **51 SQLite tables**. About 34,600 lines in `server/src` and 7,000 in `shared/src` exclude `*.test.*`. The largest group of routes is gameplay, with 92 in P7 alone. Port by behavior, including what a user must never be shown.

### Evidence behind the order

| Local observation on Node 22                                                                                                                                                               | Consequence                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Four isolated exports of eight synthetic 16 MiB maps took about 1.4–1.8 s in the exporter, with about 288 MiB of extra resident memory. The response adds another copy.                    | Start with streaming. The current [exporter](../server/src/campaign-export.ts#L199) retains the files and [builds the whole ZIP](../server/src/campaign-export.ts#L569). Import already expands in chunks but performs synchronous work. |
| Median worker round trip over 15 throws per case fell from 150 to 8 ms for 1d20 and from 507 to 207 ms for 20d20 with a warm worker.                                                       | Compare Rust with a pooled Cannon baseline. Worker startup already accounts for much of the cost.                                                                                                                                        |
| One synthetic grid edit over 280 tables took about 20 ms in Node.                                                                                                                          | Prioritize identical parser behavior. Test real browser costs before adding WASM to the startup path.                                                                                                                                    |
| A disposable Toybox room exported first as v3 and then as v4 with a `$director.` value. The tabletop staged both. The sibling checker rejected both versions and rejected v4 `groupState`. | Add cross-repository fixtures immediately. Treat the app’s [version and privacy rules](../server/src/campaign-bundles.ts#L708) as authoritative.                                                                                         |

These are small Cloud measurements of the existing software. They establish neither a Rust speedup nor a production capacity limit. A streaming Node exporter could also solve the memory problem. The stronger reasons to complete the port are standalone distribution and sharing one implementation across server, CLI and selected browser functions.

## 2. Target architecture

```text
React game and Tables clients
  ├── generated TypeScript contracts and optional lazy WASM modules
  └── HTTP and /ws using the existing browser protocol
            │
devils-toys executable
  ├── serve      game API, live room connections, embedded game assets
  ├── tables     editor API and assets, no room sockets
  ├── accounts   local recovery
  ├── systems    validate, catalog, schema, bundle, export
  ├── tables …   extract, check and import repository sets
  └── campaign   check and build author bundles
            │
application services → domain libraries → explicit storage and I/O adapters
            │
DEVILS_TOYS_DATA_DIR     SQLite, systems, uploads, stages, logs and caches
```

Use a Cargo workspace beside the npm workspaces. The following are proposed boundaries. Start small and split crates only when the build targets or dependencies actually differ.

| Package or module      | Responsibility and likely tools                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts`            | Serde transport types, event variants, typed IDs, input validation and a single path for TS generation, for example ts-rs. Use separate request, storage and reader-specific response types.                   |
| `rules` and `formats`  | Pure functions for model changes, game math, system composition, table parsing, Wiki directives, bundle shapes and version rules. No DB, network, browser, file or clock access.                               |
| `archives` and `media` | Bounded readers/writers with ZIP64, tar and gzip support. Prototype `zip`, `tar`, `flate2`, `image` and a metadata reader. Verify codecs, streaming behavior, licenses and platform support before committing. |
| `physics`              | Rapier prototype with explicit time and work limits, test randomness, shape mapping and compact replay buffers.                                                                                                |
| `store`                | Bundled SQLite through `rusqlite`, migrations, queries, transactions and coordinated filesystem changes.                                                                                                       |
| `app`                  | Use cases, permissions, projections for each reader, system registry, typed commands, commit results and event delivery.                                                                                       |
| `server` and `cli`     | Axum, Tokio, Tower, tracing, Clap, Rustls-based HTTP, embedded assets, service start/stop and configuration. Use one binary with independent modes.                                                            |
| `web`                  | Small `wasm-bindgen` adapters over pure libraries only. No server credentials, installed secrets or privileged code in the browser build.                                                                      |

**Runtime design.** Use a serialized write queue per process and a small bounded set of read connections. Execute complete synchronous transactions on database workers. Never hold a write lock while waiting on a network call, image codec, physics job, slow reader or socket. Work from a snapshot, prepare expensive results off-thread, then recheck identity, revision and prerequisites inside the write transaction. Commit once and publish events only after success. Preserve per-room ordering with bounded queues and reconnect/resync for slow clients.

**Transition design.** Run the Rust game against disposable copies until complete. Avoid a permanent Node native addon, a shared live game between runtimes, or a network hop per game action. For an early export trial, let Node start a local Rust child with a private, versioned job description, a confined working directory and cancellation. The final Rust service calls that same library in-process. The only planned mixed production pairing is the independent Rust editor with the Node game, subject to P3 compatibility checks.

## 3. Delivery sequence and effort

Ranges are planning estimates in **engineer-weeks** for someone familiar with Rust and the app. They include implementation, tests and review. They assume stable features, reuse of both clients and access to representative fixtures and target machines. They exclude feature redesign, waiting for signing credentials and ongoing support. Re-estimate after P1 and P3 using completed work.

| Phase     | Work                                                   | Depends on                   |    Effort |
| --------- | ------------------------------------------------------ | ---------------------------- | --------: |
| P0        | Contracts, fixtures, measurements                      | Current app                  |       2–3 |
| P1        | Archive library and first export                       | P0                           |       3–5 |
| P2        | Tables, systems, authoring and Wiki formats            | P0, P1 for bundles           |       4–7 |
| P3        | Storage, sign-in and standalone editor                 | P1–P2                        |       5–8 |
| P4        | Live game service, rooms, management, systems          | P3                           |       5–9 |
| P5        | Media, maps, tags and Wiki                             | P2–P4                        |       4–7 |
| P6        | Dice, physics, chat and table rolls                    | P2, P4                       |      6–10 |
| P7        | Characters, group, encounters, Core and roll workflows | P4–P6                        |     10–17 |
| P8        | Campaign lifecycle and companion tools                 | P1–P7                        |       4–7 |
| P9        | Client integration, WASM and generated contracts       | Start in P2, finish after P8 |       3–5 |
| P10       | Release qualification, migration and retirement        | P0–P9                        |       4–7 |
| **Total** | **Full scope**                                         |                              | **50–85** |

Pure parser, physics and packaging experiments can overlap other work. More contributors will not reduce the time in direct proportion because storage, common contracts and integration tests connect the phases. The estimate assumes a viable physics and codec implementation. Replan those areas if their prototypes fail.

### P0 — Establish the reference behavior

- [ ] Record the reference commit, Node and dependency versions. Keep building the current app. Make [the smoke harness](../scripts/harness.mjs) and [Playwright](../playwright.config.ts) accept a command per service. Allocate a clean data directory and ports per run. Keep the catalogue offline and install Toybox and Plainbox through normal installation.
- [ ] Build a differential runner that replays the same actions against separate clean instances. Record HTTP status, relevant headers, JSON, binary output, SQLite rows, files and per-viewer WebSocket transcripts. Map generated IDs consistently and freeze time and random draws in tests. Compare ordering where meaningful. Never normalize away a missing field, a privacy difference or changed odds.
- [ ] Add fixtures for a fresh install, old schemas, current data, missing content, retired systems, different book selections, incomplete creation, live encounters, public/private Wiki and staged imports. Include versions 1–4 and the two failing importer examples. Use synthetic or explicitly approved sanitized copies only.
- [ ] Extend CI to compare the routes in [the checklist](rust-port-inventory.md) with actual registrations. Track new behavior on both implementations until cutover. Baseline startup, memory, event latency, real browser interaction and archive/dice workloads.

**Exit** — The same seeded run against two Node instances agrees. Deliberately altering an audience, a ledger value or a status code makes the comparison fail. Existing failures are recorded separately.

### P1 — Deliver a bounded archive writer first

- [ ] Create the workspace, lockfile, toolchain policy, formatting, linting and CI. Build a command-line test program that takes a manifest of vetted relative paths, compression choices and generated text. Never accept a client-provided server path.
- [ ] Split [campaign export](../server/src/campaign-export.ts) into planning and writing. Node initially owns permissions, queries, portable filenames, generated JSON, exclusions and warnings. Rust writes each entry incrementally. Store already compressed media and deflate text. Pin input file versions or snapshot them safely so a replacement racing export cannot mix two room states.
- [ ] Initially write a completed temporary ZIP below the data directory, stream it through the existing response and clean up on failure, cancellation, disconnect or restart. Check free space and cap simultaneous jobs. Consider direct response streaming after testing ZIP reader compatibility and failures after headers are sent.
- [ ] Add bounded readers for campaigns, systems and table archives with separate policies. Preserve ZIP64, stored and deflated entries, directory and local-header validation, duplicate/path checks, per-file and aggregate limits counted on actual output, and the repo archive prefix rules. Reject unsafe names and link escapes before extraction. Stage in fresh directories and clean up partial writes.

**Exit** — The current tabletop reads the new export. Compare extracted bytes, metadata, warnings and re-imported state. On an isolated host test 128 MiB, 512 MiB and near the configured campaign limit with realistic media. Allow enough test storage for each case. Count peak memory for the whole process tree. A proposed target is under 64 MiB extra for one media-heavy export with a fixed entry count, growing by less than 16 MiB between the two smaller cases. Verify room traffic stays responsive. Keep the Node helper integration optional if the added installation cost outweighs the benefit.

### P2 — Port formats, validation and author tools

- [ ] Move the supported dice vocabulary, row labels, CSV, Markdown, tags, links, compact tables, source ranges, JSON classification and validation to pure Rust. Preserve d44/d66 digit pairs, open-ended bands, die inference, unreachable-row warnings and link-cycle handling. Keep custom sets as Markdown. Splice only the edited lines and retarget links on renames. Load system and standalone catalogues from their respective runtime JSON.
- [ ] Implement system repository and ZIP readers for formats 1 and 2. Match the current schema’s distinctions between strict and permissive objects, omitted/default/null/empty values, dynamic keys and validation warnings. Validate all cross-references, creation steps, lists, traits, book composition, geometry, declared sounds and credit metadata. Run identical validation in the installer and CLI.
- [ ] Preserve the public [schemas](../schema) and their identifiers. First compare against Zod and Ajv with both accepted and rejected samples. Then generate or explicitly maintain the compatible draft-07 schema from the Rust model, retain old published versions, and keep a reproducible CI check. Review any public schema diff separately. Structural schema generation alone cannot express install-time references.
- [ ] Recreate `systems validate|catalog|bundle|schema` and the table extraction/check tools. Match the current `--repo` path for classification, preserve hand edits and retired IDs in additive cataloguing, and keep generated fixtures reproducible. Preserve `import-tables.mjs` as a portable text asset in repository bundles while providing a native equivalent with the same preview and confirmation.
- [ ] Port the six Wiki mention kinds and portable target rewriting. Use parser-aware source spans to avoid touching literals, escaped text, code or unrelated formatting. Verify Unicode, CRLF and line/column conversion between JavaScript UTF-16 and Rust UTF-8. Keep browser remark plugins for presentation.

**Exit** — Run the table round-trip, CSV, JSON equivalence, schema, installation and Wiki fixture suites against both implementations. Diff generated files byte-for-byte where promised. Compare semantic content for ZIPs with incidental timestamp differences. Prototype the table parser as a browser module now so editor and server cannot develop incompatible dialects.

### P3 — Prove storage and ship the editor independently

- [ ] Match [configuration](../server/src/config.ts), path resolution and redacted logging. Keep mutable state below the configured data directory. Define a predictable default for a standalone executable and print the resolved path on startup. Require an explicit existing directory for an upgrade rehearsal to avoid silently opening a new empty server.
- [ ] Port [database initialization](../server/src/db.ts) and [the migration lock](../server/src/migration-lock.ts) before allowing writes. Keep `devils-toys.sqlite`, the separate `migration-lock.sqlite` reservation, 30-second migration wait, 5-second DB busy timeout, WAL and foreign keys. Keep the lock file in place. Use schema and column detection, including old constraint rebuilds, legacy table JSON conversion and slug backfill. Reuse the exact DDL where Node recognizes it by text.
- [ ] Port `devils_session`, expiry, flags, logout, `/status`, `/me`, registry loading and refresh, password verification and `accounts list|reset|delete`. Test existing bcrypt hashes, cost 12, Unicode and legacy byte-length behavior in both directions. Recheck the verified hash during login under the write transaction. Preserve hidden terminal input, piped confirmation, last-admin safeguards and session revocation.
- [ ] Build the Tables HTTP service with the 23 editor registrations, including the 15 shared with the game. Keep its 8 MiB JSON limit, guide, bundle tools, CSV and table tags. Preserve signed-in reads, GM writes, admin-only repository/destructive actions and system table classification. Test the editor while the game is stopped.
- [ ] Compare Node/Node, Node game/Rust editor and Rust/Rust as soon as available. Exercise concurrent startup, edit, logout, replacement of installed content and CLI resets. Verify refresh across processes when system content changes under the same ID.

**Exit** — On disposable databases, boot older → current Node → Rust → current Node and older → Rust directly. Restart twice and boot both roles concurrently. Compare schema, indexes, rows and files, and pass SQLite integrity and foreign-key checks. Users can sign in through either server and edit tables without disrupting the game. Allow an editor-only rollout only after a restore rehearsal.

### P4 — Bring up the game service on copies

- [ ] Recreate Axum routes including order-sensitive names, path decoding, error bodies, game JSON limit of 1 MiB, static assets and redirects. Port initial setup with a concurrent first-admin test, accounts, invitations, reset links, room discovery and management, stable Unicode slugs, per-room roles, archived rooms, configuration, calendar recurrence, help, credits, project documents and the editor link.
- [ ] Centralize the distinction between account privileges, membership, configuration access and read-only player preview. A nonmember admin can configure a room without joining it. Preview must remain scoped to the room and player, including downloads, generic previews, nested API URLs, cache headers and denied mutations. Preserve intentional 404s that hide resources.
- [ ] Port the system lifecycle. Support repository, catalogue and upload. Retain HTTPS-only fetching, the explicit host allowlist at every redirect, token scoping to the intended API host, timeouts and streaming byte limits. Keep marker-first version selection, dotted comparisons, breaking-release acknowledgement, room configuration upgrades, atomic content replacement, retirement and safe deletion. Invalidate all content caches. Require both installed files and a registry row. A broken installation must not prevent loading unrelated systems.
- [ ] Rebuild [the socket protocol](../server/src/realtime.ts). Keep `/ws`, cookie validation, `ready`, joined versus watching tabs, scene pings, presence, multi-tab behavior, a 25-second heartbeat, a 10-second departure grace period, a 30-second session sweep and revocation close code 4001. Recheck authorization at delivery. Watchers receive permitted update events only, plus access-control messages. Apply per-reader filtering before enqueuing a payload.

**Exit** — Repeat setup races, invite/revoke, cross-role preview, hidden calendar events, handoff, reconnect, interrupted install and deletion tests. Verify access loss with an open socket and an in-flight operation. Cross-feature endpoints such as management of characters stay open on the checklist until P7 supplies their full behavior.

### P5 — Port the Library, maps, audio, tags and Wiki

- [ ] Stream multipart uploads to bounded temporary files. Enforce per-type and whole-instance quotas under concurrency, validate signatures and safe UTF-8, preserve names and associations, remove abandoned files and check authorization before every download. Support range and HEAD requests, content types, image versions, redirects, cache policies and revealed references.
- [ ] Verify image decode limits, EXIF rotation, WebP thumbnails, crop quality, cache invalidation and job deduplication against Sharp. Check every accepted image type on target operating systems. A Rust binding to a native codec is acceptable if it can ship safely. Document any sidecar libraries if a fully self-contained build fails.
- [ ] Port map annotations and undo, scene state, portraits, audio metadata and playback state, track order, playlists, installed system sounds and attribution. Keep actual audio playback and gesture handling in the browser.
- [ ] Preserve room and subject-specific tag filtering, feature switches, Wiki ownership, private folder pruning, optimistic revisions, search, links, mention access on read and one-to-one map legends with independent visibility. Preserve plain text fallback for targets no longer accessible. Retest references to characters, hirelings, items and NPCs in P7.

**Exit** — Reuse media/audio, playlist, tags, Wiki, image, portrait, race and preview tests. Exercise disk-full, simultaneous uploads, slow downloads, interrupted replacements and access revocation. Check the response and the socket traffic for forbidden names, IDs and URLs.

### P6 — Port chat, rolls and physics

- [ ] Implement one server-owned roll model with injectable test draws. Preserve slash commands, selectors, modifiers, custom repeated labels, percentile and paired dice, checks, saves, matching pools, private histories, table link chains, four visibility modes and the existing audience of every chat and dice event. Keep the ordinary random path for rooms with physics off.
- [ ] Replace the [synchronous retry context](../server/src/dice-physics.ts#L120) with explicit preparation and commit. Keep earlier choices stable through dependent rolls, revalidate the state and viewer after asynchronous preparation, apply effects exactly once and never broadcast partial results. Preserve the existing separation between replay data and persisted rolls.
- [ ] Prototype Rapier against the current geometry and outcome mapping. Handle the d4 tip, odd dice with unnumbered faces, custom convex hulls, kept dice as fixed bodies, cocked-die impulses, full-tray bounds, the 40-physical-die limit and the current timeout/error path. Record matching face indices and 30 Hz frames with seven pose values per die. Bound CPU concurrency and make timeouts stop work.
- [ ] Test every shape with seeded single, crowded, custom and continuation cases. Decode the final recorded pose independently with the existing client and verify every face and total. Compare per-face distributions, repeated outcomes, failure rates and correlations over a predeclared sample size and tolerance. Test across architectures. Exact trajectories will differ between engines.

**Exit** — A denied or stale action cannot commit, a public notice cannot leak a private result and all recorded faces agree with mechanics. Compare latency with warm Cannon and include serialization. If Rapier fails, keep the current game available and evaluate a compatible embedded Cannon runtime or a separate legacy worker. A Node worker would postpone the Node-free claim. Never silently switch a physical room to ordinary RNG.

### P7 — Finish game mechanics in playable slices

| Order | Work                                                                                                                                                                                                                 | Essential proof                                                                                                                                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 7a    | Character context, admission, ownership, linking, assignment, roster, portraits, fields, entries, weapons, inventory, vices, rules and creation                                                                      | Rerunning a creation step replaces its own contribution. Stable step IDs survive upgrades. Typed slots and weapon records change together. Warnings stay advisory. |
| 7b    | Room items, catalogue overrides, retire/restore, cross-room copies, group sheets, Director fields, hirelings, assets, starship holds and obligations                                                                 | Prevent cross-system leakage. Keep group privacy when a module is disabled. Verify bulky continuation slots, defaults and concurrent sheet updates.                |
| 7c    | NPCs, reveals, clones, spawns, encounters, combatants, sides, initiative, opening saves, zones and map positions                                                                                                     | Test preparation, activation, combatant removal, cleanup and room boundaries. Never expose a hidden opponent through a secondary lookup.                           |
| 7d    | Shared and server `core-*` mechanics, meters, progression, gear, protection, cover, aim, shooting, reaction turns, chase, heat, Plan B, feats, roulette, spotlight, shopping, recovery, time-out and supporting cast | Replay complete action sequences including interruptions, retries, concurrent rerolls and disconnects. Verify every spend, grant and committed action occurs once. |

Split the large `/rolls` handler in [index.ts](../server/src/index.ts#L1812) by action type. Keep validation, dice preparation, state transition, data writes and visibility decisions separately testable. Resolve declared features and book combinations on the server. Implement application capabilities in Rust while systems remain installable data with no executable extensions.

**Exit** — Close the 92 gameplay rows and any deferred P4–P6 integrations. Run character, group, NPC, encounter, Core and dice tests with both fixtures and representative composed systems. Compare the state and events after every action, including stale submissions. Verify save races from separate browser tabs.

### P8 — Complete campaign import, export and the authoring kit

- [ ] Reuse P1 for upload and extraction. Port new-room creation and stage → preview → apply/discard, including ownership and room checks, expiry, reaping, storage accounting, import policy, compatibility and warnings. Separate inspection from mutation. Preserve retryable stages on an apply failure.
- [ ] Support versions 1–4, documented manifest fallback, system-specific settings and wildcard restrictions. Version 3 introduced configuration and group state. Version 4 protects Director values. Never downgrade those values into a public field. Export prepared material only, excluding players, chat, running encounters and transient chase state. Keep item keys, path references, legends, Wiki labels, playlists, portraits and server-wide table import warnings.
- [ ] Match [ledger](../server/src/campaign-ledger.ts) source and state digests byte-for-byte, including JavaScript string conversion, JSON ordering where relevant, null handling and separators. Stream file digests. Test a Node import followed by a Rust update and the reverse. Include unchanged, changed upstream, edited locally, deleted, renamed, split campaigns and all skip/replace/add decisions.
- [ ] Coordinate same-volume file moves and SQLite writes with recorded intent and recovery for interruption. Roll back moved files on ordinary failures. Inject process stops between staging, rename, commit and cleanup. Recovery must distinguish committed work from an interrupted move and must never delete an unrelated upload.
- [ ] In the sibling importer, fix the v3/v4 checker and documentation against the P0 fixtures as an independent change that can land early. Provide native `campaign check` and `campaign build` with optional `--system`, stable file order and timestamps, clear warnings, matching exit codes and a documented release pairing. Keep the dependency-free Node commands usable for existing authors while native downloads are introduced. Keep placeholder artwork and author prompts optional.

**Exit** — Old and new readers accept each other’s supported exports. Verify import → export → import by comparing the actual room and file contents. Compare both importer sample campaigns and all four format versions. Confirm Director-only material stays private, the source campaign is unchanged after failure and reapplying an unchanged bundle introduces no duplicates.

### P9 — Finish the browser boundary

| Client responsibility                                                                                                          | Implementation                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DTOs, enums, feature names, defaults and event types currently in `shared/src/index.ts`                                        | Generate TypeScript in CI. Make drift a build failure. Preserve JS-safe IDs, omitted versus null fields, dates and camelCase. Never serialize a DB row directly as a response.                                                                               |
| Tables grid parsing, CSV, splice, rename and link repair                                                                       | Load the P2 module in the editor. Pass one document or edit per call. If WASM fails to load, preserve drafts and use a tested compatible fallback or disable unsafe writes with an explanation.                                                              |
| Creation preview, item mechanics, character warnings, calendar math, starship capacities and Core modifiers                    | Share pure Rust via WASM when immediate offline calculation is valuable. Otherwise return authorized derived values through existing responses or an explicitly versioned addition. Compare any retained TypeScript helpers against the same fixture corpus. |
| 3D preview                                                                                                                     | Keep Three.js, textures, audio and interpolation. Consider lazy WASM for the appearance preview only, or ship sampled preview trajectories if acceptable. Actual throws always replay server frames.                                                         |
| React hooks, form state, scrolling, focus, rich editing, Markdown rendering, transport, reconnection, accessibility and styles | Retain TypeScript. Keep both clients independently buildable. Preserve generated texture and font assets, screenshots and browser automation.                                                                                                                |

**Exit** — Run the unchanged clients against Rust before replacing shared helpers. Then run the integrated clients against both backends during the rollback window. Test slow phones, touch, keyboard, reduced motion, no WebGL, a failed WASM download, stale tabs and a slow network. Measure compressed bytes, startup, time to first interaction and grid edit latency. Retain small TS presentation helpers when WASM increases cost without improving consistency.

### P10 — Package, release and retire the old runtime

- [ ] Build both Vite bundles in CI and embed them, the guide and its images, project documents, notices, public schemas, repository tables and the repository import script. Use an explicit asset allowlist. Never package the data directory, fixture systems, installed books, user media, GitHub tokens or host configuration. Audit dependency and artwork licensing.
- [ ] Publish tested Windows x64, Linux x64 and macOS Apple Silicon/Intel builds, with Linux arm64 when hosting hardware is available for testing. These are proposed targets. Test on clean machines without Node, system SQLite or a development toolchain. Check system TLS roots, codecs, long and non-ASCII paths, executable signing, notarization, checksums and license notices. Ship a documented platform package if a native library cannot be embedded.
- [ ] Preserve the game and editor ports (4000 and 4100), `HOST` behavior, `DEVILS_TABLES_URL`, all settings in [the environment example](../.env.example), the `/data` mount, reverse-proxy behavior and existing URLs. Update Dockerfile, Compose, WSLC, platform launchers, CLI help, editor start hints and deployment/backup docs. Verify editor discovery under both loopback and separate-container networking.
- [ ] Keep existing npm commands as developer wrappers during the transition. Run a release candidate on a copied instance, then an opt-in noncritical table, then a supported release with both previous builds available. Complete the rollback rehearsal below before changing the default. Remove old runtime modules only after a stable release window, equivalent tests and a clean upgrade/restore record.

**Exit** — A clean host can start from scratch, install a system, play, run the optional editor, export, recover an account and restore an older data directory with no Node server. The previous release can recover a tested backup. Publish any platform or feature exceptions prominently.

## 4. How to decide whether it is ready

### Test and release gates

| Gate                | Required evidence                                                                                                                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Behavioral coverage | Every checklist row closed with a passing scenario or a separately reviewed intentional change. Exercise success, bad input, denial and stale writes where applicable. Compare both servers’ route exposure.                                                                                    |
| Confidentiality     | Independent anonymous, player, other-player, member GM, nonmember GM, administrator, watcher, generic-preview, specific-preview and revoked-session cases. Check direct reads, searches, export, nested links, downloads and socket event absences. Any unauthorized disclosure blocks release. |
| Data compatibility  | Fresh, old and migrated fixtures survive restart and cross-open tests. No lost rows, changed ownership, unexpected rewrites, orphaned media, duplicate effects or unreported digest changes. Use both concurrent-service and forced-failure runs.                                               |
| Game correctness    | Identical deterministic results with supplied draws, visibility and state transitions. Independent physical replay and distribution checks. Include linked tables and concurrent roll continuations.                                                                                            |
| Host performance    | Compare release builds on the same hardware and data. Measure startup, RSS, CPU, p50/p95/p99 operation latency, timeouts and queue depth. Exercise one GM and ten active players with multiple tabs during large imports, exports and rolls.                                                    |
| Distribution        | Test each advertised platform, fresh install, upgrade, rollback, editor on/off, reverse proxy, standalone and container modes. Ensure failed or missing optional features give actionable errors.                                                                                               |

Suggested initial budgets beyond P1 are no more than a 10% p95 regression in ordinary requests on a repeatable workload, no heartbeat losses under archive load, and no increase in initial game JavaScript plus WASM bytes without a measured user benefit. Compare CPU and wall-clock separately. Calibrate these targets from P0 rather than treating them as existing guarantees. A performance win never offsets a confidentiality or data-integrity failure.

**CI during migration.** Keep the existing Node 22 checks in [CI](../.github/workflows/ci.yml), including format, typecheck, schema, fixture tables, unit tests, build, all 20 smoke scripts and 13 Playwright spec files. Run the companion checker tests in its own repository. Add `cargo fmt --all -- --check`, Clippy with warnings denied, locked workspace tests, WASM build and browser tests, interface generation checks, dependency/license review and release-mode comparisons. Add parser property tests and bounded malformed-input tests. Port the intent of server unit tests to Rust before retiring them. Keep black-box tests independent of implementation. All database tests must use isolated directories, with the existing setup guard for Node tests.

### Cutover and rollback runbook

1. **Prepare.** Record current binaries/images, environment, absolute data path and an inventory of installed systems, staged campaigns and uploads. Select a maintenance window. Finish or explicitly defer in-flight uploads and games. Keep the previous release available.
2. **Quiesce.** Stop both services and any CLI writers. Make a consistent backup of the **entire** data directory, including SQLite side files, systems, uploads and import records. Protect it like production data. Verify a restore into a separate directory before relying on it.
3. **Rehearse.** Start the candidate on a copy with isolated ports and outbound catalogue access disabled. Run migrations twice, verify integrity and foreign keys, sign in through both interfaces, check private views, export a campaign and verify media. Stop it and reopen the copy with the prior release. Resolve differences before proceeding.
4. **Switch.** Make a fresh offline backup if the live instance changed after rehearsal. Start only the intended game process against the explicit original directory. Verify status, login, counts, existing room URLs and a private roll. Start the editor separately and verify a shared session. Keep the instance closed to normal writes until the smoke checks pass.
5. **Observe.** Monitor errors, busy timeouts, storage, queue growth, memory, dropped sockets and unexpected access changes. Redact credentials, personal text, dice details and uploaded content. Stop immediately for data mismatches, privacy faults, repeated crashes or an unsafe migration.
6. **Revert safely.** Stop both services, preserve the failed directory and logs, and record whether players have written new data. If backwards compatibility was proved for this release, reopen a verified copy with the previous build to retain new writes. Otherwise restore the matched offline backup into a fresh directory, verify it and repoint both old processes. Reconcile later writes explicitly before resuming play. Restoring a snapshot alone loses work after the snapshot.

## 5. Known shortcomings and decision points

| Risk                                                                                     | Treatment and stopping point                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A long rewrite can chase a moving application.                                           | Keep the Node release usable, assign every feature change a parity fixture, and re-estimate after the exporter and editor. Both milestones provide useful stopping points.                                    |
| Native code adds release and support obligations.                                        | Prove codecs, TLS, WASM toolchains and platform builds early. Signing and testing require real target hosts. The single-executable goal is conditional until verified.                                        |
| A Rust physics library may alter the game.                                               | Require the P6 evidence. Keep the established engine available if equivalence is inconclusive. Budget a separate compatibility solution if it fails.                                                          |
| Rust will not remove SQLite write serialization or speed up browser rendering by itself. | Measure queues and user-visible timings. Keep one game service and the existing data model. Avoid scaling work that does not address observed limits.                                                         |
| Parser, schema and serialization differences can break existing material.                | Preserve field defaults, casing, ordering, identifiers and exact digest inputs. Resolve the known importer version gap separately. Avoid silent conversion.                                                   |
| A clean test suite cannot represent every installed system.                              | The Cloud checkout has Toybox and Plainbox, with synthetic composition tests. Validate additional authorized systems and sanitized old rooms before changing the default. Do not distribute private fixtures. |

### First three changes to make

1. Parameterize the smoke and browser harnesses, snapshot the HTTP and event contracts, and add isolated version 3 and 4 importer regression fixtures.
2. Add the minimal Cargo workspace, CI checks and a bounded ZIP writer with tests against the existing campaign reader. Run it offline against generated export plans.
3. Integrate the writer behind an opt-in export switch, run the memory, cancellation and live-room comparisons, then decide whether to ship that slice while the rest of the port proceeds.
