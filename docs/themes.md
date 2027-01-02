# Visual themes · format 1, theme API 1

Toys owns the UI tree, layout, labels, interactions, permissions, game rules and roll outcomes. A package paints existing surfaces. The author contract consists of the [manifest schema](../schema/theme.schema.json), [download listing schema](../schema/theme-listing.schema.json) and semantic names below. The [Instrument test fixture](../fixtures/visual-theme) is a complete small package. Its source folder is also the root of the ZIP.

## Develop locally

From a checkout of The Devil's Toys with the normal project dependencies installed, run

```sh
npm run themes:validate -- fixtures/visual-theme
npm run themes:preview -- fixtures/visual-theme orchid
npm run themes:bundle -- fixtures/visual-theme
npm run themes:schema
```

Replace the fixture path with a package directory such as `../the-devils-themes/themes/midgar`. Paths are relative to the Toys checkout. External repositories can invoke the same scripts with `npm --prefix ../the-devils-toys run themes:validate -- <absolute-directory>`. Validation and preview also accept a ZIP. The validator runs the installer's file, asset, compatibility and CSS checks. Schema validation alone cannot check those. The schema command regenerates the two schemas in Toys and prints the public hook names.

Preview writes `<input>.preview.html` with inline assets and sample data. Open this file locally, edit your sources, rerun the command and refresh. Omit the second argument for the base design. This is an explicit offline tool with a 40 MiB output bound. It opens no development endpoint and never installs anything. The sample illustrates common components, not every game system or browser font metric. Check real rooms and the Tables editor before release.

Bundle writes `<input>.devilstheme.zip` and prints its SHA-256. Supply a second argument ending in `.devilstheme.zip` to choose an output path. Keep output, notes and other build files outside the source directory. Publish exactly the validated bytes. Changing line endings or repacking changes the checksum.

## Manifest and files

One ZIP contains one UTF-8 `theme.json` at its root, with no enclosing directory. A minimal packaged dice theme looks like this.

```json
{
  "format": 1,
  "id": "installed-copper",
  "name": "Copper",
  "version": "1.0",
  "dice": { "body": "#743820", "ink": "#fff5da", "accent": "#e7ab73", "finish": "satin" }
}
```

A larger package might contain

```text
theme.json
theme.css
variants/night.css
images/edge.png
images/pointer.png
fonts/readout.woff2
textures/marble.webp
preview.jpg
LICENSE
THIRD-PARTY-NOTICES.md
```

All file references, including CSS URLs in nested stylesheets, are **case-sensitive paths from the bundle root**. Use forward slashes, ASCII letters, digits, hyphens and underscores. Dots separate filename extensions. Maximum path length is 150 characters. No absolute paths, dot segments, query strings, fragments, backslashes, symlinks, devices, encryption or ZIP64. Only declared assets, referenced stylesheets and notices, and the manifest are accepted. Ordinary empty directory entries are fine.

