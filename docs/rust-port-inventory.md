# Rust port inventory

Companion to the [migration plan](rust-port-plan.md). This is the starting checklist at `7d3b6d4`. All work is pending. The phase identifies who proves behavioral equivalence. Some modules will be split across several phases.

## How to close an item

1. Capture the current behavior in an isolated fixture, including denial and failure cases. Reference the fixture and the implementing change in the tracker or pull request.
2. Run the same scenario against the Rust implementation. Compare response, stored effects, files, events and who can see them. Resolve or document every difference.
3. For a shared route, run it under **both** server commands. Mark a route complete only after those checks pass. Add new routes here while both implementations exist.

## Modules and data

The lists cover 166 tracked TypeScript modules in `server/src` and `shared/src`, including test helpers and excluding `*.test.ts`. Names omit the `.ts` suffix. P3 owns migration safety for all 51 application tables. The groupings below assign follow-up data checks to a feature phase.

### P0 — Baseline and contracts

**[server/src](../server/src)** · `test-data-guard`, `test-fixture`, `test-setup`

### P1 — Archive I/O and command line

**[server/src](../server/src)** · `system-tar`, `zip-memory`, `zip-safety`

### P2 — Formats, system validation and author tools

**[server/src](../server/src)** · `build-catalogs`, `build-schema`, `builtin-systems`, `bundle-system`, `item-catalog`, `repository-table-import-script`, `roll-tables`, `rules-substitution`, `rules-tables`, `starship-parts`, `system-bundles`, `system-content`, `system-install`, `system-repo`, `system-schema`, `system-schema-json`, `systems`, `table-bundles`, `table-json`, `trait-catalog`, `validate-system`

**[shared/src](../shared/src)** · `item-traits`, `roll-tables`, `system-composition`, `system-creation`, `system-rules`, `system-versions`, `table-csv`, `table-markdown`, `table-tags`, `wiki-markdown`

### P3 — Database, sign-in and The Devil’s Tables

**[server/src](../server/src)** · `accounts-cli`, `auth`, `config`, `db`, `logger`, `migration-lock`, `paths`, `session-routes`, `system-registry`, `table-editor`, `table-permissions`, `table-sets`, `table-tags`, `tables-server`

**SQLite** · `accounts`, `sessions`, `systems`, `table_sets`, `table_tags`

### P4 — Game service, rooms, system management and live events

**[server/src](../server/src)** · `account-permissions`, `account-role-permissions`, `calendar`, `display-name`, `export-system`, `help`, `index`, `invitation-utils`, `invitations`, `management`, `password-resets`, `player-preview`, `preview-context`, `realtime`, `room-admin`, `room-config`, `room-config-permissions`, `room-management-permissions`, `room-slug`, `rooms`, `setup-routes`, `system-breaking`, `system-composition`, `system-configuration-upgrade`, `system-permissions`, `system-routes`, `system-rules`, `system-sources`, `system-updates`, `tables-link`

**[shared/src](../shared/src)** · `calendar`

**SQLite** · `invitations`, `memberships`, `password_resets`, `room_system_configuration`, `room_system_rules`, `rooms`

### P5 — Library, audio, maps, tags and Wiki

**[server/src](../server/src)** · `audio`, `image-cache`, `map-notations`, `media`, `mp3-metadata`, `playlists`, `portrait-files`, `room-tags`, `system-sounds`, `upload-usage`, `wiki`, `wiki-mentions`, `wiki-paths`, `wiki-permissions`

**[shared/src](../shared/src)** · `room-tags`

**SQLite** · `map_notations`, `media`, `revealed_references`, `room_playlist_tracks`, `room_playlists`, `room_state`, `room_tags`, `wiki_folders`, `wiki_mentions`, `wiki_pages`

### P6 — Dice, chat, rolls and physics

**[server/src](../server/src)** · `chat-messages`, `dice`, `dice-3d`, `dice-physics`, `dice-physics-worker`, `easter-eggs`, `tables`

**[shared/src](../shared/src)** · `dice-3d`, `dice-physics`

**SQLite** · `dice_preferences`, `messages`, `private_rolls`, `room_easter_eggs`

### P7 — Characters, group, encounters and Core rules

**[server/src](../server/src)** · `character-context`, `character-creation`, `character-items`, `character-link-routes`, `character-links`, `character-vices`, `characters`, `core-advancement`, `core-chase`, `core-combat`, `core-gear`, `core-heat`, `core-hero-feats`, `core-party`, `core-plan-b`, `core-protection`, `core-roulette`, `core-shooting-gamble`, `core-shopping`, `core-spotlight`, `core-supporting`, `core-time-out`, `encounters`, `group`, `group-rows`, `meter-checks`, `npc-statblocks`, `npcs`, `room-item-routes`, `room-items`, `sheet-choices`

**[shared/src](../shared/src)** · `character-context`, `character-items`, `character-warnings`, `core-advancement`, `core-chase`, `core-combat`, `core-dice-pool`, `core-difficulty`, `core-grit`, `core-heat`, `core-hero-creation`, `core-hero-feats`, `core-plan-b`, `core-spotlight`, `core-supporting`, `core-time-out`, `group-assets`, `group-composition`, `group-privacy`, `sheet-field-values`

