# Reproduce the experimental Rust comparison

These checks create temporary local installations. Start at the root of the experimental checkout. Use a Linux machine with Node 22, npm, Rust 1.101, a C toolchain, Git, Chromium, Docker, OpenSSL, Python 3 and `unzip`. The [implementation report](../rust-port-report.md) describes the measured configuration and limits. The [comparison tables](results.md) link to each raw result. The [inventory](../rust-port-inventory.md) links individual operations to tests.

## Read the published results offline

Run these commands from the experimental checkout after `npm ci`. The first validates the checked-in captures and regenerates the campaign chart in memory to check it against the published SVG. The second combines the [report](../rust-port-report.md), [measurements](results.md) and chart in `target/package/rust-port-report.html`. It uses the current Git revision for links to the source. Open that file in a recent browser to compare median, p95 and p99 times with either host running first. It needs no web server, external styles or scripts. Following a link to the repository requires connectivity.

```sh
node scripts/rust/bench/verify-results.mjs
node scripts/rust/bench/report.mjs
```

Optionally run `node scripts/rust/bench/check-report.mjs` with Playwright Chromium installed or `PLAYWRIGHT_CHROME_PATH` set. This loads the local HTML into a browser page with networking disabled and checks the embedded chart, navigation and latency values at five widths between 320 and 1,440 pixels. Use `--screenshots` to save the views under `target/`, or `--file=/path/to/rust-port-report.html` to check a separate copy of the report.

## Build a pinned baseline and the candidate

The following creates a second checkout just for the Node comparison. Choose an unused path. Leave the normal Node configuration untouched.

```sh
export DEVILS_TEST_REFERENCE_ROOT="$PWD/../toys-node-reference"
git worktree add --detach "$DEVILS_TEST_REFERENCE_ROOT" dc2a4df2dd6ba6c9d43b65dd91655066d3f8936d
(cd "$DEVILS_TEST_REFERENCE_ROOT" && npm ci && npm run build)

rustup target add wasm32-unknown-unknown
cargo install --locked wasm-bindgen-cli --version 0.2.131
npm ci
npm run build
npm run rust:contracts
npm run rust:editor
npm run rust:rules
npm run rust:package -- --reuse-clients
binary="$PWD/target/release/devils-toys"
node scripts/rust/package-contract.mjs
```

Keep this order when using `--reuse-clients`. The normal `npm run build` creates a TypeScript editor. The subsequent `rust:editor` step builds the editor with its optional WebAssembly engine. The full rules module under `target/rules` is used by tests only. Use `npm run rust:package -- --no-wasm` to select the plain editor for a separate trial.

## Check compatibility

```sh
npm run format:check
npm run typecheck
npm run systems:schema -- --check
npm run tables:check
npm test
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo test --workspace --all-features --locked
cargo test --locked -p devils-toys --no-default-features

DEVILS_TEST_MIGRATE_BIN="$binary" DEVILS_TEST_ACCOUNTS_BIN="$binary" DEVILS_TEST_AUTHOR_BIN="$binary" \
  npm run test:server -- --maxWorkers=2 --testTimeout=30000 \
    src/db-migrations.test.ts src/accounts-cli.test.ts \
    src/system-install.test.ts src/system-sources.test.ts src/character-links.test.ts \
    src/composed-catalogues.test.ts src/entry-catalogues.test.ts src/group-assets.test.ts \
    src/group-composition.test.ts src/group-privacy.test.ts src/system-composition.test.ts

node scripts/rust/export-worker.mjs "$binary"
node scripts/rust/portable-install.mjs "$binary"
npm run rust:check -- --source --coverage target/public.json
node scripts/rust/inventory.mjs target/public.json
npm run rust:check -- --source --reference "$DEVILS_TEST_REFERENCE_ROOT" --expiry --coverage target/reference.json
```

Commands run sequentially by default. To allow two independent commands at a time, append `--jobs 2`. Each process creates an isolated test installation. Both modes run the same checks and publish coverage only after all commands succeed. Use the default if the machine cannot meet the timing requirements under concurrent load. Run performance measurements separately.