| Field                                           | Type and meaning                                                                                                                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`                                        | Required number `1` for this archive structure.                                                                                                                                                      |
| `id`                                            | Required permanent id matching `^installed-[a-z][a-z0-9-]{0,47}$`. Keep it stable across releases.                                                                                                   |
| `name`, `version`                               | Required display name of 1–64 characters and release string of one to four dotted numeric parts, each 1–6 digits. Bump the release for changes.                                                      |
| `minApi`                                        | Minimum theme API integer, defaults to 1. A higher requirement or unknown format is refused before install. API versions track public styling compatibility independently of app and theme releases. |
| `description`, `author`, `copyright`, `license` | Plain text up to 1024, 200, 512 and 200 characters respectively. Use an SPDX identifier where available.                                                                                             |
| `homepage`, `source`                            | Optional HTTPS links, up to 2048 characters, for human readers.                                                                                                                                      |
| `notices`                                       | Up to 16 text paths. Root LICENSE and THIRD-PARTY-NOTICES files with optional .md or .txt extension are included automatically.                                                                      |
| `room`                                          | Object with `scheme` (light or dark) and `colors` as below. Required for a selectable room look.                                                                                                     |
| `dice`                                          | Object with six-digit hex `body`, `ink`, `accent`, `finish` (matte, satin, gloss) and optional `texture` image path. Include room, dice or both.                                                     |
| `assets`                                        | Up to 96 objects with required `path` and optional `credit` and `license` strings up to 512 characters each. Declare each binary once, including fonts, icons and the preview.                       |
| `preview`                                       | Optional local image path. The admin can also inspect a live sample without this file.                                                                                                               |
| `fonts`                                         | Up to 24 face declarations, described below.                                                                                                                                                         |
| `stylesheets`                                   | Ordered array of up to eight .css paths. No imports.                                                                                                                                                 |
| `typography`, `icons`, `effects`                | Optional role mappings and effect settings below.                                                                                                                                                    |
| `variants`                                      | Up to eight named overrides in addition to the automatic default.                                                                                                                                    |

Unknown fields are errors. Use only what you need. Existing [palette JSON](../fixtures/harbor.theme.json) remains valid directly as a single object or an array of unique themes with only `id`, `name`, `room` and/or `dice`. To upgrade a single palette, save it as theme.json, add format and version and package it under the same id. No database conversion, CSS, assets or dice are required for a room palette.

### Palette and variants

Each room supplies all 15 colors as `#RRGGBB`. Their names also work as CSS custom properties by prefixing two hyphens.

- `bg`, `surface`, `rail` paint the workspace, panels and navigation.
- `text`, `muted`, `line`, `accent`, `accent-soft`, `button-text` paint text, separators and controls.
- `friendly`, `hostile` distinguish sides.
- `dice-match-1`, `dice-match-2`, `dice-match-3`, `dice-match-4` distinguish matching rolls.

A variant requires `id` (lowercase letter, then up to 31 lowercase letters, digits or hyphens, unique, excluding `default`) and `name`. It can supply `scheme`, partial `colors`, `typography`, `icons`, `effects` and additional `stylesheets`. Mappings override individual keys. Variant styles follow the base sheets and may use their color constants. Declare alternate assets and fonts once in the base package. Dice are independent.

```json
{
  "variants": [
    {
      "id": "night",
      "name": "Night",
      "colors": { "accent": "#d9a8f8" },
      "stylesheets": ["variants/night.css"],
      "effects": { "scanlines": 0, "corners": "round" }
    }
  ]
}
```

### Images, fonts and credits

Use static PNG, JPEG (.jpg or .jpeg) or WebP, up to 4096 × 4096 with a combined limit of 32 × 1024 × 1024 pixels per bundle. Use lowercase extensions. Toys checks signatures, decodes and re-encodes raster images, stripping metadata. Dice accept a square texture up to 1024 × 1024. Use a subtle surface without numerals. The built-in 3D renderer projects it onto the body and still draws the result labels. This is not a face atlas. Keep ink legible across the whole texture. Custom die geometry and outcomes stay with Toys.

Use WOFF or WOFF2. Toys checks container structure and sizes. The browser still validates actual font data and uses the fallback when it cannot load a face. Each declared family is a letter followed by up to 31 letters, digits or hyphens. Declare weights from 100 to 900 (default 400) and style normal or italic (default normal). Fallback may be system-ui (default), serif, sans-serif or monospace. Toys emits locally scoped family names and swap loading. Include complete language coverage or allow fallback.

```json
{
  "assets": [
    { "path": "fonts/readout.woff2", "credit": "Example author", "license": "OFL-1.1" },
    { "path": "images/book.png" }
  ],
  "fonts": [{ "family": "Readout", "path": "fonts/readout.woff2", "weight": 400, "fallback": "monospace" }],
  "typography": { "numeric": "Readout", "dice-result": "Readout" },
  "icons": { "book": "images/book.png" }
}
```

Typography roles are application, heading, body, button, menu-item, display, condensed, numeric, mono, dice-result, label and multilingual. The last targets elements marked with Japanese, Chinese or Korean language. Icon slots are dice, menu, book, add, save and search on corresponding application icons. Artwork fits the existing icon box and preserves the button, label and action. Use transparent art with adequate contrast.