**SQLite** · `character_links`, `characters`, `core_accurate_aims`, `core_advancement_grants`, `core_combat_cover`, `core_covering_fire`, `core_encounter_action_commits`, `core_plan_b_heroes`, `core_punch_reloads`, `core_roll_spends`, `core_roulette_outcomes`, `core_spotlight_actions`, `core_time_outs`, `custom_npcs`, `encounter_combatants`, `encounter_sides`, `encounter_zones`, `encounters`, `group_assets`, `group_hirelings`, `group_obligations`, `meter_checks`, `room_items`, `room_retired_items`

### P8 — Campaigns and importer compatibility

**[server/src](../server/src)** · `campaign-apply`, `campaign-bundles`, `campaign-configuration`, `campaign-export`, `campaign-ledger`, `campaign-routes`, `campaign-staging`, `campaign-wiki-mentions`

**SQLite** · `room_import_entries`, `room_imports`

### P9 — Browser integration and shared code

**[shared/src](../shared/src)** · `index`

## Live event checklist

Use [the game client](../client/src/App.tsx#L1232) and [the socket server](../server/src/realtime.ts) as the starting points. Capture what each open tab receives. In each case also assert which tabs receive nothing.

- [ ] P4 connection and membership — `ready`, `presence`, `presence-notice`, `room-updated`, `room-access-removed`. Cover last-tab departure, reconnect within the grace period, revoked sessions and a watcher that never joins.
- [ ] P4 time — `calendar-updated`. Compare a GM, a player and a configuration watcher with hidden events on the calendar.
- [ ] P5 media — `media-updated`, `audio-updated`, `audio-playback`, `scene-ping`, `map-notation-added`, `map-notation-removed`, `map-notations-cleared`. Exercise both hidden and shown maps, optimistic annotation IDs and simultaneous tabs.
- [ ] P5 notebook — `wiki-updated`, `tags-updated`. Verify filtered refetches and a visibility change while another client is editing.
- [ ] P6 communication — `message`, `messages-cleared`, `dice-roll`. Compare the message, notice, private history and replay audiences on each roll path.
- [ ] P7 gameplay — `matching-rolls-changed`, `characters-updated`, `npcs-updated`, `group-updated`, `items-updated`, `encounters-updated`. Include competing continuations and resource spends.
- [ ] P8 campaign apply — compare the set and order of refresh events after commit. A rolled-back apply must leave every tab unchanged.

## Tooling checklist

The command names in the right column are proposed. Keep the old entry points usable while their callers migrate.

| Current command or artifact                                                                | Destination and acceptance check                                                                                                                           |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm start`, `npm run start:tables`                                                        | `devils-toys serve` and `devils-toys tables`. Verify separate startup, ports, data paths, exit codes and graceful shutdown.                                |
| `npm run accounts`                                                                         | `devils-toys accounts list\|reset\|delete`. Match interactive and piped input, confirmation and revocation.                                                |
| `npm run systems:validate`, `systems:bundle`, `systems:export`                             | `devils-toys systems validate\|bundle\|export`. Check repository and archive inputs, stored versions, output paths, read-back and errors.                  |
| `npm run systems:catalog`, `systems:schema`, `fixture:build`                               | `devils-toys systems catalog\|schema` plus fixture build orchestration. Check additive seeding, stable IDs, schema checks and no unrequested file changes. |
| `npm run tables:build`, `tables:check`, `scripts/tables-*.ts`, `scripts/table-json-lib.ts` | `devils-toys tables extract --repo <dir> [--check]`. A check never writes. Player classification survives extraction.                                      |
| Exported `import-tables.mjs`                                                               | Keep the script for existing recipients. Test a native `devils-toys tables import` command with the same diff, confirmation and collision handling.        |
| Sibling `tools/check.mjs`, `tools/build.mjs`                                               | `devils-toys campaign check\|build`. Compare both worked examples, optional system validation, warning versus error behavior and deterministic output.     |
| `utils/dev-local-*`, Compose, Dockerfile, WSLC and Vite                                    | Support both service commands and existing development modes. Check proxy routing, service discovery and shared volumes.                                   |
| Test harnesses, screenshot helpers, dice texture builders and placeholder artwork          | Keep their current authoring environment. Verify clean builds and explicitly exclude these tools from host runtime requirements.                           |

## HTTP checklist

Counted explicit Express HTTP handlers by walking TypeScript call expressions on `app` and mounted routers in the two entry points. Prefixes include `/api`. Parameters use Express spelling. The 231 distinct method/path pairs give 223 game registrations and 23 editor registrations. Fifteen are shared. Line links refer to the starting checkout.

| Phase | Game only | Tables only | Both | Unique |
| ----- | --------: | ----------: | ---: | -----: |
| P3    |         0 |           8 |   15 |     23 |
| P4    |        56 |           0 |    0 |     56 |
| P5    |        42 |           0 |    0 |     42 |
| P6    |        12 |           0 |    0 |     12 |
| P7    |        92 |           0 |    0 |     92 |
| P8    |         6 |           0 |    0 |      6 |

### Additional behavior to exercise

- [ ] Both static asset mounts and both SPA fallbacks, including direct room links, browser refresh, missing assets and deep links through a reverse proxy.
- [ ] Implicit HEAD and OPTIONS handling, methods with no route, trailing slashes, encoded paths, query strings, authentication, JSON and multipart limits, malformed bodies, cache headers, downloads, ranges and errors.
- [ ] The game-only `/api/player-preview/:roomId/:playerOrGeneric/...` middleware, covering each allowed GET or HEAD, denied methods, nested URL rewriting, redirects and private cache policy.
- [ ] The game-only `/ws` upgrade and incoming `join`, `watch` and `scene-ping` messages. Record outgoing payloads and absences for each audience, including after reconnect and access changes.
- [ ] CLI, migrations, stage expiry and cleanup, local files, static content and release behavior as described in the plan. These have no separate HTTP row.

### P3 routes — Database, sign-in and The Devil’s Tables (23)

#### P3 · [session-routes.ts](../server/src/session-routes.ts)

- [ ] `GET /api/status` · Both · [L80](../server/src/session-routes.ts#L80)
- [ ] `POST /api/login` · Both · [L93](../server/src/session-routes.ts#L93)
- [ ] `POST /api/logout` · Both · [L131](../server/src/session-routes.ts#L131)
- [ ] `GET /api/me` · Both · [L136](../server/src/session-routes.ts#L136)

#### P3 · [table-editor.ts](../server/src/table-editor.ts)

- [ ] `GET /api/table-templates/sample.csv` · Tables · [L42](../server/src/table-editor.ts#L42)
- [ ] `GET /api/table-sets/:setId/tables/:tableId/csv` · Tables · [L48](../server/src/table-editor.ts#L48)
- [ ] `POST /api/table-sets/:setId/import-csv` · Tables · [L62](../server/src/table-editor.ts#L62)
- [ ] `GET /api/table-export` · Tables · [L113](../server/src/table-editor.ts#L113)
- [ ] `GET /api/table-repo-export` · Tables · [L140](../server/src/table-editor.ts#L140)
- [ ] `POST /api/table-import` · Tables · [L157](../server/src/table-editor.ts#L157)
- [ ] `GET /api/table-sets/:setId/repo-bundle` · Tables · [L237](../server/src/table-editor.ts#L237)

#### P3 · [table-sets.ts](../server/src/table-sets.ts)

- [ ] `GET /api/table-sets` · Both · [L211](../server/src/table-sets.ts#L211)
- [ ] `GET /api/table-sets/:setId` · Both · [L228](../server/src/table-sets.ts#L228)
- [ ] `POST /api/table-sets` · Both · [L285](../server/src/table-sets.ts#L285)
- [ ] `PATCH /api/table-sets/:setId` · Both · [L303](../server/src/table-sets.ts#L303)
- [ ] `POST /api/table-sets/:setId/duplicate` · Both · [L322](../server/src/table-sets.ts#L322)
- [ ] `DELETE /api/table-sets/:setId` · Both · [L343](../server/src/table-sets.ts#L343)

#### P3 · [table-tags.ts](../server/src/table-tags.ts)

- [ ] `GET /api/table-tags` · Both · [L152](../server/src/table-tags.ts#L152)
- [ ] `POST /api/table-tags` · Both · [L165](../server/src/table-tags.ts#L165)
- [ ] `PATCH /api/table-tags/:slug` · Both · [L187](../server/src/table-tags.ts#L187)
- [ ] `POST /api/table-tags/:slug/merge` · Both · [L221](../server/src/table-tags.ts#L221)
- [ ] `DELETE /api/table-tags/:slug` · Both · [L238](../server/src/table-tags.ts#L238)

#### P3 · [tables-server.ts](../server/src/tables-server.ts)

- [ ] `GET /api/guide` · Tables · [L40](../server/src/tables-server.ts#L40)

### P4 routes — Game service, rooms, system management and live events (56)

#### P4 · [help.ts](../server/src/help.ts)

- [ ] `GET /api/help` · Game · [L156](../server/src/help.ts#L156)
- [ ] `GET /api/help/images/:name` · Game · [L160](../server/src/help.ts#L160)

#### P4 · [index.ts](../server/src/index.ts)

- [ ] `GET /api/project/:document` · Game · [L278](../server/src/index.ts#L278)
- [ ] `GET /api/accounts` · Game · [L300](../server/src/index.ts#L300)
- [ ] `POST /api/accounts` · Game · [L308](../server/src/index.ts#L308)
- [ ] `PATCH /api/accounts/:accountId/password` · Game · [L351](../server/src/index.ts#L351)
- [ ] `GET /api/rooms` · Game · [L394](../server/src/index.ts#L394)
- [ ] `POST /api/rooms` · Game · [L432](../server/src/index.ts#L432)
- [ ] `GET /api/rooms/:roomId` · Game · [L489](../server/src/index.ts#L489)
- [ ] `PATCH /api/rooms/:roomId` · Game · [L564](../server/src/index.ts#L564)
- [ ] `PUT /api/rooms/:roomId/calendar` · Game · [L643](../server/src/index.ts#L643)
- [ ] `POST /api/rooms/:roomId/calendar/events` · Game · [L683](../server/src/index.ts#L683)
- [ ] `POST /api/rooms/:roomId/calendar/advance` · Game · [L735](../server/src/index.ts#L735)
- [ ] `POST /api/rooms/:roomId/calendar/set-time` · Game · [L769](../server/src/index.ts#L769)
- [ ] `GET /api/rooms/:roomId/rules` · Game · [L2851](../server/src/index.ts#L2851)

#### P4 · [invitations.ts](../server/src/invitations.ts)

- [ ] `GET /api/rooms/:roomId/invitations` · Game · [L21](../server/src/invitations.ts#L21)
- [ ] `POST /api/rooms/:roomId/invitations` · Game · [L46](../server/src/invitations.ts#L46)
- [ ] `DELETE /api/rooms/:roomId/invitations/:invitationId` · Game · [L104](../server/src/invitations.ts#L104)
- [ ] `GET /api/invitations/:token` · Game · [L123](../server/src/invitations.ts#L123)
- [ ] `POST /api/invitations/:token/redeem` · Game · [L150](../server/src/invitations.ts#L150)

#### P4 · [management.ts](../server/src/management.ts)

- [ ] `GET /api/management` · Game · [L252](../server/src/management.ts#L252)
- [ ] `POST /api/management/rooms` · Game · [L311](../server/src/management.ts#L311)
- [ ] `PATCH /api/management/rooms/:roomId` · Game · [L339](../server/src/management.ts#L339)
- [ ] `DELETE /api/management/rooms/:roomId` · Game · [L358](../server/src/management.ts#L358)
- [ ] `POST /api/management/players` · Game · [L369](../server/src/management.ts#L369)
- [ ] `POST /api/management/players/:playerId/password-reset` · Game · [L414](../server/src/management.ts#L414)
- [ ] `PATCH /api/management/players/:playerId/password` · Game · [L422](../server/src/management.ts#L422)
- [ ] `PATCH /api/management/players/:playerId/role` · Game · [L449](../server/src/management.ts#L449)
- [ ] `PUT /api/management/players/:playerId/rooms/:roomId` · Game · [L501](../server/src/management.ts#L501)
- [ ] `DELETE /api/management/players/:playerId/rooms/:roomId` · Game · [L519](../server/src/management.ts#L519)
- [ ] `POST /api/management/characters` · Game · [L565](../server/src/management.ts#L565)
- [ ] `PATCH /api/management/characters/:characterId` · Game · [L618](../server/src/management.ts#L618)
- [ ] `DELETE /api/management/characters/:characterId` · Game · [L673](../server/src/management.ts#L673)

#### P4 · [password-resets.ts](../server/src/password-resets.ts)

- [ ] `POST /api/password-reset/open` · Game · [L43](../server/src/password-resets.ts#L43)
- [ ] `POST /api/password-reset` · Game · [L56](../server/src/password-resets.ts#L56)

#### P4 · [room-admin.ts](../server/src/room-admin.ts)

- [ ] `GET /api/rooms/:roomId/member-options` · Game · [L21](../server/src/room-admin.ts#L21)
- [ ] `POST /api/rooms/:roomId/members` · Game · [L41](../server/src/room-admin.ts#L41)
- [ ] `DELETE /api/rooms/:roomId/members/:accountId` · Game · [L63](../server/src/room-admin.ts#L63)
- [ ] `DELETE /api/rooms/:roomId` · Game · [L79](../server/src/room-admin.ts#L79)

#### P4 · [room-config.ts](../server/src/room-config.ts)

- [ ] `GET /api/room-config/rooms` · Game · [L93](../server/src/room-config.ts#L93)
- [ ] `GET /api/room-config/:roomId` · Game · [L99](../server/src/room-config.ts#L99)

#### P4 · [setup-routes.ts](../server/src/setup-routes.ts)

- [ ] `POST /api/setup` · Game · [L10](../server/src/setup-routes.ts#L10)

#### P4 · [system-composition.ts](../server/src/system-composition.ts)

- [ ] `GET /api/rooms/:roomId/system-configuration` · Game · [L85](../server/src/system-composition.ts#L85)
- [ ] `PATCH /api/rooms/:roomId/system-configuration` · Game · [L101](../server/src/system-composition.ts#L101)

#### P4 · [system-routes.ts](../server/src/system-routes.ts)

- [ ] `GET /api/admin/systems` · Game · [L209](../server/src/system-routes.ts#L209)
- [ ] `POST /api/admin/systems` · Game · [L214](../server/src/system-routes.ts#L214)
- [ ] `GET /api/systems/schema` · Game · [L258](../server/src/system-routes.ts#L258)
- [ ] `GET /api/admin/systems/catalog` · Game · [L271](../server/src/system-routes.ts#L271)
- [ ] `GET /api/admin/systems/updates` · Game · [L302](../server/src/system-routes.ts#L302)
- [ ] `POST /api/admin/systems/import` · Game · [L354](../server/src/system-routes.ts#L354)
- [ ] `POST /api/admin/systems/:systemId/update` · Game · [L437](../server/src/system-routes.ts#L437)
- [ ] `GET /api/admin/systems/:systemId/export` · Game · [L501](../server/src/system-routes.ts#L501)
- [ ] `POST /api/admin/systems/:systemId/retire` · Game · [L520](../server/src/system-routes.ts#L520)
- [ ] `POST /api/admin/systems/:systemId/restore` · Game · [L529](../server/src/system-routes.ts#L529)
- [ ] `DELETE /api/admin/systems/:systemId` · Game · [L537](../server/src/system-routes.ts#L537)

#### P4 · [tables-link.ts](../server/src/tables-link.ts)

- [ ] `GET /api/tables-app` · Game · [L41](../server/src/tables-link.ts#L41)

### P5 routes — Library, audio, maps, tags and Wiki (42)

#### P5 · [audio.ts](../server/src/audio.ts)

- [ ] `GET /api/rooms/:roomId/audio` · Game · [L189](../server/src/audio.ts#L189)
- [ ] `POST /api/rooms/:roomId/audio` · Game · [L209](../server/src/audio.ts#L209)
- [ ] `PATCH /api/rooms/:roomId/audio/playback` · Game · [L254](../server/src/audio.ts#L254)
- [ ] `DELETE /api/rooms/:roomId/audio/:mediaId` · Game · [L286](../server/src/audio.ts#L286)

#### P5 · [map-notations.ts](../server/src/map-notations.ts)

- [ ] `GET /api/rooms/:roomId/maps/:mediaId/notations` · Game · [L90](../server/src/map-notations.ts#L90)
- [ ] `POST /api/rooms/:roomId/maps/:mediaId/notations` · Game · [L96](../server/src/map-notations.ts#L96)
- [ ] `DELETE /api/rooms/:roomId/maps/:mediaId/notations/:notationId` · Game · [L117](../server/src/map-notations.ts#L117)
- [ ] `POST /api/rooms/:roomId/maps/:mediaId/notations/undo` · Game · [L136](../server/src/map-notations.ts#L136)
- [ ] `DELETE /api/rooms/:roomId/maps/:mediaId/notations` · Game · [L155](../server/src/map-notations.ts#L155)

#### P5 · [media.ts](../server/src/media.ts)

- [ ] `GET /api/rooms/:roomId/media` · Game · [L216](../server/src/media.ts#L216)
- [ ] `POST /api/rooms/:roomId/media` · Game · [L280](../server/src/media.ts#L280)
- [ ] `PATCH /api/rooms/:roomId/map` · Game · [L346](../server/src/media.ts#L346)
- [ ] `PATCH /api/rooms/:roomId/scene` · Game · [L365](../server/src/media.ts#L365)
- [ ] `PATCH /api/rooms/:roomId/media/bulk` · Game · [L414](../server/src/media.ts#L414)
- [ ] `POST /api/rooms/:roomId/media/bulk-delete` · Game · [L496](../server/src/media.ts#L496)
- [ ] `PATCH /api/rooms/:roomId/media/:mediaId/visibility` · Game · [L514](../server/src/media.ts#L514)
- [ ] `PATCH /api/rooms/:roomId/media/:mediaId` · Game · [L530](../server/src/media.ts#L530)
- [ ] `POST /api/rooms/:roomId/references/:mediaId/reveal` · Game · [L554](../server/src/media.ts#L554)
- [ ] `DELETE /api/rooms/:roomId/media/:mediaId` · Game · [L567](../server/src/media.ts#L567)
- [ ] `GET /api/media/:mediaId/thumbnail` · Game · [L586](../server/src/media.ts#L586)
- [ ] `GET /api/media/:mediaId/file` · Game · [L612](../server/src/media.ts#L612)

#### P5 · [playlists.ts](../server/src/playlists.ts)

- [ ] `GET /api/rooms/:roomId/playlists` · Game · [L63](../server/src/playlists.ts#L63)
- [ ] `POST /api/rooms/:roomId/playlists` · Game · [L69](../server/src/playlists.ts#L69)
- [ ] `PATCH /api/rooms/:roomId/playlists/:playlistId` · Game · [L90](../server/src/playlists.ts#L90)
- [ ] `DELETE /api/rooms/:roomId/playlists/:playlistId` · Game · [L134](../server/src/playlists.ts#L134)
- [ ] `PATCH /api/rooms/:roomId/audio/:mediaId/tags` · Game · [L154](../server/src/playlists.ts#L154)

#### P5 · [room-tags.ts](../server/src/room-tags.ts)

- [ ] `GET /api/rooms/:roomId/tags` · Game · [L179](../server/src/room-tags.ts#L179)
- [ ] `PUT /api/rooms/:roomId/tags/:subject/:subjectId` · Game · [L189](../server/src/room-tags.ts#L189)

#### P5 · [system-sounds.ts](../server/src/system-sounds.ts)

- [ ] `GET /api/rooms/:roomId/system-sounds/:soundId` · Game · [L14](../server/src/system-sounds.ts#L14)

#### P5 · [wiki.ts](../server/src/wiki.ts)

- [ ] `GET /api/rooms/:roomId/wiki` · Game · [L212](../server/src/wiki.ts#L212)
- [ ] `GET /api/rooms/:roomId/wiki/pages/:slug` · Game · [L251](../server/src/wiki.ts#L251)
- [ ] `POST /api/rooms/:roomId/wiki/pages` · Game · [L259](../server/src/wiki.ts#L259)
- [ ] `PUT /api/rooms/:roomId/wiki/pages/:slug` · Game · [L317](../server/src/wiki.ts#L317)
- [ ] `POST /api/rooms/:roomId/wiki/pages/:slug/reveal` · Game · [L392](../server/src/wiki.ts#L392)
- [ ] `POST /api/rooms/:roomId/maps/:mediaId/legend` · Game · [L410](../server/src/wiki.ts#L410)
- [ ] `DELETE /api/rooms/:roomId/wiki/pages/:slug` · Game · [L456](../server/src/wiki.ts#L456)
- [ ] `POST /api/rooms/:roomId/wiki/folders` · Game · [L466](../server/src/wiki.ts#L466)
- [ ] `PATCH /api/rooms/:roomId/wiki/folders/:folderId` · Game · [L490](../server/src/wiki.ts#L490)
- [ ] `DELETE /api/rooms/:roomId/wiki/folders/:folderId` · Game · [L524](../server/src/wiki.ts#L524)
- [ ] `GET /api/rooms/:roomId/wiki/search` · Game · [L538](../server/src/wiki.ts#L538)
- [ ] `GET /api/rooms/:roomId/wiki/mentionables` · Game · [L559](../server/src/wiki.ts#L559)
- [ ] `POST /api/rooms/:roomId/wiki/pages/from-reference/:mediaId` · Game · [L567](../server/src/wiki.ts#L567)

### P6 routes — Dice, chat, rolls and physics (12)

#### P6 · [dice-3d.ts](../server/src/dice-3d.ts)

- [ ] `GET /api/me/dice` · Game · [L75](../server/src/dice-3d.ts#L75)
- [ ] `PUT /api/me/dice` · Game · [L78](../server/src/dice-3d.ts#L78)
- [ ] `PATCH /api/me/dice` · Game · [L84](../server/src/dice-3d.ts#L84)
- [ ] `GET /api/rooms/:roomId/dice` · Game · [L100](../server/src/dice-3d.ts#L100)

#### P6 · [index.ts](../server/src/index.ts)

- [ ] `GET /api/rooms/:roomId/messages` · Game · [L807](../server/src/index.ts#L807)
- [ ] `DELETE /api/rooms/:roomId/messages` · Game · [L852](../server/src/index.ts#L852)
- [ ] `POST /api/rooms/:roomId/messages` · Game · [L861](../server/src/index.ts#L861)
- [ ] `GET /api/rooms/:roomId/private-rolls` · Game · [L2833](../server/src/index.ts#L2833)

#### P6 · [tables.ts](../server/src/tables.ts)

- [ ] `GET /api/rooms/:roomId/tables` · Game · [L177](../server/src/tables.ts#L177)
- [ ] `GET /api/rooms/:roomId/tables/:setId/:tableId` · Game · [L184](../server/src/tables.ts#L184)
- [ ] `GET /api/rooms/:roomId/rules-tables/:setId/:tableId` · Game · [L195](../server/src/tables.ts#L195)
- [ ] `POST /api/rooms/:roomId/tables/roll` · Game · [L218](../server/src/tables.ts#L218)

### P7 routes — Characters, group, encounters and Core rules (92)

#### P7 · [character-link-routes.ts](../server/src/character-link-routes.ts)

- [ ] `POST /api/rooms/:roomId/characters/:characterId/linked-character` · Game · [L14](../server/src/character-link-routes.ts#L14)

#### P7 · [characters.ts](../server/src/characters.ts)

- [ ] `GET /api/rooms/:roomId/characters` · Game · [L260](../server/src/characters.ts#L260)
- [ ] `POST /api/rooms/:roomId/characters` · Game · [L332](../server/src/characters.ts#L332)
- [ ] `PATCH /api/rooms/:roomId/characters/:characterId` · Game · [L433](../server/src/characters.ts#L433)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/creation/roll` · Game · [L1036](../server/src/characters.ts#L1036)
- [ ] `PATCH /api/rooms/:roomId/characters/:characterId/creation` · Game · [L1065](../server/src/characters.ts#L1065)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/creation/finish` · Game · [L1078](../server/src/characters.ts#L1078)
- [ ] `GET /api/rooms/:roomId/characters/:characterId/portrait` · Game · [L1088](../server/src/characters.ts#L1088)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/portrait` · Game · [L1106](../server/src/characters.ts#L1106)
- [ ] `DELETE /api/rooms/:roomId/characters/:characterId/portrait` · Game · [L1160](../server/src/characters.ts#L1160)
- [ ] `DELETE /api/rooms/:roomId/characters/:characterId` · Game · [L1182](../server/src/characters.ts#L1182)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/claim` · Game · [L1202](../server/src/characters.ts#L1202)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/unassign` · Game · [L1264](../server/src/characters.ts#L1264)
- [ ] `PATCH /api/rooms/:roomId/active-character` · Game · [L1292](../server/src/characters.ts#L1292)

#### P7 · [core-advancement.ts](../server/src/core-advancement.ts)

- [ ] `POST /api/rooms/:roomId/characters/:characterId/advancement/grant` · Game · [L66](../server/src/core-advancement.ts#L66)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/advancement` · Game · [L104](../server/src/core-advancement.ts#L104)

#### P7 · [core-roulette.ts](../server/src/core-roulette.ts)

- [ ] `GET /api/rooms/:roomId/roulette` · Game · [L56](../server/src/core-roulette.ts#L56)
- [ ] `POST /api/rooms/:roomId/roulette/:checkId` · Game · [L94](../server/src/core-roulette.ts#L94)
- [ ] `POST /api/rooms/:roomId/characters/:characterId/back-from-the-dead` · Game · [L224](../server/src/core-roulette.ts#L224)

#### P7 · [core-spotlight.ts](../server/src/core-spotlight.ts)

- [ ] `POST /api/rooms/:roomId/characters/:characterId/spotlight` · Game · [L26](../server/src/core-spotlight.ts#L26)

#### P7 · [encounters.ts](../server/src/encounters.ts)

- [ ] `GET /api/rooms/:roomId/encounters` · Game · [L503](../server/src/encounters.ts#L503)
- [ ] `GET /api/rooms/:roomId/encounters/:encounterId` · Game · [L514](../server/src/encounters.ts#L514)
- [ ] `POST /api/rooms/:roomId/encounters` · Game · [L520](../server/src/encounters.ts#L520)
- [ ] `PATCH /api/rooms/:roomId/encounters/:encounterId` · Game · [L564](../server/src/encounters.ts#L564)
- [ ] `DELETE /api/rooms/:roomId/encounters/:encounterId` · Game · [L607](../server/src/encounters.ts#L607)
- [ ] `POST /api/rooms/:roomId/encounters/:encounterId/activate` · Game · [L618](../server/src/encounters.ts#L618)
- [ ] `DELETE /api/rooms/:roomId/encounters/:encounterId/activate` · Game · [L650](../server/src/encounters.ts#L650)
- [ ] `POST /api/rooms/:roomId/encounters/:encounterId/core-reaction-turn` · Game · [L664](../server/src/encounters.ts#L664)
- [ ] `PATCH /api/rooms/:roomId/encounters/:encounterId/sides/:side` · Game · [L691](../server/src/encounters.ts#L691)
- [ ] `POST /api/rooms/:roomId/encounters/:encounterId/zones` · Game · [L711](../server/src/encounters.ts#L711)
- [ ] `PATCH /api/rooms/:roomId/encounters/:encounterId/zones` · Game · [L738](../server/src/encounters.ts#L738)
- [ ] `PATCH /api/rooms/:roomId/encounters/:encounterId/zones/:zoneId` · Game · [L766](../server/src/encounters.ts#L766)
- [ ] `DELETE /api/rooms/:roomId/encounters/:encounterId/zones/:zoneId` · Game · [L790](../server/src/encounters.ts#L790)
- [ ] `POST /api/rooms/:roomId/encounters/:encounterId/combatants` · Game · [L808](../server/src/encounters.ts#L808)
- [ ] `PATCH /api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId` · Game · [L954](../server/src/encounters.ts#L954)
- [ ] `DELETE /api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId` · Game · [L1220](../server/src/encounters.ts#L1220)
- [ ] `POST /api/rooms/:roomId/encounters/:encounterId/roll-initiative` · Game · [L1241](../server/src/encounters.ts#L1241)
- [ ] `POST /api/rooms/:roomId/encounters/:encounterId/opening-saves` · Game · [L1291](../server/src/encounters.ts#L1291)
- [ ] `DELETE /api/rooms/:roomId/encounters/:encounterId/opening-saves` · Game · [L1316](../server/src/encounters.ts#L1316)

#### P7 · [group.ts](../server/src/group.ts)

- [ ] `GET /api/rooms/:roomId/group` · Game · [L220](../server/src/group.ts#L220)
- [ ] `GET /api/rooms/:roomId/group/core-chase` · Game · [L250](../server/src/group.ts#L250)
- [ ] `POST /api/rooms/:roomId/group/core-chase` · Game · [L264](../server/src/group.ts#L264)
- [ ] `GET /api/rooms/:roomId/group/core-plan-b` · Game · [L291](../server/src/group.ts#L291)
- [ ] `POST /api/rooms/:roomId/group/core-plan-b` · Game · [L306](../server/src/group.ts#L306)
- [ ] `POST /api/rooms/:roomId/group/core-heat` · Game · [L346](../server/src/group.ts#L346)
- [ ] `POST /api/rooms/:roomId/group/core-recovery` · Game · [L371](../server/src/group.ts#L371)
- [ ] `GET /api/rooms/:roomId/group/core-supporting` · Game · [L404](../server/src/group.ts#L404)
- [ ] `POST /api/rooms/:roomId/group/core-supporting` · Game · [L412](../server/src/group.ts#L412)
- [ ] `GET /api/rooms/:roomId/group/core-feats` · Game · [L454](../server/src/group.ts#L454)
- [ ] `POST /api/rooms/:roomId/group/core-feats` · Game · [L462](../server/src/group.ts#L462)
- [ ] `GET /api/rooms/:roomId/group/core-time-out` · Game · [L497](../server/src/group.ts#L497)
- [ ] `POST /api/rooms/:roomId/group/core-time-out` · Game · [L505](../server/src/group.ts#L505)
- [ ] `PATCH /api/rooms/:roomId/group` · Game · [L542](../server/src/group.ts#L542)
- [ ] `POST /api/rooms/:roomId/group/hirelings` · Game · [L621](../server/src/group.ts#L621)
- [ ] `PATCH /api/rooms/:roomId/group/hirelings/:hirelingId` · Game · [L640](../server/src/group.ts#L640)
- [ ] `DELETE /api/rooms/:roomId/group/hirelings/:hirelingId` · Game · [L663](../server/src/group.ts#L663)
- [ ] `POST /api/rooms/:roomId/group/hirelings/roll` · Game · [L676](../server/src/group.ts#L676)
- [ ] `POST /api/rooms/:roomId/group/assets` · Game · [L700](../server/src/group.ts#L700)
- [ ] `PATCH /api/rooms/:roomId/group/assets/:assetId` · Game · [L729](../server/src/group.ts#L729)
- [ ] `DELETE /api/rooms/:roomId/group/assets/:assetId` · Game · [L754](../server/src/group.ts#L754)
- [ ] `POST /api/rooms/:roomId/group/obligations` · Game · [L777](../server/src/group.ts#L777)
- [ ] `PATCH /api/rooms/:roomId/group/obligations/:obligationId` · Game · [L800](../server/src/group.ts#L800)
- [ ] `DELETE /api/rooms/:roomId/group/obligations/:obligationId` · Game · [L825](../server/src/group.ts#L825)
- [ ] `PATCH /api/rooms/:roomId/group/order` · Game · [L846](../server/src/group.ts#L846)
- [ ] `GET /api/rooms/:roomId/group/:kind/:rowId/image` · Game · [L889](../server/src/group.ts#L889)
- [ ] `POST /api/rooms/:roomId/group/:kind/:rowId/image` · Game · [L911](../server/src/group.ts#L911)
- [ ] `DELETE /api/rooms/:roomId/group/:kind/:rowId/image` · Game · [L969](../server/src/group.ts#L969)

#### P7 · [index.ts](../server/src/index.ts)

- [ ] `GET /api/rooms/:roomId/rolls/core-hero` · Game · [L991](../server/src/index.ts#L991)
- [ ] `POST /api/rooms/:roomId/rolls/core-cover` · Game · [L1051](../server/src/index.ts#L1051)
- [ ] `GET /api/rooms/:roomId/rolls/pending` · Game · [L1152](../server/src/index.ts#L1152)
- [ ] `POST /api/rooms/:roomId/rolls/protection` · Game · [L1183](../server/src/index.ts#L1183)
- [ ] `POST /api/rooms/:roomId/rolls/keep` · Game · [L1288](../server/src/index.ts#L1288)
- [ ] `POST /api/rooms/:roomId/rolls` · Game · [L1812](../server/src/index.ts#L1812)

#### P7 · [meter-checks.ts](../server/src/meter-checks.ts)

- [ ] `POST /api/rooms/:roomId/characters/:characterId/meter-check` · Game · [L141](../server/src/meter-checks.ts#L141)

#### P7 · [npcs.ts](../server/src/npcs.ts)

- [ ] `GET /api/rooms/:roomId/npcs/revealed` · Game · [L123](../server/src/npcs.ts#L123)
- [ ] `GET /api/rooms/:roomId/npcs` · Game · [L133](../server/src/npcs.ts#L133)
- [ ] `GET /api/rooms/:roomId/npcs/spawned` · Game · [L169](../server/src/npcs.ts#L169)
- [ ] `POST /api/rooms/:roomId/npcs` · Game · [L204](../server/src/npcs.ts#L204)
- [ ] `PATCH /api/rooms/:roomId/npcs/:npcId` · Game · [L225](../server/src/npcs.ts#L225)
- [ ] `POST /api/rooms/:roomId/npcs/:npcId/reveal` · Game · [L272](../server/src/npcs.ts#L272)
- [ ] `POST /api/rooms/:roomId/npcs/:npcId/clone` · Game · [L287](../server/src/npcs.ts#L287)
- [ ] `POST /api/rooms/:roomId/npcs/:npcId/copy-to` · Game · [L320](../server/src/npcs.ts#L320)
- [ ] `POST /api/rooms/:roomId/npcs/from-catalog` · Game · [L353](../server/src/npcs.ts#L353)
- [ ] `DELETE /api/rooms/:roomId/npcs/:npcId` · Game · [L384](../server/src/npcs.ts#L384)

#### P7 · [room-item-routes.ts](../server/src/room-item-routes.ts)

- [ ] `GET /api/rooms/:roomId/items` · Game · [L37](../server/src/room-item-routes.ts#L37)
- [ ] `POST /api/rooms/:roomId/items` · Game · [L64](../server/src/room-item-routes.ts#L64)
- [ ] `PATCH /api/rooms/:roomId/items/:itemId` · Game · [L80](../server/src/room-item-routes.ts#L80)
- [ ] `DELETE /api/rooms/:roomId/items/:itemId` · Game · [L115](../server/src/room-item-routes.ts#L115)
- [ ] `POST /api/rooms/:roomId/items/:itemId/retire` · Game · [L130](../server/src/room-item-routes.ts#L130)
- [ ] `POST /api/rooms/:roomId/items/:itemId/restore` · Game · [L144](../server/src/room-item-routes.ts#L144)
- [ ] `POST /api/rooms/:roomId/items/:itemId/customise` · Game · [L157](../server/src/room-item-routes.ts#L157)
- [ ] `POST /api/rooms/:roomId/items/copy-to` · Game · [L194](../server/src/room-item-routes.ts#L194)

### P8 routes — Campaigns and importer compatibility (6)

#### P8 · [campaign-routes.ts](../server/src/campaign-routes.ts)

- [ ] `POST /api/rooms/from-campaign` · Game · [L234](../server/src/campaign-routes.ts#L234)
- [ ] `POST /api/rooms/:roomId/campaign/stage` · Game · [L341](../server/src/campaign-routes.ts#L341)
- [ ] `GET /api/rooms/:roomId/campaign/export` · Game · [L401](../server/src/campaign-routes.ts#L401)
- [ ] `GET /api/rooms/:roomId/campaign/:token` · Game · [L411](../server/src/campaign-routes.ts#L411)
- [ ] `POST /api/rooms/:roomId/campaign/:token/apply` · Game · [L425](../server/src/campaign-routes.ts#L425)
- [ ] `DELETE /api/rooms/:roomId/campaign/:token` · Game · [L489](../server/src/campaign-routes.ts#L489)