The public run uses only repository fixtures and generated data. The campaign and event comparisons first repeat a reference run with independent data, then check that changing a permission status, a recipient or a campaign digest fails the comparison. Both runs exercise each Node smoke script again with the native game and editor. `--source` requires Docker and a Debian image for the isolated source tests. The service talks to a local TLS fixture. Omitting that switch leaves four catalogue or download operations without a required 2xx result. `--expiry` adds real-time pending roll expiration tests. The two output files store route templates, test files and status counts only.

For an older upgrade rehearsal, add `--legacy /path/to/built/node/checkout` once per trusted release. Run `npm ci && npm run build` from the root of each older checkout. The check loads both client index pages as part of verifying each session. It uses that checkout's own Toybox and creates a new data directory. The report uses `7d3b6d4`, `e21301f`, `badd772`, `3de7420`, `c71b5d9` and `dc2a4df`, each installed and built separately. For the optional command-line client and importer checks add `--tdt /path/to/tdt` and `--importer /path/to/devils-toys-importer`. The report uses CLI revision `71870ad` and companion importer revision `9fa5a18`. With `--source --tdt`, the Docker test runs this client against the packaged host using a local HTTPS fixture with external networking disabled. Supply a Linux x64 executable compatible with the Debian test container when reproducing that run on x64. In the companion experimental checkout run `npm test` and then `DEVILS_TOYS_CAMPAIGN_BIN="$binary" npm test` with the absolute path above.

The [export worker test](../../scripts/rust/export-worker.mjs) uses the integrated Node server with just the Rust ZIP writer enabled. It holds the response while revoking access or entering maintenance, then checks the HTTP response and temporary files. If the separate CLI is available, run the following from the experimental checkout.

```sh
env -u DEVILS_TEST_REFERENCE_ROOT TDT_TEST_KEYRING=0 DEVILS_TOYS_ARCHIVE_BIN="$binary" \
  node scripts/cli-integration.mjs /path/to/tdt
```

Supply `--core /path/to/core-system` and `--dcc /path/to/dcc-system` for local coverage of specific mechanics, or repeat `--system /path/to/system` for general validation, installation and campaign checks. Pass only directories you have permission to use. Keep the raw diagnostic logs private. The generated test systems remain the reproducible route coverage baseline.

### Move one stopped installation between builds

The [portability check](../../scripts/rust/portable-install.mjs) starts the Node game and editor together. It creates a test account, uploads a map, rolls dice and installs systems over HTTP. It stops both services, copies the entire installation and restarts Node as a control. That first restart changes the system list from installation order to ID order. The test checks this order and all table definitions on each subsequent host. Each editor saves a custom table before the next handoff. The final step returns to Node and reads back all earlier rolls, sheets and edits. Each stop includes SQLite integrity and foreign key checks and a digest of the installed system files.

Pass more than one trusted executable to test them in sequence. For other architectures use a local runner that forwards `serve` and `tables`, the private data directory, port settings and stop signals. The harness clears `PATH` for these processes, so use absolute paths to the tools they need. Add `--system /path/to/system` once per optional system. It only needs the two included fixtures for the standard run.

### Docker

Use a Docker daemon with BuildKit and the Compose plugin. The [container trial](../../scripts/rust/docker-contract.mjs) uses a random project name, an empty environment file, new storage and random loopback ports. Its temporary reverse proxy forwards HTTP and WebSocket traffic. It removes its own project and volumes at the end.

```sh
docker build -f Dockerfile.rust -t devils-toys-rust:trial .
node scripts/rust/docker-contract.mjs devils-toys-rust:trial
```

If the build network needs a custom CA bundle, pass `--secret id=build-ca,src=/path/to/ca-certificates.crt` to the build. This keeps the builder's certificate settings separate from the runtime image. The cloud build used the host's public CA bundle.

### Browser and dice

Use Playwright's Chromium or set `PLAYWRIGHT_CHROME_PATH` to a local compatible executable. Run the Playwright suites one at a time because they share ports.

