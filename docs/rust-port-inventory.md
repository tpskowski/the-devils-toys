# Rust port inventory

Use this inventory alongside the [implementation report](rust-port-report.md) and the [original plan](rust-port-plan.md). It tracks the experimental branch against tabletop `5396c78`. Each entry assigns a verification responsibility. The TypeScript implementation remains available for comparison and rollback.

## How to read the evidence

- [Route comparison](../scripts/rust/route-contract.mjs) inspects both Express entry points and compares method, path and dispatch order against the [native router](../crates/devils-toys/src/routes.rs). One advancement path has two game registrations.
- [Public acceptance](../scripts/rust/check.mjs) installs Toybox, Plainbox and generated variants in temporary directories. The [route tables](#http-operations) link to one scenario that received a 2xx response on **each** host under the specified service. A successful request proves execution. It cannot by itself establish payload, timing or access equivalence.
- [Access tests](../scripts/rust/access-contract.mjs) cover anonymous requests to every operation, out-of-room players on scoped routes, and invalid account forms. Individual scenarios also check roles, errors, committed changes and audience-specific results. See [observed responses](benchmarks/http-coverage-linux-x64.json) for status counts and additional scenarios.
- After `npm run rust:check -- --source`, run `node scripts/rust/inventory.mjs` from the checkout. It verifies the phase lists, service coverage and linked examples against the fresh public result. A new path, changed module list or missing paired example requires review.

## Modules and data

The branch has 187 server and 50 shared TypeScript source files, including test helpers and declarations, excluding `*.test.ts`. Names omit the `.ts` suffix. P3 owns the integrity of all 72 application tables, including 70 in the [shared schema](../server/src/schema-sql.ts) and two created by [startup migrations](../server/src/db.ts). Individual phases own the data they change. The separate migration lock is outside this count.

### P0 — Baseline and contracts

The [test harness](../scripts/harness.mjs) and browser tests run on Node. [Rust contracts](../crates/contracts/src) check wire data collected by the tests.

**[server/src](../server/src)** · `test-data-guard`, `test-fixture`, `test-native-author`, `test-setup`

### P1 — Archive I/O and command line

[Bounded archive I/O](../crates/archives/src) serves campaigns, table exports and system packages. The original host can opt into the native writer.

**[server/src](../server/src)** · `file-digest`, `native-campaign`, `system-tar`, `zip-memory`, `zip-safety`

### P2 — Formats, system validation and author tools

[Authoring](../crates/devils-toys/src/author), [table formats](../crates/tables/src), [system validation](../crates/devils-toys/src/systems), [themes](../crates/devils-toys/src/theme) and [Wiki targets](../crates/devils-toys/src/markdown.rs) run in the executable. The [native definitions](../crates/contracts/src/schema) drive validation and public schema generation. The [request tests](../scripts/rust/input-parity.mjs) compare every rule with the Node reference. The [document tests](../scripts/rust/definition-parity.mjs) check acceptance, normalization and error paths. The build still bundles Markdown and CSS syntax helpers.

**[server/src](../server/src)** · `build-catalogs`, `build-schema`, `builtin-systems`, `bundle-system`, `download`, `item-catalog`, `repository-table-import-script`, `retired-themes`, `roll-tables`, `rules-substitution`, `rules-tables`, `starship-parts`, `system-bundles`, `system-content`, `system-install`, `system-repo`, `system-schema`, `system-schema-json`, `systems`, `table-bundles`, `table-json`, `table-schema`, `theme-bundle`, `theme-cli`, `theme-css`, `theme-grammar`, `theme-hooks`, `theme-manifest`, `theme-preview`, `trait-catalog`, `validate-system`

**[shared/src](../shared/src)** · `item-traits`, `roll-tables`, `system-composition`, `system-creation`, `system-rules`, `system-versions`, `table-csv`, `table-markdown`, `table-tags`, `wiki-markdown`

### P3 — Database, sign-in and The Devil’s Tables

[Migrations](../crates/devils-toys/src/migrations.rs), [sessions](../crates/devils-toys/src/auth.rs), [account recovery](../crates/devils-toys/src/accounts.rs) and the [standalone editor](../crates/devils-toys/src/editor.rs) can open a shared data directory.

**[server/src](../server/src)** · `account-schema`, `accounts-cli`, `auth`, `config`, `db`, `logger`, `migration-lock`, `paths`, `schema-sql`, `session-routes`, `system-registry`, `table-editor`, `table-permissions`, `table-sets`, `table-tags`, `tables-server`

**SQLite** · `accounts`, `sessions`, `systems`, `table_sets`, `table_tags`

### P4 — Game service, rooms, system management and live events

[HTTP](../crates/devils-toys/src/web.rs), [live connections](../crates/devils-toys/src/live.rs), [rooms](../crates/devils-toys/src/game/rooms.rs), [identity](../crates/devils-toys/src/identity.rs) and [CLI keys](../crates/devils-toys/src/cli_keys.rs) run in Rust. The system and theme managers share validation with the author tools.

**[server/src](../server/src)** · `account-permissions`, `account-role-permissions`, `calendar`, `cli-keys`, `display-name`, `export-system`, `help`, `index`, `invitation-utils`, `invitations`, `maintenance`, `management`, `module-removal`, `password-resets`, `player-preview`, `preview-context`, `realtime`, `room-admin`, `room-config`, `room-config-permissions`, `room-management-permissions`, `room-slug`, `rooms`, `setup-routes`, `system-breaking`, `system-composition`, `system-configuration-upgrade`, `system-permissions`, `system-routes`, `system-rules`, `system-sources`, `system-updates`, `tables-link`, `theme-routes`, `themes`

**[shared/src](../shared/src)** · `calendar`

**SQLite** · `cli_keys`, `invitations`, `maintenance`, `memberships`, `password_resets`, `room_admin_sessions`, `room_system_configuration`, `room_system_rules`, `rooms`, `theme_assets`, `theme_bundles`, `theme_designs`, `themes`

### P5 — Library, audio, maps, tags and Wiki

[Library](../crates/devils-toys/src/game/library.rs), [playlists](../crates/devils-toys/src/game/playlists.rs), [Wiki](../crates/devils-toys/src/game/wiki.rs), [maps](../crates/devils-toys/src/game/maps.rs) and [thumbnails](../crates/devils-toys/src/thumbnails.rs) run on the host. Browser playback, drawing and rich editing stay in the clients.

**[server/src](../server/src)** · `audio`, `image-cache`, `map-notations`, `media`, `mp3-metadata`, `multer.d`, `playlists`, `portrait-files`, `room-tags`, `system-sounds`, `upload-usage`, `wiki`, `wiki-mentions`, `wiki-paths`, `wiki-permissions`

**[shared/src](../shared/src)** · `room-tags`

**SQLite** · `map_notations`, `media`, `revealed_references`, `room_playlist_tracks`, `room_playlists`, `room_state`, `room_tags`, `wiki_folders`, `wiki_mentions`, `wiki_pages`

### P6 — Dice, chat, rolls and physics

[Rolls](../crates/devils-toys/src/game/rolls.rs), [chat](../crates/devils-toys/src/game/chat.rs) and [physical throws](../crates/devils-toys/src/physics.rs) use the native service. The [Rust tray](../crates/devils-toys/src/physics/tray.rs) implements the tabletop subset of Cannon. Node provides the reference implementation for replay comparisons.

**[server/src](../server/src)** · `chat-messages`, `crew-roll`, `dice`, `dice-3d`, `dice-physics`, `dice-physics-worker`, `dice-worker`, `easter-egg-messages`, `easter-eggs`, `matching-roll-timer`, `private-roll-cleanup`, `roll-schema`, `tables`

**[shared/src](../shared/src)** · `dice-3d`, `dice-physics`

**SQLite** · `dice_preferences`, `dice_themes`, `messages`, `private_rolls`, `room_easter_eggs`

### P7 — Characters, group, encounters, DCC and Core rules

[Rules](../crates/rules/src), [characters](../crates/devils-toys/src/game/characters.rs), [encounters](../crates/devils-toys/src/game/encounters.rs), [DCC](../crates/devils-toys/src/game/dcc) and [Core](../crates/devils-toys/src/game/core) own server decisions. TypeScript still computes some local previews.

**[server/src](../server/src)** · `character-context`, `character-creation`, `character-items`, `character-link-routes`, `character-links`, `character-rooms`, `character-vices`, `characters`, `core-advancement`, `core-chase`, `core-combat`, `core-gear`, `core-heat`, `core-hero-feats`, `core-party`, `core-plan-b`, `core-protection`, `core-roulette`, `core-shooting-gamble`, `core-shopping`, `core-spotlight`, `core-supporting`, `core-time-out`, `creation-supplements`, `crew-kit`, `dcc-advancement-schema`, `dcc-attack-dice`, `dcc-attack-route`, `dcc-cast-input`, `dcc-funnel`, `dcc-level`, `dcc-level-route`, `dcc-manual-build`, `dcc-manual-choices`, `dcc-mercurial-dice`, `dcc-mercurial-history`, `dcc-occupation-weapon`, `dcc-wizard-spells`, `encounter-schema`, `encounters`, `group`, `group-rows`, `input/characters`, `input/core-advancement`, `input/core-chase`, `input/core-hero-feats`, `input/core-plan-b`, `input/core-supporting`, `input/core-time-out`, `input/dcc`, `input/group`, `input/inventory`, `meter-checks`, `npc-statblocks`, `npcs`, `room-item-routes`, `room-items`, `sheet-choices`, `sheet-input`

**[shared/src](../shared/src)** · `attack-maneuver`, `character-context`, `character-items`, `character-warnings`, `core-advancement`, `core-chase`, `core-combat`, `core-dice-pool`, `core-difficulty`, `core-grit`, `core-heat`, `core-hero-creation`, `core-hero-feats`, `core-plan-b`, `core-spotlight`, `core-supporting`, `core-time-out`, `dcc-abilities`, `dcc-advancement`, `dcc-attack`, `dcc-check`, `dcc-cleric-roll`, `dcc-inventory`, `dcc-legacy-spells`, `dcc-mercurial-actions`, `dcc-spell-entries`, `group-assets`, `group-composition`, `group-privacy`, `sheet-field-values`

**SQLite** · `character_links`, `character_resource_spends`, `characters`, `core_accurate_aims`, `core_advancement_grants`, `core_combat_cover`, `core_covering_fire`, `core_encounter_action_commits`, `core_plan_b_heroes`, `core_punch_reloads`, `core_roll_spends`, `core_roulette_outcomes`, `core_spotlight_actions`, `core_time_outs`, `custom_npcs`, `dcc_hp_rolls`, `dcc_mercurial_dice`, `dcc_round_deeds`, `dcc_wizard_studies`, `encounter_action_uses`, `encounter_attack_history`, `encounter_card_drafts`, `encounter_card_rounds`, `encounter_combatants`, `encounter_sides`, `encounter_zones`, `encounters`, `group_assets`, `group_hirelings`, `group_obligations`, `initiative_member_uses`, `initiative_slot_members`, `initiative_slots`, `legacy_character_rooms`, `meter_checks`, `room_items`, `room_retired_items`

### P8 — Campaigns and importer compatibility

The [campaign service](../crates/devils-toys/src/game/campaign) handles import, review, apply and export. The companion checker and builder can delegate to the same executable.

**[server/src](../server/src)** · `campaign-apply`, `campaign-bundles`, `campaign-configuration`, `campaign-export`, `campaign-ledger`, `campaign-routes`, `campaign-selection`, `campaign-staging`, `campaign-wiki-mentions`

**SQLite** · `room_import_entries`, `room_imports`

### P9 — Browser integration and shared code

[Generated contracts](../shared/src/wire.ts) coexist with handwritten types. [Tables WASM](../scripts/rust/wasm.mjs) is optional. React, local state, theme loading and rendering remain in the browser.

**[shared/src](../shared/src)** · `index`, `theme-loader`, `theme-sample`, `theme-styles`, `themes`, `wire`

### P10 — Distribution

The [packager](../scripts/rust/release.mjs) validates embedded assets, writes notices and builds a platform ZIP. See the [trial guide](rust-host.md), [container build](../Dockerfile.rust) and [optional platform workflow](../.github/workflows/rust.yml). Release signing, testing on hardware and production adoption remain separate decisions.

## Behavior outside the HTTP table

| Area             | Checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live connections | [Socket lifetimes](../scripts/rust/live-contract.mjs) covers joining, multiple tabs, reconnection grace, pings and logout. [Notification audiences](../scripts/rust/notification-contract.mjs) checks changes to access, themes, calendar, private Wiki content, tags, media, playlists, items and messages across two rooms and a watcher.                                                                                                                                                           |
| Game events      | [Chat](../scripts/rust/chat-contract.mjs), [rolls](../scripts/rust/roll-contract.mjs), [encounters](../scripts/rust/encounter-contract.mjs), [matching rolls](../scripts/rust/matching-contract.mjs), [media](../scripts/rust/media-contract.mjs) and [campaigns](../scripts/rust/campaign-contract.mjs) check additional data and ordering. [Wire observations](../scripts/rust/wire-parity.mjs) round-trip selected frames through Rust.                                                            |
| HTTP middleware  | [HTTP cases](../scripts/rust/http-contract.mjs) exercise HEAD, OPTIONS, ranges, caching, malformed bodies, static files and deep links. [Rooms](../scripts/rust/room-contract.mjs) and [media](../scripts/rust/media-contract.mjs) exercise scoped previews and nested links.                                                                                                                                                                                                                         |
| Data safety      | [Directory migrations](../scripts/rust/migration-contract.mjs), [system upgrades](../scripts/rust/upgrade-contract.mjs), [rollback](../scripts/rust/system-rollback.mjs), [campaign restart](../scripts/rust/campaign-restart.mjs), [interruption](../scripts/rust/campaign-interrupt.mjs), [full storage and interrupted uploads](../scripts/rust/disk-contract.mjs), [export backpressure](../scripts/rust/export-pressure.mjs) and [shutdown](../scripts/rust/shutdown.mjs) use temporary storage. |
| Commands         | [Accounts](../scripts/rust/account-contract.mjs), [maintenance](../scripts/maintenance-smoke.mjs), [author tools](../scripts/rust/author-parity.mjs), [theme tools](../scripts/rust/theme-contract.mjs), [repository import](../scripts/rust/repository-contract.mjs) and [campaign kit](../scripts/rust/importer-contract.mjs). The last check requires a separate kit checkout.                                                                                                                     |
| Packaging        | [Standalone trial](../scripts/rust/package-contract.mjs), [browser changeover](../scripts/rust/browser-restart.mjs) and [container trial](../scripts/rust/docker-contract.mjs) cover installation, the editor, recovery and restart. [Editor browser checks](../scripts/rust/editor-browser.mjs) exercise WASM and fallback behavior.                                                                                                                                                                 |

## HTTP operations

The lists contain 277 distinct method and path combinations. The game exposes 269, the editor exposes 27 and 19 appear on both. A dash indicates the operation belongs to the other service.

| Phase                | Game only | Tables only |   Both | Distinct |
| -------------------- | --------: | ----------: | -----: | -------: |
| [P3](#p3-operations) |         0 |           8 |     19 |       27 |
| [P4](#p4-operations) |        67 |           0 |      0 |       67 |
| [P5](#p5-operations) |        42 |           0 |      0 |       42 |
| [P6](#p6-operations) |        16 |           0 |      0 |       16 |
| [P7](#p7-operations) |       118 |           0 |      0 |      118 |
| [P8](#p8-operations) |         7 |           0 |      0 |        7 |
| **Total**            |   **250** |       **8** | **19** |  **277** |

### P3 operations

Database, sign-in and The Devil’s Tables

| Method and path                                  | Game                                                  | Tables                                                    |
| ------------------------------------------------ | ----------------------------------------------------- | --------------------------------------------------------- |
| `GET /api/guide`                                 | —                                                     | [shared](../scripts/rust/shared-contract.mjs)             |
| `POST /api/login`                                | [account](../scripts/rust/account-contract.mjs)       | [maintenance-smoke](../scripts/maintenance-smoke.mjs)     |
| `POST /api/logout`                               | [live](../scripts/rust/live-contract.mjs)             | [table](../scripts/rust/table-contract.mjs)               |
| `GET /api/maintenance`                           | [maintenance-smoke](../scripts/maintenance-smoke.mjs) | [maintenance-smoke](../scripts/maintenance-smoke.mjs)     |
| `GET /api/me`                                    | [account](../scripts/rust/account-contract.mjs)       | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `GET /api/status`                                | [account](../scripts/rust/account-contract.mjs)       | [table](../scripts/rust/table-contract.mjs)               |
| `GET /api/table-export`                          | —                                                     | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `POST /api/table-import`                         | —                                                     | [table](../scripts/rust/table-contract.mjs)               |
| `GET /api/table-repo-export`                     | —                                                     | [shared](../scripts/rust/shared-contract.mjs)             |
| `GET /api/table-sets`                            | [table](../scripts/rust/table-contract.mjs)           | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `POST /api/table-sets`                           | [chat](../scripts/rust/chat-contract.mjs)             | [maintenance-smoke](../scripts/maintenance-smoke.mjs)     |
| `DELETE /api/table-sets/:setId`                  | [tables-smoke](../scripts/tables-smoke.mjs)           | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `GET /api/table-sets/:setId`                     | [tables-smoke](../scripts/tables-smoke.mjs)           | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `PATCH /api/table-sets/:setId`                   | [tables-smoke](../scripts/tables-smoke.mjs)           | [shared](../scripts/rust/shared-contract.mjs)             |
| `POST /api/table-sets/:setId/duplicate`          | [shared](../scripts/rust/shared-contract.mjs)         | [shared](../scripts/rust/shared-contract.mjs)             |
| `POST /api/table-sets/:setId/import-csv`         | —                                                     | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `GET /api/table-sets/:setId/repo-bundle`         | —                                                     | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `GET /api/table-sets/:setId/tables/:tableId/csv` | —                                                     | [shared](../scripts/rust/shared-contract.mjs)             |
| `GET /api/table-tags`                            | [shared](../scripts/rust/shared-contract.mjs)         | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `POST /api/table-tags`                           | [shared](../scripts/rust/shared-contract.mjs)         | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `DELETE /api/table-tags/:slug`                   | [shared](../scripts/rust/shared-contract.mjs)         | [shared](../scripts/rust/shared-contract.mjs)             |
| `PATCH /api/table-tags/:slug`                    | [table](../scripts/rust/table-contract.mjs)           | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `POST /api/table-tags/:slug/merge`               | [shared](../scripts/rust/shared-contract.mjs)         | [table](../scripts/rust/table-contract.mjs)               |
| `GET /api/table-templates/sample.csv`            | —                                                     | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) |
| `GET /api/theme-assets/:hash`                    | [theme](../scripts/rust/theme-contract.mjs)           | [theme](../scripts/rust/theme-contract.mjs)               |
| `GET /api/themes`                                | [shared](../scripts/rust/shared-contract.mjs)         | [shared](../scripts/rust/shared-contract.mjs)             |
| `GET /api/themes/:id/design/:hash/:compiler`     | [theme](../scripts/rust/theme-contract.mjs)           | [theme](../scripts/rust/theme-contract.mjs)               |

### P4 operations

Game service, rooms, system management and live events

| Method and path                                          | Game                                                      | Tables |
| -------------------------------------------------------- | --------------------------------------------------------- | ------ |
| `GET /api/account/cli-keys`                              | [cli](../scripts/rust/cli-contract.mjs)                   | —      |
| `POST /api/account/cli-keys`                             | [cli](../scripts/rust/cli-contract.mjs)                   | —      |
| `DELETE /api/account/cli-keys/:id`                       | [cli-keys-smoke](../scripts/cli-keys-smoke.mjs)           | —      |
| `GET /api/accounts`                                      | [account](../scripts/rust/account-contract.mjs)           | —      |
| `POST /api/accounts`                                     | [download](../scripts/rust/download-contract.mjs)         | —      |
| `PATCH /api/accounts/:accountId/password`                | [account](../scripts/rust/account-contract.mjs)           | —      |
| `GET /api/admin/systems`                                 | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `POST /api/admin/systems`                                | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `DELETE /api/admin/systems/:systemId`                    | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `GET /api/admin/systems/:systemId/export`                | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `POST /api/admin/systems/:systemId/restore`              | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `POST /api/admin/systems/:systemId/retire`               | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `POST /api/admin/systems/:systemId/update`               | [source](../scripts/rust/source-contract.mjs)             | —      |
| `GET /api/admin/systems/catalog`                         | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `POST /api/admin/systems/import`                         | [source](../scripts/rust/source-contract.mjs)             | —      |
| `GET /api/admin/systems/updates`                         | [systems-smoke](../scripts/systems-smoke.mjs)             | —      |
| `DELETE /api/cli-keys/current`                           | [cli](../scripts/rust/cli-contract.mjs)                   | —      |
| `GET /api/help`                                          | [help-smoke](../scripts/help-smoke.mjs)                   | —      |
| `GET /api/help/images/:name`                             | [help-smoke](../scripts/help-smoke.mjs)                   | —      |
| `GET /api/invitations/:token`                            | [smoke](../scripts/smoke.mjs)                             | —      |
| `POST /api/invitations/:token/redeem`                    | [account](../scripts/rust/account-contract.mjs)           | —      |
| `GET /api/management`                                    | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `POST /api/management/characters`                        | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `DELETE /api/management/characters/:characterId`         | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `PATCH /api/management/characters/:characterId`          | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `PUT /api/management/maintenance`                        | [maintenance-smoke](../scripts/maintenance-smoke.mjs)     | —      |
| `POST /api/management/players`                           | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `PATCH /api/management/players/:playerId/password`       | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `POST /api/management/players/:playerId/password-reset`  | [account](../scripts/rust/account-contract.mjs)           | —      |
| `PATCH /api/management/players/:playerId/role`           | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `DELETE /api/management/players/:playerId/rooms/:roomId` | [room-actions](../scripts/rust/room-actions.mjs)          | —      |
| `PUT /api/management/players/:playerId/rooms/:roomId`    | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `POST /api/management/rooms`                             | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `DELETE /api/management/rooms/:roomId`                   | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `PATCH /api/management/rooms/:roomId`                    | [management-smoke](../scripts/management-smoke.mjs)       | —      |
| `POST /api/management/themes`                            | [theme](../scripts/rust/theme-contract.mjs)               | —      |
| `DELETE /api/management/themes/:id`                      | [theme](../scripts/rust/theme-contract.mjs)               | —      |
| `PUT /api/management/themes/:id`                         | [theme](../scripts/rust/theme-contract.mjs)               | —      |
| `POST /api/management/themes/image`                      | [source](../scripts/rust/source-contract.mjs)             | —      |
| `POST /api/management/themes/preview`                    | [theme](../scripts/rust/theme-contract.mjs)               | —      |
| `POST /api/password-reset`                               | [account](../scripts/rust/account-contract.mjs)           | —      |
| `POST /api/password-reset/open`                          | [account](../scripts/rust/account-contract.mjs)           | —      |
| `GET /api/project/:document`                             | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `GET /api/room-config/:roomId`                           | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `GET /api/room-config/rooms`                             | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `GET /api/rooms`                                         | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `POST /api/rooms`                                        | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `DELETE /api/rooms/:roomId`                              | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `GET /api/rooms/:roomId`                                 | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `PATCH /api/rooms/:roomId`                               | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `PUT /api/rooms/:roomId/admin-access`                    | [cli-keys-smoke](../scripts/cli-keys-smoke.mjs)           | —      |
| `PUT /api/rooms/:roomId/calendar`                        | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `POST /api/rooms/:roomId/calendar/advance`               | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `POST /api/rooms/:roomId/calendar/events`                | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `POST /api/rooms/:roomId/calendar/set-time`              | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `GET /api/rooms/:roomId/invitations`                     | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `POST /api/rooms/:roomId/invitations`                    | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `DELETE /api/rooms/:roomId/invitations/:invitationId`    | [smoke](../scripts/smoke.mjs)                             | —      |
| `GET /api/rooms/:roomId/member-options`                  | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `POST /api/rooms/:roomId/members`                        | [calendar-smoke](../scripts/calendar-smoke.mjs)           | —      |
| `DELETE /api/rooms/:roomId/members/:accountId`           | [room](../scripts/rust/room-contract.mjs)                 | —      |
| `GET /api/rooms/:roomId/rules`                           | [book](../scripts/rust/book-contract.mjs)                 | —      |
| `GET /api/rooms/:roomId/system-configuration`            | [book](../scripts/rust/book-contract.mjs)                 | —      |
| `PATCH /api/rooms/:roomId/system-configuration`          | [book](../scripts/rust/book-contract.mjs)                 | —      |
| `POST /api/setup`                                        | [account](../scripts/rust/account-contract.mjs)           | —      |
| `GET /api/systems/schema`                                | [shared](../scripts/rust/shared-contract.mjs)             | —      |
| `GET /api/tables-app`                                    | [tables-editor-smoke](../scripts/tables-editor-smoke.mjs) | —      |

### P5 operations

Library, audio, maps, tags and Wiki

| Method and path                                                 | Game                                                 | Tables |
| --------------------------------------------------------------- | ---------------------------------------------------- | ------ |
| `GET /api/media/:mediaId/file`                                  | [media](../scripts/rust/media-contract.mjs)          | —      |
| `GET /api/media/:mediaId/thumbnail`                             | [media](../scripts/rust/media-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/audio`                                  | [audio-smoke](../scripts/audio-smoke.mjs)            | —      |
| `POST /api/rooms/:roomId/audio`                                 | [audio-smoke](../scripts/audio-smoke.mjs)            | —      |
| `DELETE /api/rooms/:roomId/audio/:mediaId`                      | [audio-smoke](../scripts/audio-smoke.mjs)            | —      |
| `PATCH /api/rooms/:roomId/audio/:mediaId/tags`                  | [playlist-smoke](../scripts/playlist-smoke.mjs)      | —      |
| `PATCH /api/rooms/:roomId/audio/playback`                       | [audio-smoke](../scripts/audio-smoke.mjs)            | —      |
| `PATCH /api/rooms/:roomId/map`                                  | [media](../scripts/rust/media-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/maps/:mediaId/legend`                  | [wiki-smoke](../scripts/wiki-smoke.mjs)              | —      |
| `DELETE /api/rooms/:roomId/maps/:mediaId/notations`             | [media](../scripts/rust/media-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/maps/:mediaId/notations`                | [media](../scripts/rust/media-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/maps/:mediaId/notations`               | [media](../scripts/rust/media-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/maps/:mediaId/notations/:notationId` | [media](../scripts/rust/media-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/maps/:mediaId/notations/undo`          | [media](../scripts/rust/media-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/media`                                  | [media](../scripts/rust/media-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/media`                                 | [media](../scripts/rust/media-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/media/:mediaId`                      | [media-smoke](../scripts/media-smoke.mjs)            | —      |
| `PATCH /api/rooms/:roomId/media/:mediaId`                       | [media-smoke](../scripts/media-smoke.mjs)            | —      |
| `PATCH /api/rooms/:roomId/media/:mediaId/visibility`            | [room](../scripts/rust/room-contract.mjs)            | —      |
| `PATCH /api/rooms/:roomId/media/bulk`                           | [media](../scripts/rust/media-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/media/bulk-delete`                     | [media](../scripts/rust/media-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/playlists`                              | [playlist-smoke](../scripts/playlist-smoke.mjs)      | —      |
| `POST /api/rooms/:roomId/playlists`                             | [playlist-smoke](../scripts/playlist-smoke.mjs)      | —      |
| `DELETE /api/rooms/:roomId/playlists/:playlistId`               | [playlist-smoke](../scripts/playlist-smoke.mjs)      | —      |
| `PATCH /api/rooms/:roomId/playlists/:playlistId`                | [playlist-smoke](../scripts/playlist-smoke.mjs)      | —      |
| `POST /api/rooms/:roomId/references/:mediaId/reveal`            | [media-smoke](../scripts/media-smoke.mjs)            | —      |
| `PATCH /api/rooms/:roomId/scene`                                | [media-smoke](../scripts/media-smoke.mjs)            | —      |
| `GET /api/rooms/:roomId/system-sounds/:soundId`                 | [systems-parity](../scripts/rust/systems-parity.mjs) | —      |
| `GET /api/rooms/:roomId/tags`                                   | [tags-smoke](../scripts/tags-smoke.mjs)              | —      |
| `PUT /api/rooms/:roomId/tags/:subject/:subjectId`               | [tags-smoke](../scripts/tags-smoke.mjs)              | —      |
| `GET /api/rooms/:roomId/wiki`                                   | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/wiki/folders`                          | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `DELETE /api/rooms/:roomId/wiki/folders/:folderId`              | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `PATCH /api/rooms/:roomId/wiki/folders/:folderId`               | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `GET /api/rooms/:roomId/wiki/mentionables`                      | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/wiki/pages`                            | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `DELETE /api/rooms/:roomId/wiki/pages/:slug`                    | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `GET /api/rooms/:roomId/wiki/pages/:slug`                       | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `PUT /api/rooms/:roomId/wiki/pages/:slug`                       | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/wiki/pages/:slug/reveal`               | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/wiki/pages/from-reference/:mediaId`    | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |
| `GET /api/rooms/:roomId/wiki/search`                            | [wiki](../scripts/rust/wiki-contract.mjs)            | —      |

### P6 operations

Dice, chat, rolls and physics

| Method and path                                             | Game                                             | Tables |
| ----------------------------------------------------------- | ------------------------------------------------ | ------ |
| `GET /api/me/dice`                                          | [chat](../scripts/rust/chat-contract.mjs)        | —      |
| `PATCH /api/me/dice`                                        | [shared](../scripts/rust/shared-contract.mjs)    | —      |
| `PUT /api/me/dice`                                          | [chat](../scripts/rust/chat-contract.mjs)        | —      |
| `GET /api/rooms/:roomId/dice`                               | [chat](../scripts/rust/chat-contract.mjs)        | —      |
| `DELETE /api/rooms/:roomId/messages`                        | [chat](../scripts/rust/chat-contract.mjs)        | —      |
| `GET /api/rooms/:roomId/messages`                           | [room](../scripts/rust/room-contract.mjs)        | —      |
| `POST /api/rooms/:roomId/messages`                          | [chat](../scripts/rust/chat-contract.mjs)        | —      |
| `DELETE /api/rooms/:roomId/private-rolls`                   | [dice-smoke](../scripts/dice-smoke.mjs)          | —      |
| `GET /api/rooms/:roomId/private-rolls`                      | [chat](../scripts/rust/chat-contract.mjs)        | —      |
| `GET /api/rooms/:roomId/private-rolls/clear-preview`        | [dice-smoke](../scripts/dice-smoke.mjs)          | —      |
| `GET /api/rooms/:roomId/rolls/:visibility/:messageId/push`  | [roll](../scripts/rust/roll-contract.mjs)        | —      |
| `POST /api/rooms/:roomId/rolls/:visibility/:messageId/push` | [roll](../scripts/rust/roll-contract.mjs)        | —      |
| `GET /api/rooms/:roomId/rules-tables/:setId/:tableId`       | [room-actions](../scripts/rust/room-actions.mjs) | —      |
| `GET /api/rooms/:roomId/tables`                             | [tables-smoke](../scripts/tables-smoke.mjs)      | —      |
| `GET /api/rooms/:roomId/tables/:setId/:tableId`             | [tables-smoke](../scripts/tables-smoke.mjs)      | —      |
| `POST /api/rooms/:roomId/tables/roll`                       | [tables-smoke](../scripts/tables-smoke.mjs)      | —      |

### P7 operations

Characters, group, encounters, DCC and Core rules

| Method and path                                                                        | Game                                                 | Tables |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------ |
| `PATCH /api/rooms/:roomId/active-character`                                            | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `GET /api/rooms/:roomId/characters`                                                    | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `POST /api/rooms/:roomId/characters`                                                   | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `DELETE /api/rooms/:roomId/characters/:characterId`                                    | [ownership](../scripts/rust/ownership-contract.mjs)  | —      |
| `PATCH /api/rooms/:roomId/characters/:characterId`                                     | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `PATCH /api/rooms/:roomId/characters/:characterId/assignment`                          | [gm](../scripts/rust/gm-contract.mjs)                | —      |
| `PATCH /api/rooms/:roomId/characters/:characterId/fields`                              | [gm](../scripts/rust/gm-contract.mjs)                | —      |
| `POST /api/rooms/:roomId/characters/:characterId/advancement`                          | [growth](../scripts/rust/growth-contract.mjs)        | —      |
| `POST /api/rooms/:roomId/characters/:characterId/advancement/grant`                    | [growth](../scripts/rust/growth-contract.mjs)        | —      |
| `POST /api/rooms/:roomId/characters/:characterId/back-from-the-dead`                   | [hero](../scripts/rust/hero-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/characters/:characterId/cast-spell`                           | [spell](../scripts/rust/spell-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/characters/:characterId/check`                                | [dcc](../scripts/rust/dcc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/characters/:characterId/claim`                                | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/cleric-spell`                         | [spell](../scripts/rust/spell-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/characters/:characterId/creation`                           | [wizard](../scripts/rust/wizard-contract.mjs)        | —      |
| `PATCH /api/rooms/:roomId/characters/:characterId/creation`                            | [creation](../scripts/rust/creation-contract.mjs)    | —      |
| `POST /api/rooms/:roomId/characters/:characterId/creation/finish`                      | [creation](../scripts/rust/creation-contract.mjs)    | —      |
| `POST /api/rooms/:roomId/characters/:characterId/creation/roll`                        | [creation](../scripts/rust/creation-contract.mjs)    | —      |
| `POST /api/rooms/:roomId/characters/:characterId/entry-marks`                          | [ownership](../scripts/rust/ownership-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/finish-build`                         | [systems-parity](../scripts/rust/systems-parity.mjs) | —      |
| `POST /api/rooms/:roomId/characters/:characterId/level-up`                             | [level](../scripts/rust/level-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/characters/:characterId/level-up/hp-roll`                      | [level](../scripts/rust/level-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/characters/:characterId/level-up/hp-roll`                     | [level](../scripts/rust/level-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/characters/:characterId/linked-character`                     | [ownership](../scripts/rust/ownership-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/mercurial-effect`                     | [spell](../scripts/rust/spell-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/characters/:characterId/meter-check`                          | [hero](../scripts/rust/hero-contract.mjs)            | —      |
| `DELETE /api/rooms/:roomId/characters/:characterId/portrait`                           | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `GET /api/rooms/:roomId/characters/:characterId/portrait`                              | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/portrait`                             | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/possessions`                          | [systems-parity](../scripts/rust/systems-parity.mjs) | —      |
| `POST /api/rooms/:roomId/characters/:characterId/recovery`                             | [ownership](../scripts/rust/ownership-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/shop`                                 | [systems-parity](../scripts/rust/systems-parity.mjs) | —      |
| `POST /api/rooms/:roomId/characters/:characterId/spend`                                | [ownership](../scripts/rust/ownership-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/spotlight`                            | [hero](../scripts/rust/hero-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/characters/:characterId/unassign`                             | [characters-smoke](../scripts/characters-smoke.mjs)  | —      |
| `POST /api/rooms/:roomId/characters/:characterId/weapon-attack`                        | [dcc](../scripts/rust/dcc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/dcc-attacks/:messageId/:action`                               | [dcc](../scripts/rust/dcc-contract.mjs)              | —      |
| `GET /api/rooms/:roomId/encounters`                                                    | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters`                                                   | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `DELETE /api/rooms/:roomId/encounters/:encounterId`                                    | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `GET /api/rooms/:roomId/encounters/:encounterId`                                       | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `PATCH /api/rooms/:roomId/encounters/:encounterId`                                     | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `DELETE /api/rooms/:roomId/encounters/:encounterId/activate`                           | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/activate`                             | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/cards`                                | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/combatants`                           | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `DELETE /api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId`            | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `PATCH /api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId`             | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `GET /api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId/attack-table`  | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId/attack-table` | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/core-reaction-turn`                   | [combat](../scripts/rust/combat-contract.mjs)        | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/dcc-next-round`                       | [dcc](../scripts/rust/dcc-contract.mjs)              | —      |
| `DELETE /api/rooms/:roomId/encounters/:encounterId/opening-saves`                      | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/opening-saves`                        | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/roll-initiative`                      | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `PATCH /api/rooms/:roomId/encounters/:encounterId/sides/:side`                         | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `PATCH /api/rooms/:roomId/encounters/:encounterId/zones`                               | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `POST /api/rooms/:roomId/encounters/:encounterId/zones`                                | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `DELETE /api/rooms/:roomId/encounters/:encounterId/zones/:zoneId`                      | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `PATCH /api/rooms/:roomId/encounters/:encounterId/zones/:zoneId`                       | [encounter](../scripts/rust/encounter-contract.mjs)  | —      |
| `GET /api/rooms/:roomId/group`                                                         | [group](../scripts/rust/group-contract.mjs)          | —      |
| `PATCH /api/rooms/:roomId/group`                                                       | [group](../scripts/rust/group-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/group/:kind/:rowId/image`                                   | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `GET /api/rooms/:roomId/group/:kind/:rowId/image`                                      | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `POST /api/rooms/:roomId/group/:kind/:rowId/image`                                     | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `POST /api/rooms/:roomId/group/assets`                                                 | [group](../scripts/rust/group-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/group/assets/:assetId`                                      | [group](../scripts/rust/group-contract.mjs)          | —      |
| `PATCH /api/rooms/:roomId/group/assets/:assetId`                                       | [group](../scripts/rust/group-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/group/core-chase`                                              | [chase](../scripts/rust/chase-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/group/core-chase`                                             | [chase](../scripts/rust/chase-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/group/core-feats`                                              | [feats](../scripts/rust/feats-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/group/core-feats`                                             | [feats](../scripts/rust/feats-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/group/core-heat`                                              | [chase](../scripts/rust/chase-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/group/core-plan-b`                                             | [support](../scripts/rust/support-contract.mjs)      | —      |
| `POST /api/rooms/:roomId/group/core-plan-b`                                            | [support](../scripts/rust/support-contract.mjs)      | —      |
| `POST /api/rooms/:roomId/group/core-recovery`                                          | [support](../scripts/rust/support-contract.mjs)      | —      |
| `GET /api/rooms/:roomId/group/core-supporting`                                         | [support](../scripts/rust/support-contract.mjs)      | —      |
| `POST /api/rooms/:roomId/group/core-supporting`                                        | [support](../scripts/rust/support-contract.mjs)      | —      |
| `GET /api/rooms/:roomId/group/core-time-out`                                           | [time](../scripts/rust/time-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/group/core-time-out`                                          | [time](../scripts/rust/time-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/group/hirelings`                                              | [group](../scripts/rust/group-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/group/hirelings/:hirelingId`                                | [group](../scripts/rust/group-contract.mjs)          | —      |
| `PATCH /api/rooms/:roomId/group/hirelings/:hirelingId`                                 | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/group/hirelings/roll`                                         | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/group/obligations`                                            | [group](../scripts/rust/group-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/group/obligations/:obligationId`                            | [group](../scripts/rust/group-contract.mjs)          | —      |
| `PATCH /api/rooms/:roomId/group/obligations/:obligationId`                             | [group](../scripts/rust/group-contract.mjs)          | —      |
| `PATCH /api/rooms/:roomId/group/order`                                                 | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/instafunnel`                                                  | [dcc](../scripts/rust/dcc-contract.mjs)              | —      |
| `GET /api/rooms/:roomId/items`                                                         | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/items`                                                        | [group](../scripts/rust/group-contract.mjs)          | —      |
| `DELETE /api/rooms/:roomId/items/:itemId`                                              | [room-actions](../scripts/rust/room-actions.mjs)     | —      |
| `PATCH /api/rooms/:roomId/items/:itemId`                                               | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/items/:itemId/customise`                                      | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/items/:itemId/restore`                                        | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/items/:itemId/retire`                                         | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/items/copy-to`                                                | [group](../scripts/rust/group-contract.mjs)          | —      |
| `POST /api/rooms/:roomId/manual-build-preview`                                         | [level](../scripts/rust/level-contract.mjs)          | —      |
| `GET /api/rooms/:roomId/npcs`                                                          | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/npcs`                                                         | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `DELETE /api/rooms/:roomId/npcs/:npcId`                                                | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `PATCH /api/rooms/:roomId/npcs/:npcId`                                                 | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/npcs/:npcId/clone`                                            | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/npcs/:npcId/copy-to`                                          | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/npcs/:npcId/reveal`                                           | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `PUT /api/rooms/:roomId/npcs/catalog/:key`                                             | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/npcs/from-catalog`                                            | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `GET /api/rooms/:roomId/npcs/revealed`                                                 | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `GET /api/rooms/:roomId/npcs/spawned`                                                  | [npc](../scripts/rust/npc-contract.mjs)              | —      |
| `POST /api/rooms/:roomId/rolls`                                                        | [roll](../scripts/rust/roll-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/rolls/core-cover`                                             | [arsenal](../scripts/rust/arsenal-contract.mjs)      | —      |
| `GET /api/rooms/:roomId/rolls/core-hero`                                               | [arsenal](../scripts/rust/arsenal-contract.mjs)      | —      |
| `POST /api/rooms/:roomId/rolls/keep`                                                   | [arsenal](../scripts/rust/arsenal-contract.mjs)      | —      |
| `GET /api/rooms/:roomId/rolls/pending`                                                 | [decision](../scripts/rust/decision-contract.mjs)    | —      |
| `POST /api/rooms/:roomId/rolls/protection`                                             | [tactics](../scripts/rust/tactics-contract.mjs)      | —      |
| `GET /api/rooms/:roomId/roulette`                                                      | [hero](../scripts/rust/hero-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/roulette/:checkId`                                            | [hero](../scripts/rust/hero-contract.mjs)            | —      |
| `POST /api/rooms/:roomId/thief-checks/:messageId/luck`                                 | [dcc](../scripts/rust/dcc-contract.mjs)              | —      |

### P8 operations

Campaigns and importer compatibility

| Method and path                                  | Game                                              | Tables |
| ------------------------------------------------ | ------------------------------------------------- | ------ |
| `DELETE /api/rooms/:roomId/campaign/:token`      | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
| `GET /api/rooms/:roomId/campaign/:token`         | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
| `POST /api/rooms/:roomId/campaign/:token/apply`  | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
| `POST /api/rooms/:roomId/campaign/:token/review` | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
| `GET /api/rooms/:roomId/campaign/export`         | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
| `POST /api/rooms/:roomId/campaign/stage`         | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
| `POST /api/rooms/from-campaign`                  | [campaign](../scripts/rust/campaign-contract.mjs) | —      |