Verify redistribution permission for every font, texture, sprite and image separately. A library's code license may not cover artwork. Supply the license, copyright and source details, and include required license texts in UTF-8. Toys stores their text with the installed release, shows it in details and Credits and replaces it on update. Markdown is displayed as plain text. This is not an archive backup.

## Styling API

Write one selector per rule. Use exactly `[data-ui="name"]` with optional single state then optional pseudo-class. The double quotes matter. No selector lists, nesting, descendants, attributes of your own, arbitrary classes or IDs. An adapter maps these public names to existing markup, so a browser inspector may show a class instead of a literal data attribute. Use the names below when authoring. The [adapter](../scripts/rust/theme-hooks.ts) and [compiler](../crates/devils-toys/src/theme/compiler.rs) define the runtime contract. New hooks are additive within API 1.

```css
[data-ui="application"] {
  --theme-edge: #b2d8ee;
}
[data-ui="window"] {
  border: 2px solid var(--theme-edge);
  background: radial-gradient(ellipse at 0% 0%, #356467, transparent 70%), var(--surface);
  box-shadow:
    inset 2px 2px 0 #ddffee,
    inset -2px -2px 0 #091722;
}
[data-ui="button"]:hover {
  cursor:
    url("images/pointer.png") 2 3,
    pointer;
  color: var(--accent);
}
[data-ui="health-bar"][data-health="critical"] {
  background-image: linear-gradient(90deg, var(--hostile) var(--health-percent), var(--rail) 0);
}
@media (max-width: 600px) {
  [data-ui="window-title"] {
    font-size: 18px;
  }
}
```

### Component names

| Area        | Public data-ui values                                                               |
| ----------- | ----------------------------------------------------------------------------------- |
| Surfaces    | application, window, window-title, window-content, dialog, panel, home, room-config |
| Text        | heading, body, label, display, condensed, numeric, mono, multilingual               |
| Navigation  | navigation, sidebar, menu-item, tab, dropdown                                       |
| Controls    | button, button-primary, input, checkbox, radio, slider                              |
| Art         | icon, icon-dice, icon-menu, icon-book, icon-add, icon-save, icon-search             |
| Characters  | character-sheet, sheet-field, builder, inventory, group, hireling, npc              |
| Chat        | chat, chat-message, chat-meta, dice-result                                          |
| Encounters  | combat, combatant, initiative, map-marker, scene-controls                           |
| Resources   | health-bar, resource-meter, meter-segment, meter-art, progress                      |
| Information | status, notification, tooltip, connection, loading, empty, countdown                |
| Reference   | library, book, wiki, table, table-cell, table-editor                                |
| Other       | calendar, audio                                                                     |

These are shared roles and may overlap. A button can also be a tab. A window includes the room header and major panels. Typography can apply across many game systems. Controls and content in portals hosted inside a themed root participate. Outside that root, including independent login, setup, management and system pages, these rules have no effect. Home uses the active theme only when one is selected. Standalone Rules, Room Config and The Devil's Tables use their own active roots. The Tables picker and account controls remain application-owned.

### State and numbers