```sh
npm run playwright:install
(cd "$DEVILS_TEST_REFERENCE_ROOT" && npm run test:e2e -- --timeout=90000)
npm run test:e2e -- --timeout=90000
DEVILS_TEST_GAME_BIN="$binary" DEVILS_TEST_TABLES_BIN="$binary" DEVILS_TOYS_DICE_ENGINE=native \
  npm run test:e2e -- --timeout=90000
DEVILS_TEST_GAME_BIN="$binary" DEVILS_TEST_TABLES_BIN="$binary" DEVILS_TOYS_DICE_ENGINE=cannon \
  npm run test:e2e -- --timeout=90000
env -u DEVILS_TEST_REFERENCE_ROOT DEVILS_TEST_USE_BUILD=1 npm run test:e2e -- --timeout=90000
DEVILS_TEST_PREVIOUS_CLIENT="$DEVILS_TEST_REFERENCE_ROOT" DEVILS_TEST_GAME_BIN="$binary" \
  DEVILS_TEST_TABLES_BIN="$binary" DEVILS_TOYS_DICE_ENGINE=native npm run test:e2e -- --timeout=90000
DEVILS_TEST_PREVIOUS_CLIENT="$DEVILS_TEST_REFERENCE_ROOT" node scripts/rust/editor-browser.mjs "$binary" --plain
env -u DEVILS_TEST_REFERENCE_ROOT node scripts/rust/editor-browser.mjs
node scripts/rust/editor-browser.mjs "$binary"
node scripts/rust/browser-restart.mjs "$binary"
node scripts/rust/playback-browser.mjs "$binary"
node scripts/rust/visual-compatibility.mjs "$binary" > target/visual.json
node --import tsx scripts/rust/physics-verify.mjs "$binary" --full --corpus=target/throws.json > target/physics.json
```

The [visual comparison](../../scripts/rust/visual-compatibility.mjs) expects an unmodified reference and a Rust build with the optional editor module. It starts each service pair on its own copy of a synthetic installation in Node, Rust, Rust, Node order. It uses software rendering with the browser clock and quote sequence fixed, waits for the navigation panel to close and hides animations and the caret. Two consecutive frames must agree before a capture. It checks every decoded RGB pixel and the Playwright accessibility snapshot against the first Node pass. Only the two local origins in links are normalized. The last Node pass checks repeatability. Compare within each run, since creation times, roll values, fonts and rendering can change between runs.

The [main run](visual-linux-x64.json) and [fresh repeat](visual-repeat-linux-x64.json) also select the Paper theme and return to Grim after fonts load. Append `--initial-theme` to the visual command to skip those two actions. The [initial run](visual-initial-linux-x64.json) caught a Chromium rendering variation in the editor across both hosts. Both commands print results before checking for any mismatches, so the initial check can exit with a nonzero status and still leave a complete comparison. Captures contain hashes and counts. No screenshots of game data are stored.

For the optional real-duration playlist check install FFmpeg with libmp3lame and ffprobe. The [test](../../scripts/rust/playback-timing.mjs) generates silence, uploads the files through the harness and measures the transition to the next track from stored server timestamps. The offset is the measured interval minus the encoded duration remaining after a 200 ms seek. The tolerance for this functional test is 400 ms.

```sh
env -u DEVILS_TEST_GAME_BIN node scripts/rust/playback-timing.mjs
DEVILS_TEST_GAME_BIN="$binary" node scripts/rust/playback-timing.mjs
```

For the secondary browser checks, use a fresh profile on loopback and disposable Toybox data. These were separate smoke tests using Firefox ESR with Puppeteer over WebDriver BiDi and WebKitGTK MiniBrowser with WebKitWebDriver on a virtual display. They are outside the Playwright suite. Give the browser an authenticated account, open a room and post a unique message. Roll a d20 and verify one message and one roll in history. Close the game tab, stop the game process and keep the editor running. Open the 80-table example from [the editor test](../../scripts/rust/editor-browser.mjs). Verify that WebAssembly finished instantiating. Change a result to include a literal pipe, rename the first table, apply, save and check the escaped pipe and repaired inbound reference against the exact stored Markdown. Repeat with the other host. Use an actual Apple device for Safari qualification.

The first Playwright run uses the reference checkout’s original tests. The next run uses this branch’s tests against the same unmodified Node server and clients. With `DEVILS_TEST_REFERENCE_ROOT` exported and no binary specified, the [Playwright configuration](../../playwright.config.ts) starts the prebuilt Node server from that checkout. The two maintenance servers also use that checkout.

To check whether differences in the test code affect the result, run the [original scenario comparison](../../scripts/rust/reference-browser.mjs) separately from this branch. Give it the same clean, trusted reference checkout as above. This runs executable Playwright tests from its Git commit. It reads all 23 TypeScript files under `e2e` unchanged, including the original timing checks. It uses the reference browser assets on both hosts. The service launcher and fixture helpers come from this branch so the three maintenance tests use the intended host too. The test systems are identical at the two revisions. Append `--list` to check discovery only.

