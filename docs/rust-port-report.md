# Rust host compatibility and performance

The game and Tables editor now use Rust by default. The [host guide](rust-host.md) covers backup, migration and rollback. The [Node branch](https://github.com/tpskowski/the-devils-toys/tree/node-legacy) preserves the previous deployment at `a820c66`.

## Archived comparisons

The [dual-host archive](https://github.com/tpskowski/the-devils-toys/tree/archive/rust-parity) preserves the [comparison scripts](https://github.com/tpskowski/the-devils-toys/tree/d4c26e6487eb4f8129febb05fe6c841b90658797/scripts/rust), [operation inventory](https://github.com/tpskowski/the-devils-toys/blob/d4c26e6487eb4f8129febb05fe6c841b90658797/docs/rust-port-inventory.md), Node tests, [measurements](https://github.com/tpskowski/the-devils-toys/tree/d4c26e6487eb4f8129febb05fe6c841b90658797/docs/benchmarks) and [full report](https://github.com/tpskowski/the-devils-toys/blob/d4c26e6487eb4f8129febb05fe6c841b90658797/docs/rust-port-report.md). Linux CI checks out this fixed revision separately and supplies the current executable, generated contract tool and WASM builds to the archived tests. See the [workflow](../.github/workflows/rust.yml) for the commands. Keep new tests in the active Rust workspace, smoke suite and browser suite.

## Original Linux trial

These measurements come from the original trial at `af51a93` with synthetic installations. They predate the current candidate.

| Linux x64 · two run orders            |                Node |          Rust |
| ------------------------------------- | ------------------: | ------------: |
| Game ready, median of eight starts    |    931.7–1,003.5 ms |  73.8–77.9 ms |
| Game memory after startup, median     |     126.0–126.8 MiB | 29.3–29.4 MiB |
| Chat history, p95                     |      22.69–29.07 ms |  5.80–7.01 ms |
| 3d6+2 without animation, median       |        4.07–4.13 ms |  2.08–2.10 ms |
| Physical d20 over HTTP, median        |    127.94–135.88 ms |  3.91–4.74 ms |
| Export, 1.97 GiB of media and 22 tabs |       42.17–45.06 s | 20.83–23.61 s |
| Additional memory during export       | 4,103.0–4,103.1 MiB |   5.4–5.6 MiB |

With 22 connected tabs and a large campaign transfer, WebSocket p95 was about 28 seconds on Node and 20–24 milliseconds on Rust. Thumbnail generation and the first roll on a simulated slow phone were slower in some Rust runs.

## Migration checks

Test the actual operating system, storage, proxy, clients and installed systems on a restored copy before switching. Exercise private rolls, reconnects, character access, uploads, Tables and campaign transfers. A campaign ZIP excludes accounts and character sheets. Both hosts have omitted imported table sets on re-export when the room ledger lacked an entry. Keep a separate export of those sets and verify a full offline restore.