| Qualifier                                                             | Availability                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[data-state="active"]`, `selected`, `disabled`                       | Active and pressed controls, current tabs, selected choices, filled meter marks, disabled inputs and buttons.                                                                                                                                      |
| `[data-state="warning"]`, `critical`, `success`, `failure`, `loading` | Alerts and explicit state markers. Revealed meter checks provide success/failure, unresolved checks loading. Connection uses loading, success or warning for connecting, open and retrying. A countdown of one or less in a chase signals warning. |
| `[data-combat="active"]` or `inactive`                                | Combat tracker.                                                                                                                                                                                                                                    |
| `[data-relation="friendly"]` or `hostile`                             | Combatant rows and map/zone markers follow the existing side display. A held marker is selected.                                                                                                                                                   |
| `[data-turn="current"]`                                               | Ongoing chase status only. Initiative order alone does not establish whose turn it is.                                                                                                                                                             |
| `[data-level="empty"]`, `low`, `normal`, `full`                       | Meters with a numeric value and positive maximum. Low is greater than zero through 25%.                                                                                                                                                            |
| `[data-health="critical"]`, `low`, `normal`                           | Displayed HP or grit. At most 25%, through 50%, above 50% respectively. Visual thresholds have no rules effect.                                                                                                                                    |

Normalized `--progress` (0–1), `--resource-percent` and for health `--health-percent` (0%–100%) are clamped. Unavailable or non-finite readings have no level or numeric style. Only values already available to the viewer are used. No inferred turn, neutral alignment, damage, healing, critical roll, hidden condition or timer percentage is synthesized. Existing system or message strings are not parsed for mechanics. Only explicit states above are guaranteed. An unused qualifier may match nothing.

### Supported CSS subset

- Pseudo-classes are `:hover`, `:active`, `:focus-visible`, `:focus-within`, `:disabled`, `:checked`. One level of `@media (min-width: 640px)` or max-width with 2–4 digits is allowed.
- Paint with color, accent-color, caret-color, scrollbar-color, text-decoration-color/style, background, background-color/image/size/position/repeat/blend-mode and image-rendering. Use hex, named colors, rgb(a), hsl(a), linear/radial/conic gradients and their repeating forms. Use alpha colors for translucency. Layer four radial gradients at the corners for a four-corner fill as in the fixture. Background layers, sizing and position can show a sprite cell. Use image-rendering pixelated on decorative surfaces.
- Border, border-color/style/width, border-top/right/bottom/left accept simple solid, dotted, dashed, double or none with 0–6px widths, hex, transparent, currentColor or an approved variable. Border-radius is supported. For nine-slice frames set border-image-source, border-image-slice, border-image-width (one value 1–16px) and border-image-repeat separately. The border-image shorthand does not accept slash syntax.
- Text-shadow and box-shadow support up to 12 layers with offsets, blur and spread up to 16px in magnitude. Use zero, px, hex, currentColor, transparent and approved variables. Use inset on box shadows for bevels.
- On icon and meter-art only, fill and stroke accept six-digit hex, currentColor or palette variables. Stroke-width is 1–3px. These target UI artwork only. User maps and portraits are not filter targets.
- Define `--theme-*` hex constants on application before use. Use `var(--theme-edge)` or the palette and live meter properties. No arbitrary variable reads. Use an unquoted declared family alias for font-family. Font-size accepts 12–20px integers, up to 40px on heading, display, window-title, countdown and dice-result. Letter-spacing accepts 0–2px and line-height 1.1–1.8. Use normal, italic, bold, 100–900 in hundreds, uppercase, lowercase, capitalize, none and tabular-nums on applicable font-style, font-weight, text-transform and font-variant-numeric properties.
- Use `url(file.png)` or `url("file.png")` only in background, background-image, border-image, border-image-source and cursor. Cursor requires PNG up to 64 × 64 with two nonnegative integer hotspots of up to two digits and pointer, default or auto fallback. Choose a hotspot inside the image.
- Transition accepts one of color, background-color, border-color or box-shadow for 100–300ms with ease. Use a single space between terms. Animations are supplied by Toys.
- The compiler parses with PostCSS and rebuilds allowed declarations and selectors. No author `!important`, CSS escapes, source maps, redirects, remote URLs, data URLs, URL variables, arbitrary at-rules, selectors or HTML. A value is limited to 1500 characters and at most 40 functions and 64 comma-separated parts. Invalid CSS values that pass the safety checks can still be ignored by the browser. Validate early and test with long labels, keyboard focus and narrow screens.

### Effects and accessibility

```json
{
  "effects": {
    "corners": "cut",
    "segments": 12,
    "pulse": "#ffc581",
    "scanlines": 0.04,
    "vignette": 0.1
  }
}
```

Corners can be plain, round or cut. Cut uses CSS corner-shape bevel with rounded fallback. Segments (integer 2–40) draw a small segmented strip on measured combat HP and the preview gauge. Existing sheet meters expose their own marks. Pulse takes a hex color for a gentle three-second inset glow on marked critical health, critical or warning elements. The room aligns pulses to the document clock. Scanlines (0–0.09) and vignette (0–0.25) are noninteractive header and sample overlays. No GPU pass is required.

Players use **Your view** and GMs use **Room settings → Personal display settings**. Variants and switches persist per theme id in that browser. A missing variant falls back to Default. Disable typography or cursors individually, turn off screen effects, disable motion and transitions, or disable visual effects including shadows, motion and overlays. Static background artwork stays. Device reduced motion suppresses theme motion. Forced colors suppresses scoped styling. Check text contrast and non-color cues yourself. Toys cannot guarantee legibility of every image, palette, font or screen.

**Recovery** — append `?safeTheme=1` to a room URL (or `&safeTheme=1` after other parameters) and reload to skip installed CSS and packaged dice textures. Use the protected settings to change the theme or visit Management to replace it. Use the safe mode links to switch without losing the simulated player, other query parameters or the current section. Remove the parameter to resume. This is a URL override, not a destructive preferences reset. Browsers without CSS scope support keep the palette.

## Catalogue, installation and updates

Admins open **Management → Themes**. Browse the configured catalogue, paste a direct HTTPS URL to a ZIP, palette or catalogue, or upload a local ZIP or legacy JSON file. Browse again to refresh. Inspect **Review bundle** for a listing, then **Preview design** and its variants. The isolated, script-free sample uses fake data. Preview does not change rooms. A preview belongs to that administrator and expires after ten minutes or when evicted from the four-package cache. Preview it again after expiry or a server restart.

The default is [index.json on main](https://raw.githubusercontent.com/tpskowski/the-devils-themes/main/index.json). Override `DEVILS_TOYS_THEME_CATALOG_URL` per instance. Set `DEVILS_TOYS_THEME_HOSTS` to comma-separated trusted hostnames, including redirect destinations. Only raw.githubusercontent.com is allowed by default. Each request and redirect requires HTTPS, no credentials and the standard port. No repository token is sent. The browser requests external preview images only through the server on demand. Downloads require connectivity at review time only.

Use a JSON array of at most 200 unique ids. It can mix inline legacy objects and listings for independently downloadable ZIPs. A single object also works. Here is a template with a placeholder checksum and example paths.

```json
[
  {
    "id": "installed-copper",
    "name": "Copper",
    "version": "1.0",
    "minApi": 1,
    "description": "Copper dice",
    "author": "Example author",
    "license": "CC0-1.0",
    "url": "https://raw.githubusercontent.com/tpskowski/the-devils-themes/main/dist/copper.devilstheme.zip",
    "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
    "preview": "https://raw.githubusercontent.com/tpskowski/the-devils-themes/main/dist/copper.png",
    "releaseNotes": "First release"
  }
]
```

Required listing fields are id, name, version, url and sha256 (64 lowercase hex digits over the ZIP). Optional metadata uses the manifest limits. Here preview is an HTTPS image URL, capped at 1 MiB, and releaseNotes is plain text up to 2048 characters. The server compares id, version and checksum with the download. A checksum detects mismatches, it does not establish publisher identity. Review sources before enabling a design.

Select **Install** or explicitly confirm **Replace**. A higher dotted version is marked as an available update. Other byte changes are distinguished by hash. No automatic update runs. A stale confirmation requires a refresh. The reviewed, compiled definition, notices, local assets and palette registrations change together in SQLite. An error rolls back the transaction. Content-hashed URLs prevent stale renders when assets change. Identical assets may share a URL. Installed theme data and assets are instance resources and must not contain secrets. Include the instance database in backups.

Startup and refresh requests include palettes and small references to installed designs. A signed-in browser loads the active design from the instance on demand. Previews and credits load details when opened. If a design cannot load, the room keeps its palette. Campaign import confirmations and player invitation forms use the application's protected colors throughout.

For new ZIP installs the database retains the validated manifest, declared stylesheets and local asset metadata. The server recompiles these inputs locally on first use after a compiler revision change. Maintainers should bump `themeCompilerRevision` when changing the hook adapter, CSS validation or generated effects. A failed rebuild leaves the installation intact and withholds outdated styles. Older ZIP installs that saved only compiled styles still work. Replace them once with their original ZIP to enable recompilation. Plain JSON palettes need no action.

The GM chooses a shared room theme and dice in Room settings. Players can independently change their view and dice. Match theme falls back to Grim Adventure dice for room-only palettes. Active rooms refresh on changes. Other windows check on focus and once a minute while visible. Campaigns carry ids, never CSS, packages or version pins. Install compatible releases first on the destination. Missing references are reported during import and the destination keeps its own settings. Change all room references before removing a theme or dropping a room/dice component. Removal deletes its stored assets. An unavailable personal selection falls back to the room and a removed variant falls back to Default.

### Limits and troubleshooting

| Limit                                                   | Value                                                     |
| ------------------------------------------------------- | --------------------------------------------------------- |
| ZIP / total expanded / individual file                  | 8 MiB / 20 MiB / 4 MiB                                    |
| Entries / declared assets                               | 128 / 96                                                  |
| Manifest / each notice / each CSS file                  | 64 KiB / 64 KiB / 128 KiB                                 |
| Compiled CSS per base or override / complete definition | 256 KiB / 768 KiB including expanded variants and notices |
| Legacy JSON or index                                    | 512 KiB                                                   |

- For an unexpected file, remove build artifacts and check archive root, case and declarations. For an unknown family or image, check the exact alias or path and its asset entry.
- For an unavailable catalogue, check the URL, publication status, allowlist and redirect hosts. Local uploads are independent. For a checksum error, fetch a fresh listing or regenerate it from the published ZIP.
- For a missing style, check the public hook, active theme, screen width, browser support, variant and personal switches. Check the samples with motion disabled, with fallback fonts and on mobile.

## Deliberate boundaries

- Authentication, management, account actions in Tables, theme recovery and sensitive confirmation surfaces retain application styling. Normal panels can have decorative artwork, so admins should review trust and contrast. No executable plugins, scripts, HTML, shaders, network resources inside packages, audio packs, sound or music. Audio controls use styling hooks only.
- SVG uploads, animated images/cursors, raw font-face rules, CSS imports, arbitrary keyframes and pseudo-elements are excluded. Use vetted raster formats, role mappings, local sheets and built-in effects. No free-form transforms, layout or spacing changes, opacity on controls, masks, clip paths, filters, z-index, pointer changes, arbitrary container queries or full-screen overlays. Use transparent artwork, nine-slice frames, patterned gradients, corner presets and shadow layers.
- No bloom pipeline, custom canvas renderer, game-specific telemetry, arbitrary gauges, per-face dice atlas, media recoloring or replacement map grid. Styling covers existing DOM and selected SVG parts. Pixel content drawn inside canvas or WebGL remains application-owned except for dice surfaces. No theme-defined executable settings or global flashing mode. No separate timer or condition model is introduced.
- The sample is illustrative. No claim of pixel parity with an external UI kit or exhaustive coverage of every system-specific subview. Use a named hook when adding a broadly reusable visual part. Keep UI behavior independent of theme ids.

## External repository handoff

In the-devils-themes, read ../the-devils-toys/docs/themes.md, both theme schemas and fixtures/visual-theme. Build Midgar as an external format-1 package with id installed-midgar and minApi 1. Use the Classic Blue reference for layered four-corner gradients, beveled frames, readable pixel typography, cyan selection cues and gauges. Use only original or redistribution-cleared local assets and include their notices. Provide selectable color variants. Validate, preview and bundle with Toys scripts, then add a download listing with the actual version, URL and SHA-256 to index.json. Keep existing inline entries working. Leave Toys and the fonts repository untouched. Report any missing generic hooks instead of working around the styling restrictions.