```sh
DEVILS_TOYS_DICE_ENGINE=native node scripts/rust/reference-browser.mjs "$binary"
node scripts/rust/reference-browser.mjs node
```

The [previous client test](../../scripts/rust/previous-client.mjs) serves the reference checkout’s built files on loopback through Vite. It forwards the API and socket to the candidate binary. The integrated Node test reuses the current build so that rebuilding cannot change the editor variant. Clear the reference root variable for the integrated Node editor check with `env -u DEVILS_TEST_REFERENCE_ROOT node scripts/rust/editor-browser.mjs` on Linux.

The [physics check](../../scripts/rust/physics-verify.mjs) gives the Node tray and the Rust port the same launch stream and compares the complete serialized results, including every orientation. It checks the final face directly and through [client interpolation](../../client/src/dice-motion.ts). It also compares shape distributions, repeats, lag, unsettled throws and tray bounds. Remove `--full` for a quick geometry and digest check. Small samples leave the statistics unset. Add `--peer=/path/to/another/executable` to compare against other builds or wrappers around emulators. The large cross-platform test below uses the full original 57,464 throws. Emulator timings are excluded from native performance figures.

An additional 640 tests in the full run use a separate stream for percentile pairs, repeated labels, a sheared box with a partial mapping, and a mixed tray with three held dice. They compare complete results and the exact five launches on which Node asked for a reroll. These cases are separate from the replay files. The quick run uses four cases per group.

The [restart test](../../scripts/rust/browser-restart.mjs) opens the reference client, switches the server to Rust, opens the new client and switches back. Both browser documents have to remain open. Each client must keep its unsent draft, post it once and roll a die through the opposite server.

### Additional dice checks

The [follow-up](../../scripts/rust/bench/solver-compatibility.mjs) needs the full synthetic corpus generated above. Run it separately from timed tests. It checks outcomes and records no timing data.

```sh
node --import tsx scripts/rust/bench/solver-compatibility.mjs "$binary" target/throws.json \
  > target/solver-compatibility.json
```

The [original prototype](rapier-linux-x64.json) at [`2c76ec3`](https://github.com/tpskowski/the-devils-toys/commit/2c76ec3784572d804eb8cffb58e3822bcfe6e364) showed its largest gap for one outcome on d7 and the largest total variation distance on d16. The follow-up uses those shapes plus d6 and d20 as controls. It gives both engines the same 32,768 fresh seeds per shape. It derives seeds from a fixed string and counter, excludes duplicates and seeds in the first corpus, and records the digest of each sequence. The two frequency criteria are the same as in the first check. Counts from the two samples stay separate. Compare the original and displayed face of each throw. The native port also has to match the full replay, with one limited exception for the final quaternion. If the original rounded pose is unreadable, Rust can send more decimals on that orientation. Rounding those values to the original precision must reproduce the original replay exactly.

To repeat the historical comparison, build that prototype in a separate checkout and generate its corpus using its copy of `physics-verify.mjs`. Return here and pass those two paths plus `--prototype` to `solver-compatibility.mjs`. This selects Rapier and records every frequency result, including the failed d7 check. The current package does not contain Rapier.

The current build’s follow-up also checks the first 128 recorded inputs for each shape and four cases from each scenario on the original Cannon implementation in Node and the embedded version in QuickJS. It compares the reported results and the serialized replay after JSON conversion. It decodes each reported face from the final orientation. Any differing replay is checked for changes to the frame count, position and orientation at the same time step. The distance is measured in tray coordinates, and angular separation uses normalized quaternions. This is a comparison between JavaScript engines, separate from replaying Rapier on other platforms.

### Target platforms

For a native package, run the build commands above on that platform. The [manual workflow](../../.github/workflows/rust.yml) includes native Windows, macOS and Linux jobs. A workflow definition alone does not prove a build works.

Linux builders can also opt in to `x86_64-pc-windows-gnu` or `aarch64-unknown-linux-gnu`. Install the target with rustup and configure Cargo's corresponding target linker, C compiler and archiver. The runner must be an absolute executable that accepts the target binary as its first argument, forwards the remaining arguments and environment, and works with an empty search path. For example, use an absolute QEMU command and a matching target sysroot. A Wine runner must translate absolute data paths and share loopback with the caller. When exercising the full smoke suite, separate the game and editor process logs from the parent pipes. Wine service processes may otherwise keep the pipes open after the host exits. Preserve standard output for CLI commands.

```sh
(
  export DEVILS_TOYS_PACKAGE_TARGET=aarch64-unknown-linux-gnu
  export DEVILS_TOYS_PACKAGE_RUNNER=/absolute/path/to/runner
  npm run rust:package -- --reuse-clients
  node scripts/rust/package-contract.mjs
)
node --import tsx scripts/rust/physics-verify.mjs "$binary" --peer=/absolute/path/to/other-build > target/physics-quick.json
```

The [recorded quick check](physics-quick-linux-x64.json) used two `--peer` arguments, Windows x64 first and Linux ARM64 second. Each `--peer` points to a directly runnable host or a wrapper that selects a specific target binary. The quick run checks an independently repeatable SHA-256 over seeds, outcomes and replay frames, excluding timing. The live comparison checks every pose and reports the seed and first different frame if values diverge. Use a quiet host. Emulation can hit the 15-second throw timeout.

For the larger sample, [replay](../../scripts/rust/physics-replay.mjs) the exact recorded inputs. The program compares each output's digest, including every frame, with the verified native result. The corpus is generated locally. Use an unused filename when recording it. Omit `--runner` on native hardware. Transfer the two JSON files together if running on a second machine.

```sh
node scripts/rust/physics-replay.mjs /absolute/path/to/other-binary target/physics.json target/throws.json \
  --runner=/absolute/path/to/runner --cache=target/peer-cache > target/replay.json
```

The optional local cache saves batches of 64 comparisons keyed by binary, corpus and runner file. Keep the cache private to this run. Start with an empty cache after changing an emulator or host environment and for an independent verification. Use `--jobs=3` for three independent replay processes on a suitable host. The default is one. Results include the number of comparisons reused from completed batches. The quick comparison, timing baseline and full replay are separate runs.

The [container comparison](container-quick-linux-x64.json) used the image executable directly. This checks a second toolchain without adding a Docker boundary to the replay protocol. To repeat on a compatible Linux x64 host with the image built above, extract its executable from a temporary, stopped container. Run the two checks against the same local reference.

```sh
(
  set -eu
  image_id=$(docker create devils-toys-rust:trial)
  trap 'docker rm -v "$image_id" >/dev/null' EXIT
  docker cp "$image_id:/app/devils-toys" target/devils-toys-from-image
)
node --import tsx scripts/rust/physics-verify.mjs "$binary" \
  --peer="$PWD/target/devils-toys-from-image" > target/container-quick.json
node scripts/rust/physics-replay.mjs target/devils-toys-from-image target/physics.json target/throws.json \
  > target/replay-container-linux-x64.json
```

### Timing and memory

Stop unrelated builds and test runs first. Run each of the following separately on the same machine. Keep `DEVILS_TEST_REFERENCE_ROOT` set to the baseline. For a quick functional pass append `--quick` to the scripts under `bench/`, excluding the large trial.

```sh
DEVILS_BENCH_OUTPUT=target/server.json node scripts/rust/bench/server.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/server-rust-first.json node scripts/rust/bench/server.mjs "$binary" --rust-first
DEVILS_BENCH_OUTPUT=target/tails.json node scripts/rust/bench/tails.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/reads.json node scripts/rust/bench/tails.mjs "$binary" --reads
DEVILS_BENCH_OUTPUT=target/workers.json node --import tsx scripts/rust/bench/workers.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/room.json node scripts/rust/bench/room.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/live.json node scripts/rust/bench/campaign.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/idle.json node scripts/rust/bench/campaign.mjs "$binary" --idle
DEVILS_TEST_REFERENCE_ROOT="$PWD" DEVILS_BENCH_OUTPUT=target/writer.json \
  node scripts/rust/bench/campaign.mjs "$binary" --node-writer
DEVILS_BENCH_OUTPUT=target/photo.json node scripts/rust/bench/thumbnail.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/browser.json node scripts/rust/bench/browser.mjs "$binary"
DEVILS_BENCH_OUTPUT=target/phone-menu.json node scripts/rust/bench/browser.mjs "$binary" --phone-menu
DEVILS_BENCH_OUTPUT=target/grid.json node scripts/rust/bench/grid.mjs "$binary"
node scripts/rust/editor-bench.mjs target/editor/web > target/editor.json
```

Append two local system directories after the executable in both invocations of `server.mjs` and `tails.mjs` for the optional room, roster and table-list workloads. The order of those arguments determines the numeric labels in the results. No private material or identifiers are needed for the other benchmarks.

The [phone follow-up](phone-menu-linux-x64.json) uses the same emulation settings and a fresh browser context per trial. It measures two paths through the room menu. **Automatic** asks Playwright to tap Dice as soon as it is visible and lets the browser enforce hit testing. **Dismiss** first taps the exposed right edge of the menu backdrop. Neither path forces a tap or changes the application timer. The test samples the element covering the button’s center, observes removal of the backdrop and records when the Dice click actually reaches the page. It alternates which path goes first on each host. The 16 starts use Rust, Node, Node, Rust four times, giving eight observations per path per host. This follow-up was chosen after inspecting the first browser results.

The [earlier writer comparison](writer-before-linux-x64.json) isolates a change in how Node sends the ZIP after Rust finishes writing it. To repeat it, use a separate checkout at [`2c76ec3`](https://github.com/tpskowski/the-devils-toys/commit/2c76ec3784572d804eb8cffb58e3822bcfe6e364). Run `npm ci`, `npm run build` and `mkdir -p target` there, then run the `--node-writer` command from that directory with the same absolute path to the new Rust executable. Change the output to `target/writer-before.json`. The [next trial](writer-trial-linux-x64.json) used the new [download path](../../server/src/native-campaign.ts) before commit. Its environment records the same Git parent. That source file had SHA-256 `dda7e7c90220526fe0c49bee6972286a8b5b022fc5266ec28eedd7f67cf3402e`. The [release run](writer-linux-x64.json) repeats the trial after commit. All three use the same 64 synthetic images and the same order of the four runs at each size. The two historical results are only needed to check the published captures.

The large test targets 2,016 MiB and runs once per host in each order. Compare `requestedMiB` with `bytes` in the output for the actual input size after encoding. Keep these measurements separate so you can check how much the result changes when Rust runs first. The SVG uses the initial run. Use a dedicated, disposable instance and allow at least 13 GiB free temporary space and 11 GiB of available RAM. The reference export can hold several archive-sized buffers. The script checks free resources and raises the test upload allowance so a second room can receive the files. To trial the candidate alone, run just the first command below and substitute `--rust-only` for `--compare-large`. The chart and complete result check require both hosts.

```sh
DEVILS_BENCH_OUTPUT=target/large.json node scripts/rust/bench/campaign.mjs "$binary" --large --compare-large
DEVILS_BENCH_OUTPUT=target/large-rust-first.json node scripts/rust/bench/campaign.mjs "$binary" --large --compare-large --rust-first
node scripts/rust/bench/export-chart.mjs target/live.json target/large.json > target/exports.svg
```

After collecting the full set of files above, including the physics and large archive runs, check that the binaries, reference, environment, sample sizes, archive results and replay counts agree. The [checker](../../scripts/rust/bench/verify-results.mjs) reads the committed captures when invoked without arguments. With both arguments, it reads a fresh set under the specified directory and checks its recorded digest against your executable. It does not require a rebuild to have the same hash as the published result. Append paths to additional replay JSON files after the binary to verify associated builds. Each file must identify a distinct executable and the same native reference, input corpus and set of outcomes.

```sh
node scripts/rust/bench/verify-results.mjs
node scripts/rust/bench/verify-results.mjs target "$binary"
```

The [earlier captures](earlier-linux-x64.json) preserve the first comparison on Node `c71b5d9` and Rust `d46150d`. The default check verifies that all ten belong to that earlier pair and that their environment and executable agree. The local `target` check uses only the builds and measurements you supply.

## Check the dependencies

The package step reads the locked Cargo graph, the Vite license manifests and embedded adapters. It checks for missing notices and includes the collected terms with each package. Compare the installed development and fallback dependencies separately from what ships. The checks below can report new advisories as their databases change. The historical results in the report are tied to the audit date.

```sh
npm audit
cargo install --locked --no-default-features cargo-audit --version 0.23.0
cargo audit
cargo tree --locked --workspace --all-features -i paste
```

## Reading the results

- The [common harness](../../scripts/rust/bench/common.mjs) makes a fresh filesystem copy of a stopped installation for each process. Startup includes spawn and polling `/api/status` every 5 ms. Idle RSS is sampled 100 ms after readiness. HTTP times include the loopback request and reading the response. They exclude browser rendering.
- The [server benchmark](../../scripts/rust/bench/server.mjs) uses four blocks in Node, Rust, Rust, Node order by default. The repeat uses Rust, Node, Node, Rust. Each host starts eight times per service per capture. Each operation has up to ten warmups per process. Percentiles use nearest ranks over measured requests. The [longer sample](../../scripts/rust/bench/tails.mjs) interleaves short blocks to recheck chat and table-list outliers. The separate `--reads` run rechecks room, roster and editor reads. Each comparison keeps all 4,000 samples per host and operation, including the slower requests.
- The [worker benchmark](../../scripts/rust/bench/workers.mjs) times the original built Node worker as shipped for each throw, the same worker kept alive, and persistent Rust CLI processes. Each round runs either one or two requests at once and waits for all replies. For each shape and concurrency it runs the three modes in forward and reverse order, starting a new pool in each block. The clock includes worker communication and JSON conversion. The native CLI uses a JSON-lines pipe. Node uses structured cloning plus a JSON round trip. Both use their normal OS-backed random sources. Only the separate replay checks use fixed seeds. The harness checks faces against the final poses after stopping each timer. These timings exclude the game server, SQLite and HTTP. The pooled worker is a comparison, separate from both shipped hosts.
- The [active room test](../../scripts/rust/bench/room.mjs) enables 3D rolls. It checks that all 22 tabs receive each public roll ID once with its total and replay frame count. It uses the same 200 ms request schedule as the campaign test. Archive traffic uses ordinary rolls with 3D disabled.
- The [campaign test](../../scripts/rust/bench/campaign.mjs) uses 64 distinct generated PNGs per size. Each exported archive undergoes a ZIP integrity test. On import into another room the harness checks that each map retains its label, expected archive filename, category, length and SHA-256 digest. It verifies distinct stored names, SQLite integrity and foreign keys. The [load generator](../../scripts/rust/bench/live.mjs) connects two tabs for each of ten players and the GM. It sends protocol pings, application echoes, rolls and history reads while the campaign moves. A client already waiting on HTTP skips that tick. Skips indicate backpressure even if every submitted request eventually completes.
- CPU is server process time sampled through `/proc` and includes all threads, including physics workers. CPU can exceed elapsed time. Memory is resident process memory sampled every 20 ms plus any new kernel high-water mark. The extra column subtracts the starting RSS of that operation. It excludes filesystem cache, the test client and the browser. A brief peak below an earlier high-water mark can be missed.
- The separate `--node-writer` comparison runs the same integrated Node build with and without the Rust archive worker. It checks that the expected executable ran as a direct child on each assisted export. The export CPU figure adds the reaped child's time. The peak is the larger of the host peak and the greatest simultaneous sum of host and child RSS sampled every 3 ms. This can miss short peaks and double-count shared pages. Import still uses Node in both modes.
- A [cold browser context](../../scripts/rust/bench/browser.mjs) opens an existing room, finds the dice button and submits a roll. The phone profile uses touch, reduced motion, disabled WebGL, 80 ms latency, 1 MB/s down, 250 kB/s up and 3× CPU throttling. Compressed payloads are estimates. The [editor microbenchmark](../../scripts/rust/editor-bench.mjs) measures document operations separately from the time to download the module and paint a real grid.
- The [editor grid](../../scripts/rust/bench/grid.mjs) measures Apply in the two production builds. It waits for the optional module on large sets, records the time from the button click to the updated title in the DOM, then waits for two animation callbacks. The latter allows a rendering opportunity and can vary with frame scheduling. The final save must preserve every byte of the expected Markdown, including the renamed link and escaped pipe.
- These benchmarks are experiments on one cloud machine. Compare equivalent settings and verify the absolute differences. Two large transfers per host and six fresh contexts per browser profile are too few to establish production capacity.
