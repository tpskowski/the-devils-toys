# Linux x64 benchmark tables

[Port report](../rust-port-report.md) · [Reproduction and measurement notes](README.md)

Each table compares release builds on the same cloud host. A and B are two additional systems installed locally. The labels omit private content. A change of −20% means Rust took 20% less time or memory. A positive time or memory change is a regression. Displayed numbers are rounded after calculating comparisons.

The measured executable has SHA-256 `ad06fd3d2f446eb071d5812cd5ac610190344872e5e39b86b7edaf4f0cca6efe`. The Node reference is `dc2a4df2dd6b`. The Rust host uses a native port of the original dice tray by default. Rows labeled Cannon on the Rust host use the optional embedded engine.

## Starting the services

The [server runs](server-linux-x64.json) measure a stopped installation. Values are medians per process. CPU is summed across threads. RSS is the resident set 100 ms after the status probe succeeds.

| Service | Starts per host | Node ready ms | Rust ready ms | Node CPU ms | Rust CPU ms | Node RSS MiB | Rust RSS MiB |
| ------- | --------------: | ------------: | ------------: | ----------: | ----------: | -----------: | -----------: |
| Game    |               8 |         931.7 |          77.9 |     1,330.0 |        60.0 |        126.8 |         29.4 |
| Editor  |               8 |         521.7 |          74.8 |       870.0 |        60.0 |        103.2 |         29.0 |

## HTTP requests

Each group reports the median, 95th percentile and 99th percentile. For example, 95% of measured requests were at or below the p95 time. Small samples, particularly sign-ins, have imprecise tails. The last two rows include HTTP transport and replay data.

| Action                | Requests per host |  Node p50 / p95 / p99 ms |  Rust p50 / p95 / p99 ms | p95 change | CPU ms per request, Node / Rust |
| --------------------- | ----------------: | -----------------------: | -----------------------: | ---------: | ------------------------------: |
| Server status         |             1,280 |       1.86 / 4.40 / 8.03 |       0.88 / 2.45 / 5.53 |     -44.3% |                     2.05 / 0.34 |
| Current account       |             1,280 |       1.34 / 2.91 / 5.29 |       0.46 / 1.18 / 3.03 |     -59.4% |                     1.31 / 0.14 |
| List rooms            |             1,280 |       1.77 / 3.70 / 6.72 |       0.93 / 2.62 / 5.09 |     -29.3% |                     1.62 / 0.50 |
| Open room             |             1,280 |       1.96 / 4.34 / 9.84 |       1.14 / 2.82 / 7.32 |     -34.9% |                     2.19 / 0.73 |
| Roster                |             1,280 |      2.72 / 5.52 / 10.90 |       2.07 / 4.14 / 9.83 |     -25.0% |                     2.93 / 1.56 |
| Table list            |               320 |       2.65 / 5.72 / 9.41 |      1.78 / 4.85 / 11.08 |     -15.1% |                     3.44 / 1.34 |
| Send chat             |             1,280 |       3.10 / 6.49 / 9.98 |       1.91 / 4.40 / 7.11 |     -32.3% |                     2.48 / 0.83 |
| Chat history          |             1,280 |     9.83 / 22.69 / 50.13 |      3.07 / 7.01 / 13.29 |     -69.1% |                    11.51 / 2.56 |
| Roll without 3D       |             1,280 |     4.13 / 11.84 / 19.63 |       2.08 / 4.77 / 8.05 |     -59.7% |                     5.32 / 1.09 |
| System A · room       |               640 |       3.15 / 6.27 / 8.97 |      1.89 / 4.57 / 15.47 |     -27.0% |                     3.61 / 1.58 |
| System A · roster     |               640 |    17.17 / 30.58 / 63.68 |     8.15 / 14.02 / 35.83 |     -54.1% |                    21.77 / 7.12 |
| System A · table list |               320 |       2.60 / 5.28 / 6.82 |       1.74 / 2.68 / 5.43 |     -49.2% |                     2.69 / 1.19 |
| System B · room       |               640 |       1.96 / 3.95 / 7.83 |       1.02 / 2.35 / 7.05 |     -40.5% |                     1.86 / 0.81 |
| System B · roster     |               640 |     6.95 / 12.17 / 19.53 |      4.98 / 9.74 / 23.51 |     -19.9% |                     5.88 / 2.89 |
| System B · table list |               320 |       2.26 / 5.16 / 7.37 |       1.71 / 3.10 / 5.80 |     -39.9% |                     2.22 / 1.34 |
| Sign in               |                48 | 414.46 / 482.18 / 615.09 | 359.15 / 395.36 / 432.18 |     -18.0% |                 422.29 / 356.46 |
| Editor tags           |               480 |       1.64 / 4.74 / 9.09 |       0.79 / 2.98 / 7.32 |     -37.0% |                     1.88 / 0.42 |
| Editor sets           |               480 |      1.91 / 4.59 / 18.88 |      1.29 / 5.54 / 16.89 |     +20.6% |                     2.15 / 0.69 |
| Physical d20          |               160 | 127.94 / 216.19 / 246.81 |      3.91 / 7.05 / 11.79 |     -96.7% |                   206.69 / 2.44 |
| Physical 3d6          |               160 | 143.26 / 189.48 / 263.58 |       4.68 / 7.20 / 8.91 |     -96.2% |                   239.38 / 3.31 |

### Repeating the server comparison with Rust first

The [second run](server-rust-first-linux-x64.json) used new processes and the same build, systems, counts and workload. The first run used Node, Rust, Rust, Node in each block. The repeat used Rust, Node, Node, Rust. These are separate samples. I chose to repeat the full workload after inspecting the slowest one percent of requests in the first comparison.

| Service | Starts per host | Ready ms, Node / Rust | CPU ms, Node / Rust | Idle MiB, Node / Rust |
| ------- | --------------: | --------------------: | ------------------: | --------------------: |
| Game    |               8 |        1,003.5 / 73.8 |      1,420.0 / 60.0 |          126.0 / 29.3 |
| Editor  |               8 |          509.9 / 69.4 |        830.0 / 50.0 |          100.2 / 29.0 |

| Action                | Requests per host |  Node p50 / p95 / p99 ms |  Rust p50 / p95 / p99 ms | p95 change | CPU ms per request, Node / Rust |
| --------------------- | ----------------: | -----------------------: | -----------------------: | ---------: | ------------------------------: |
| Server status         |             1,280 |       1.96 / 4.16 / 7.58 |       0.94 / 2.79 / 5.59 |     -32.9% |                     2.03 / 0.34 |
| Current account       |             1,280 |       1.29 / 2.78 / 4.90 |       0.44 / 1.38 / 2.90 |     -50.3% |                     1.30 / 0.14 |
| List rooms            |             1,280 |       1.66 / 3.81 / 8.03 |       0.80 / 2.22 / 5.94 |     -41.9% |                     1.67 / 0.49 |
| Open room             |             1,280 |      2.08 / 4.48 / 11.64 |       1.06 / 3.23 / 8.44 |     -28.0% |                     2.40 / 0.76 |
| Roster                |             1,280 |      2.90 / 6.11 / 11.24 |       2.10 / 4.76 / 8.48 |     -22.1% |                     3.18 / 1.54 |
| Table list            |               320 |       2.78 / 6.05 / 9.88 |       1.72 / 2.97 / 7.61 |     -50.9% |                     3.94 / 1.22 |
| Send chat             |             1,280 |      2.98 / 5.67 / 12.15 |      2.02 / 5.71 / 17.98 |      +0.6% |                     2.45 / 0.97 |
| Chat history          |             1,280 |     9.88 / 29.07 / 47.30 |      3.00 / 5.80 / 11.47 |     -80.1% |                    11.68 / 2.40 |
| Roll without 3D       |             1,280 |     4.07 / 10.41 / 16.39 |       2.10 / 4.44 / 7.29 |     -57.3% |                     5.15 / 1.07 |
| System A · room       |               640 |      3.21 / 6.08 / 10.16 |       1.94 / 4.21 / 6.94 |     -30.7% |                     3.59 / 1.53 |
| System A · roster     |               640 |    18.46 / 30.05 / 74.31 |     8.23 / 15.33 / 49.20 |     -49.0% |                    22.42 / 7.19 |
| System A · table list |               320 |       2.83 / 5.15 / 6.28 |      1.99 / 5.24 / 19.55 |      +1.7% |                     2.72 / 1.66 |
| System B · room       |               640 |       2.08 / 5.26 / 7.78 |      1.18 / 3.43 / 10.22 |     -34.8% |                     2.11 / 0.75 |
| System B · roster     |               640 |     7.03 / 13.01 / 23.74 |      4.94 / 8.64 / 14.21 |     -33.6% |                     5.89 / 2.84 |
| System B · table list |               320 |       2.47 / 4.75 / 8.95 |       1.69 / 2.72 / 3.96 |     -42.8% |                     2.41 / 1.25 |
| Sign in               |                48 | 403.56 / 475.64 / 494.71 | 379.79 / 423.53 / 456.30 |     -11.0% |                 412.71 / 375.21 |
| Editor tags           |               480 |       1.54 / 3.43 / 5.02 |       0.78 / 1.95 / 3.44 |     -43.3% |                     1.67 / 0.40 |
| Editor sets           |               480 |       1.76 / 4.03 / 8.11 |       1.25 / 3.80 / 7.74 |      -5.6% |                     1.83 / 0.60 |
| Physical d20          |               160 | 135.88 / 209.24 / 312.55 |     4.74 / 11.74 / 43.00 |     -94.4% |                   222.75 / 3.25 |
| Physical 3d6          |               160 | 151.90 / 208.85 / 365.84 |      5.12 / 8.89 / 13.65 |     -95.7% |                   254.25 / 3.62 |

### Longer chat and table samples

The [longer runs](tails-linux-x64.json) measure four fresh processes per host, with alternating blocks of reads and writes. Compare these separately from the shorter runs. They have a longer history and different request order.

| Action                | Requests per host | Node p50 / p95 / p99 ms | Rust p50 / p95 / p99 ms | p95 change | CPU ms per request, Node / Rust |
| --------------------- | ----------------: | ----------------------: | ----------------------: | ---------: | ------------------------------: |
| Send chat             |             4,000 |     2.84 / 5.99 / 11.31 |      1.76 / 3.85 / 7.34 |     -35.8% |                     2.26 / 0.77 |
| Table list            |             4,000 |      2.31 / 5.34 / 8.07 |      1.68 / 3.65 / 6.41 |     -31.6% |                     2.37 / 1.26 |
| System A · table list |             4,000 |     2.75 / 6.04 / 10.51 |      1.68 / 3.48 / 6.86 |     -42.3% |                     2.92 / 1.25 |
| System B · table list |             4,000 |      2.38 / 5.12 / 8.28 |      1.68 / 3.53 / 6.50 |     -31.0% |                     2.42 / 1.21 |

### Longer room, roster and editor samples

The [read-only comparison](reads-linux-x64.json) rechecks room, roster and editor operations that varied during development. Four new processes per host and service alternated short blocks of reads. The workloads were selected using the earlier release and were retained for both hosts in this comparison.

| Action            | Requests per host | Node p50 / p95 / p99 ms | Rust p50 / p95 / p99 ms | p95 change | CPU ms per request, Node / Rust |
| ----------------- | ----------------: | ----------------------: | ----------------------: | ---------: | ------------------------------: |
| Open room         |             4,000 |      2.03 / 4.29 / 7.26 |      1.10 / 2.54 / 6.06 |     -40.7% |                     2.02 / 0.71 |
| Roster            |             4,000 |      2.77 / 6.07 / 8.59 |      2.07 / 4.00 / 7.12 |     -34.2% |                     2.96 / 1.58 |
| System A · roster |             4,000 |   15.94 / 25.94 / 39.61 |    8.28 / 14.45 / 23.56 |     -44.3% |                    16.44 / 7.22 |
| System B · roster |             4,000 |    6.99 / 13.55 / 21.35 |    4.94 / 10.05 / 17.00 |     -25.9% |                     5.80 / 3.04 |
| Editor tags       |             4,000 |      1.33 / 2.94 / 6.57 |      0.71 / 1.54 / 3.65 |     -47.8% |                     1.40 / 0.36 |
| Editor sets       |             4,000 |      1.74 / 4.18 / 7.87 |      1.04 / 2.25 / 4.68 |     -46.2% |                     1.71 / 0.53 |

### Optional engine on Rust

These [HTTP measurements](server-linux-x64.json) use the same browser-facing protocol and include result serialization. Embedded Cannon runs in QuickJS. The [reference Node host](../../server/src/dice-physics.ts) starts one V8 worker for every throw, with up to two jobs running at once.

| Action       | Cannon requests on Rust | Node Cannon p50 ms | Rust tray p50 ms | Rust Cannon p50 / p95 / p99 ms |
| ------------ | ----------------------: | -----------------: | ---------------: | -----------------------------: |
| Physical d20 |                      60 |              127.9 |              3.9 |       130.80 / 363.56 / 508.47 |
| Physical 3d6 |                      60 |              143.3 |              4.7 |       256.15 / 339.61 / 521.91 |

### How much of the dice cost is starting a worker?

The [worker runs](workers-linux-x64.json) use the reference host's compiled Cannon worker, either fresh for each throw or reused for the duration of a block. The native comparison uses a persistent Rust CLI process per lane. Each row includes sending a job and receiving the replay, including JSON conversion. This excludes game logic, HTTP, access checks, storage and publication. Node uses structured cloning and a JSON round trip. Rust uses a JSON-lines pipe. The workers have different random streams. A separate seeded experiment below compares the solvers.

| Throw | At once | Per mode | Fresh Cannon p50 / p95 ms | Pooled Cannon p50 / p95 ms | Rust tray p50 / p95 ms | Rust tray vs pooled p50 | Verified throws/s fresh / pooled / Rust tray | Unsettled fresh / pooled / Rust tray |
| ----- | ------: | -------: | ------------------------: | -------------------------: | ---------------------: | ----------------------: | -------------------------------------------: | -----------------------------------: |
| 1d20  |       1 |       80 |           117.58 / 159.21 |               4.88 / 11.35 |            0.87 / 2.27 |                  -82.1% |                          8.0 / 167.1 / 909.4 |                            0 / 0 / 0 |
| 1d20  |       2 |      160 |           136.92 / 187.07 |               6.13 / 11.73 |            0.96 / 2.43 |                  -84.3% |                       13.0 / 257.8 / 1,332.2 |                            0 / 0 / 0 |
| 3d6   |       1 |       80 |           145.46 / 234.46 |               7.64 / 14.18 |            1.58 / 2.92 |                  -79.3% |                          6.4 / 117.0 / 539.1 |                            0 / 0 / 0 |
| 3d6   |       2 |      160 |           163.91 / 205.21 |              12.10 / 24.09 |            1.77 / 4.25 |                  -85.4% |                         11.5 / 131.1 / 764.7 |                            0 / 0 / 0 |
| 20d20 |       1 |       24 |           627.94 / 841.00 |            209.10 / 606.03 |          56.22 / 92.68 |                  -73.1% |                             1.6 / 3.9 / 14.5 |                            0 / 1 / 0 |
| 20d20 |       2 |       48 |          686.20 / 1174.29 |            200.96 / 350.06 |          46.30 / 73.43 |                  -77.0% |                             2.5 / 7.9 / 33.5 |                            0 / 0 / 0 |

Each block warmed each lane with ten calls for 1d20 or 3d6 and four calls for 20d20. Each subsequent round submitted one request per lane. Throughput counts successful throws divided by the sum of the round times. Face checks ran separately after timing. Latency includes failed attempts.

## 3D play with 22 tabs

A GM and ten players each used two tabs in the [active room](room-linux-x64.json). Every 200 ms the generator scheduled a 2d6 physical roll for about a fifth of the users and history reads for the others. Each block lasted 20 seconds, plus time to drain outstanding requests. A user still waiting for the previous response skipped a request. Each public presentation ID, total and frame count was compared with every tab. The test also sent protocol pings and application scene events. It measures the server and protocol, excluding client rendering.

| Host | Rolls | Presentations received |  Roll p50 / p95 / p99 ms | History p95 ms | Pong p95 ms | Scene p95 ms | Skipped | CPU s | Peak RSS MiB | Peak queued tasks |
| ---- | ----: | ---------------------: | -----------------------: | -------------: | ----------: | -----------: | ------: | ----: | -----------: | ----------------: |
| Node |   220 |                  4,840 | 327.57 / 536.88 / 593.97 |          106.9 |        43.9 |         43.0 |     275 |  59.5 |        256.4 |                 — |
| Rust |   220 |                  4,840 |    30.34 / 60.69 / 80.72 |           33.6 |        10.2 |          8.6 |       0 |   3.8 |         25.6 |                11 |
| Rust |   220 |                  4,840 |   25.10 / 41.58 / 115.42 |           27.2 |         8.3 |          7.6 |       0 |   3.3 |         25.6 |                11 |
| Node |   220 |                  4,840 | 320.21 / 573.92 / 685.03 |           98.2 |        25.5 |         22.3 |     266 |  59.8 |        259.4 |                 — |

All submitted requests finished. There were no lost sockets, missing pongs, unanswered scene events, mismatched presentations, duplicates or unexpected roll IDs. Queue depth is measured inside the native database worker only. A dash means that measurement was unavailable.

## Campaign round trips

![Time to receive each campaign and extra server memory with 22 connected tabs](exports.svg)

The size labels refer to the requested input. For the 128, 512 and 2,016 MiB targets, the 64 encoded PNGs totaled 127.73, 512.41 and 2,018.81 MiB, respectively. Times are means per run. Export ends after receiving the last byte. Stage includes uploading and inspecting the archive. Apply commits it to the second room. CPU includes the work of serving concurrent users. Export RSS is the largest increase seen in any run above the resident memory immediately before that export. The raw [idle](idle-linux-x64.json), [active](live-linux-x64.json) and [near-limit](large-linux-x64.json) results also record peak RSS, client samples, archive size and time to response headers.

| Traffic, input    | Host | Runs | Export s | Stage s | Apply s | Export CPU s | Max export RSS increase MiB | Max total export RSS MiB |
| ----------------- | ---: | ---: | -------: | ------: | ------: | -----------: | --------------------------: | -----------------------: |
| Idle, 128 MiB     | Node |    2 |     3.62 |    1.69 |    0.21 |         2.63 |                       397.7 |                    508.1 |
| Idle, 128 MiB     | Rust |    2 |     1.60 |    1.12 |    0.30 |         1.05 |                         3.4 |                     20.4 |
| Idle, 512 MiB     | Node |    2 |    14.02 |    7.61 |    0.88 |        11.27 |                     1,549.9 |                  1,661.4 |
| Idle, 512 MiB     | Rust |    2 |     4.74 |    4.22 |    0.91 |         2.60 |                         3.1 |                     20.1 |
| Active, 128 MiB   | Node |    2 |     3.62 |    2.29 |    0.42 |         3.08 |                       272.9 |                    390.1 |
| Active, 128 MiB   | Rust |    2 |     1.94 |    1.35 |    0.32 |         1.17 |                         3.7 |                     25.6 |
| Active, 512 MiB   | Node |    2 |    14.02 |   15.37 |    1.35 |        12.69 |                     1,051.2 |                  1,171.2 |
| Active, 512 MiB   | Rust |    2 |     6.59 |    5.25 |    1.22 |         4.39 |                         4.4 |                     26.3 |
| Active, 2,016 MiB | Node |    1 |    45.06 |   40.04 |    5.37 |        43.07 |                     4,103.1 |                  4,216.8 |
| Active, 2,016 MiB | Rust |    1 |    20.83 |   12.92 |    2.69 |        12.92 |                         5.4 |                     27.1 |

### Repeating the large transfer with Rust first

The [second large transfer](large-rust-first-linux-x64.json) used a new installation with the same generated inputs. Each host ran once in each order. All four archives passed integrity checks, including the restored file hashes. The chart shows the first comparison. Each row below includes traffic from export through the end of import.

| Order      | Host | Export s | Stage s | Apply s | Export CPU s | Extra RSS MiB | Export peak MiB | Pong p95 ms | Skipped / scheduled | HTTP failures | Missed pongs or echoes | Lost sockets |
| ---------- | ---: | -------: | ------: | ------: | -----------: | ------------: | --------------: | ----------: | ------------------: | ------------: | ---------------------: | -----------: |
| Node first | Node |    45.06 |   40.04 |    5.37 |        43.07 |       4,103.1 |         4,216.8 |    28,353.7 |       2,683 / 5,027 |            11 |                      0 |            0 |
| Node first | Rust |    20.83 |   12.92 |    2.69 |        12.92 |           5.4 |            27.1 |        24.4 |          71 / 2,090 |             0 |                      0 |            0 |
| Rust first | Rust |    23.61 |   13.93 |    2.32 |        15.48 |           5.6 |            27.1 |        19.9 |          52 / 2,288 |             0 |                      0 |            0 |
| Rust first | Node |    42.17 |   32.58 |    6.16 |        39.34 |       4,103.0 |         4,221.5 |    27,969.7 |       2,537 / 4,499 |            18 |                      0 |            0 |

### Live traffic while exporting, staging and applying

One GM and ten players each connected two tabs. Each row is a complete run, in execution order. A skipped request was held back because the same user already had a request in flight. A failed request was attempted. The final column measures the peak number of tasks waiting behind the Rust service worker. Node exposes no equivalent counter.

| Input MiB | Host | Pong p95 ms | Scene echo p95 ms | History p95 ms | Roll p95 ms | Lost sockets | Missing pongs / echoes | Skipped | Failed | Peak waiting |
| --------- | ---: | ----------: | ----------------: | -------------: | ----------: | -----------: | ---------------------: | ------: | -----: | -----------: |
| 128       | Node |     1,533.7 |           1,515.3 |        1,349.5 |     1,367.5 |            0 |                  0 / 0 |     176 |      0 |            — |
| 128       | Rust |        38.0 |              84.5 |           94.4 |        99.5 |            0 |                  0 / 0 |       0 |      0 |           11 |
| 128       | Rust |        61.4 |              55.0 |           91.2 |       105.1 |            0 |                  0 / 0 |       0 |      0 |           10 |
| 128       | Node |     1,832.0 |           1,805.2 |          876.6 |       900.8 |            0 |                  0 / 0 |     167 |      0 |            — |
| 512       | Node |     7,093.5 |           7,008.1 |          254.8 |       338.2 |            0 |                  0 / 0 |     743 |     10 |            — |
| 512       | Rust |        37.4 |              51.8 |          161.8 |       201.0 |            0 |                  0 / 0 |      30 |      0 |           13 |
| 512       | Rust |        51.4 |             147.8 |           97.1 |       131.8 |            0 |                  0 / 0 |      40 |      0 |           11 |
| 512       | Node |     7,884.9 |           7,793.4 |          355.3 |       533.0 |            0 |                  0 / 0 |     924 |      0 |            — |
| 2,016     | Node |    28,353.7 |          27,968.8 |          344.0 |       460.3 |            0 |                  0 / 0 |   2,683 |     11 |            — |
| 2,016     | Rust |        24.4 |              82.1 |           85.5 |       149.6 |            0 |                  0 / 0 |      71 |      0 |           14 |

### Optional Rust ZIP worker with the Node server

This [separate comparison](writer-linux-x64.json) holds Node revision `af51a9312feb` fixed. It enables the native archive writer in two of four runs per size. The Node host still reads SQLite, produces the plan, checks access, serves the file and handles the import. Time and CPU are means. Memory columns are maxima. Worker CPU is included in the total. Host and worker RSS are sampled together. The parent peak is used if larger. The last columns cover live traffic through export, staging and application.

| MiB | Node writer mode | Runs | Export s | CPU s | Worker CPU s | Peak worker MiB | Max total MiB | Extra MiB | Skipped | Failed | Missing pongs / echoes | Lost sockets |
| --- | ---------------: | ---: | -------: | ----: | -----------: | --------------: | ------------: | --------: | ------: | -----: | ---------------------: | -----------: |
| 128 |         Built-in |    2 |     4.48 |  3.56 |         0.00 |             0.0 |         394.4 |     273.7 |     344 |      0 |                  0 / 0 |            0 |
| 128 |      Rust worker |    2 |     2.44 |  1.82 |         0.64 |             6.6 |         132.5 |      14.8 |     125 |      0 |                  0 / 0 |            0 |
| 512 |         Built-in |    2 |    14.76 | 12.46 |         0.00 |             0.0 |       1,161.2 |   1,043.2 |    1425 |     10 |                  0 / 0 |            0 |
| 512 |      Rust worker |    2 |     9.10 |  7.18 |         2.02 |             7.0 |         159.2 |      38.7 |     505 |      0 |                  0 / 0 |            0 |

## Image handling

Every [image trial](photo-linux-x64.json) read an uploaded image over authenticated HTTP, requested a thumbnail again, and compared the cached response with the first one. Red markers on edge-crop fixtures had to survive. The last column measures the mean absolute RGB channel difference between decoded outputs, on a 0–255 scale. A small crop shift can change it substantially.

| Host | Cold reads | Cold p50 / p95 / p99 ms | Cached p50 / p95 / p99 ms | Cold CPU ms per image | Bytes for eight files |
| ---- | ---------: | ----------------------: | ------------------------: | --------------------: | --------------------: |
| Node |         80 | 33.46 / 106.27 / 373.11 |     3.89 / 12.18 / 142.32 |                  46.2 |                33,990 |
| Rust |         80 |  37.66 / 94.50 / 179.96 |      2.51 / 10.65 / 34.41 |                  38.2 |                36,752 |

| Fixture | Size in pixels | Node bytes | Rust bytes | Node cold p50 ms | Rust cold p50 ms | Channel difference |
| ------- | -------------: | ---------: | ---------: | ---------------: | ---------------: | -----------------: |
| Map     |      240 × 150 |      6,440 |      6,978 |             41.2 |             40.6 |               3.57 |
| Terrain |      240 × 150 |      4,722 |      5,128 |             26.7 |             34.6 |               2.91 |
| Square  |      240 × 150 |      5,060 |      5,448 |             59.3 |             63.1 |              30.36 |
| Small   |        73 × 46 |      1,522 |      1,684 |             17.2 |              7.6 |               5.07 |
| Left    |      240 × 150 |      1,084 |        514 |             23.5 |             11.6 |               0.84 |
| Bottom  |      240 × 150 |      1,468 |        832 |             26.8 |             12.3 |               1.36 |
| Rotated |      240 × 150 |      4,332 |      4,898 |             33.5 |             37.7 |               2.89 |
| Tall    |      240 × 150 |      9,362 |     11,270 |             88.7 |             69.1 |              13.57 |

## Browser

The [browser measurements](browser-linux-x64.json) are medians from fresh Chromium contexts starting at navigation. They include a signed-in room load, opening the dice dialog and submitting a d20 with 3D enabled. Desktop uses a keyboard on loopback. The phone profile adds 80 ms latency, throttled network and CPU, touch, reduced motion and no WebGL. It is emulation. Gzip bytes estimate compressed payloads offline. The final column measures script and WASM response bodies under the servers’ actual settings.

| Profile and host | Trials | First paint ms | Button visible ms | Dialog ready ms | Roll reply ms | Initial JS bytes | Initial WASM bytes | Gzip bytes | Received bytes |
| ---------------- | -----: | -------------: | ----------------: | --------------: | ------------: | ---------------: | -----------------: | ---------: | -------------: |
| Desktop Node     |      6 |            304 |               627 |             872 |         1,230 |        1,258,267 |                  0 |    388,770 |      1,258,267 |
| Desktop Rust     |      6 |            268 |               613 |             725 |           860 |        1,258,227 |                  0 |    388,750 |      1,258,227 |
| Phone Node       |      6 |          2,368 |             3,612 |           8,659 |         9,081 |        1,258,267 |                  0 |    388,770 |      1,258,267 |
| Phone Rust       |      6 |          2,324 |             3,823 |           8,980 |         9,359 |        1,258,227 |                  0 |    388,750 |      1,258,227 |

### Phone menu and first roll

The [follow-up](phone-menu-linux-x64.json) compares waiting for the menu to close automatically with tapping the backdrop first. It uses the same phone and network settings. Covered counts the trials where the center of the Dice button was behind the room menu or its backdrop. Times are medians in milliseconds. The wait for closure starts at the menu observation. The next two intervals end at the actual Dice click and at the visible Roll button. The last two columns measure from initial navigation. Separate medians need not add to the median total.

| Path and host  | Trials | Covered | Menu wait ms | Closure to click ms | Click to dialog ms | Dialog to response ms | Dice visible ms | Roll reply ms |
| -------------- | -----: | ------: | -----------: | ------------------: | -----------------: | --------------------: | --------------: | ------------: |
| Automatic Rust |      8 |       8 |      4,150.5 |               349.2 |              312.7 |                 347.0 |         3,997.7 |       9,436.9 |
| Automatic Node |      8 |       8 |      4,275.8 |               388.6 |              248.9 |                 512.2 |         3,658.5 |       9,353.3 |
| Dismiss Rust   |      8 |       8 |        113.0 |                99.4 |              224.1 |                 398.9 |         3,811.6 |       4,853.1 |
| Dismiss Node   |      8 |       8 |        125.7 |               107.5 |              239.2 |                 616.9 |         3,668.9 |       5,050.8 |

## Tables editor

The standalone editor [microbenchmark](editor-linux-x64.json) includes JSON conversion across the module boundary. It compares the current TypeScript and WASM functions in Chromium over 120 measured calls per operation and dataset. The edit includes renaming and inbound link repair. These are warm CPU-path timings on the browser main thread. Six fresh pages separately measured a median 24.3 ms to import and start the module on loopback. The module and loader total 340,459 bytes or 124,780 bytes gzipped.

| Tables |  Rows | UTF-8 bytes | Action | TypeScript p50 / p95 / p99 ms | WASM p50 / p95 / p99 ms | p50 change |
| ------ | ----: | ----------: | -----: | ----------------------------: | ----------------------: | ---------: |
| 8      |    48 |       2,002 |  Parse |         0.240 / 1.200 / 6.880 |   0.235 / 0.740 / 4.090 |      -2.1% |
| 8      |    48 |       2,002 |   Edit |         0.485 / 1.775 / 3.770 |   0.330 / 1.110 / 3.005 |     -32.0% |
| 280    | 1,680 |      74,688 |  Parse |        3.800 / 7.490 / 10.690 |   3.620 / 5.840 / 7.995 |      -4.7% |
| 280    | 1,680 |      74,688 |   Edit |       8.080 / 21.835 / 71.825 | 3.715 / 10.400 / 23.225 |     -54.0% |

### Apply in the running editor

The [grid test](grid-linux-x64.json) measures a keyboard-initiated Apply click through the visible title update in the DOM and the following two animation callbacks. The second time allows for a paint but depends on frame scheduling. It excludes initial module loading, typing, network and saving. The Node baseline uses the original browser TypeScript. The experimental browser loads WASM for 64 or more tables. Both still render with React and parse the revised document in TypeScript. Each set has six rows per table. The test saved the final result and checked the full Markdown including the repaired inbound link.

| Tables | Edits per host | Node DOM p50 / p95 / p99 ms | Rust DOM p50 / p95 / p99 ms | DOM p50 change | Node two frames p50 ms | Rust two frames p50 ms |
| ------ | -------------: | --------------------------: | --------------------------: | -------------: | ---------------------: | ---------------------: |
| 8      |             80 |          3.30 / 5.70 / 8.60 |         3.60 / 5.50 / 52.60 |          +9.1% |                   25.2 |                   25.5 |
| 80     |             80 |        7.90 / 19.10 / 24.00 |        7.00 / 11.10 / 22.60 |         -11.4% |                   27.0 |                   25.1 |
| 280    |             80 |       21.50 / 63.30 / 89.10 |       18.10 / 36.50 / 50.40 |         -15.8% |                   30.8 |                   27.8 |

## 3D simulation

The [physics comparison](physics-linux-x64.json) used 4,096 seeded launches per shape and solver. The table reports solver time without transport. Total variation is half the sum of absolute differences in face frequencies. The largest standardized per-face difference is reported as max z. Repeat and lag columns compare consecutive results. These comparisons use Cannon as the reference, including asymmetric shapes. They cannot establish that a die is fair.

| Shape | Cannon p50 ms | Rust tray p50 ms | Total variation | Max z | Repeat gap | Lag gap | Unsettled, Cannon / Rust tray | Checks |
| ----- | ------------: | ---------------: | --------------: | ----: | ---------: | ------: | ----------------------------: | -----: |
| d3    |         3.070 |            0.584 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d4    |         1.521 |            0.253 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d5    |         2.636 |            0.469 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d6    |         1.988 |            0.355 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d7    |         2.530 |            0.473 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d8    |         1.964 |            0.338 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d10   |         2.619 |            0.472 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d12   |         3.470 |            0.679 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d14   |         3.517 |            0.717 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d16   |         3.934 |            0.784 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d20   |         2.911 |            0.517 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d24   |         3.274 |            0.641 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| d30   |         5.320 |            1.168 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |
| prism |         2.091 |            0.354 |          0.0000 | 0.000 |     0.0000 |  0.0000 |                         0 / 0 |   Pass |

### Multiple dice and continuations

Each pair of native and reference scenarios has 24 throws. The optional embedded engine samples at most four, with one run for the largest trays. Its timing is particularly noisy. The HTTP comparison above is a better measure of the playing experience.

| Scenario | Node Cannon p50 / p95 ms | Rust tray p50 / p95 ms | Rust Cannon p50 ms | Rust tray faces checked | Rust tray failed throws |
| -------- | -----------------------: | ---------------------: | -----------------: | ----------------------: | ----------------------: |
| Singles  |              3.18 / 4.50 |            0.51 / 1.08 |              125.0 |                      24 |                       0 |
| Matching |            13.33 / 25.18 |            2.63 / 3.57 |              553.2 |                     144 |                       0 |
| Mixed    |           91.30 / 314.67 |          22.14 / 88.96 |            4,018.5 |                     336 |                       0 |
| Crowded  |          105.80 / 144.21 |          21.29 / 24.90 |            3,522.0 |                     960 |                       0 |
| Held     |             6.22 / 12.21 |            0.76 / 2.08 |              165.6 |                      48 |                       0 |

### Custom dice and repeated throws

In [640 additional cases](physics-linux-x64.json), the two hosts had to agree on the entire replay or ask for another throw on the same launch. The five reroll requests below were expected. None of the successful results had an incorrect final face or left the tray.

| Case                                  | Launches | Reroll requests on both hosts | Faces checked | Result differences |
| ------------------------------------- | -------: | ----------------------------: | ------------: | -----------------: |
| Percentile pair                       |      128 |                             0 |           256 |                  0 |
| Repeated labels and a skewed box      |      128 |                             0 |           384 |                  0 |
| Two numbered sides on a six-sided die |      128 |                             4 |           124 |                  0 |
| Six mixed dice                        |      128 |                             0 |           768 |                  0 |
| Reroll three with three fixed         |      128 |                             1 |           381 |                  0 |

### Larger comparison with the original tray

The [follow-up](solver-compatibility-linux-x64.json) supplied identical starting draws to the Node tray and the new Rust tray. Each row has 32,768 fresh launches. These runs measure accuracy only. A complete match covers every reported face and all seven numbers per die in every frame.

| Die | Launches | Same face | Entire replay identical | Extra precision in final rotation | Different displayed face |
| --- | -------: | --------: | ----------------------: | --------------------------------: | -----------------------: |
| d7  |   32,768 |    32,768 |                  32,768 |                                 0 |                        0 |
| d16 |   32,768 |    32,768 |                  32,768 |                                 0 |                        0 |
| d6  |   32,768 |    32,768 |                  32,768 |                                 0 |                        0 |
| d20 |   32,768 |    32,768 |                  32,767 |                                 1 |                        0 |

For one d20 launch, seed `1735467527`, five decimal places put the raw Node quaternion just below the threshold for a settled face. The original [client](../../client/src/dice-motion.ts) normalizes that rotation and sees the correct face. Rust preserves extra precision for that last orientation. Rounding it to five decimal places reproduced the original replay exactly. The outcome did not change.

### Why the Rapier prototype was retired

The [prototype results](rapier-linux-x64.json) belong to [an earlier build](https://github.com/tpskowski/the-devils-toys/commit/2c76ec3784572d804eb8cffb58e3822bcfe6e364). The first 4,096 launches per shape passed the preselected frequency limits. The largest face difference was on d7 and the largest whole-die difference on d16. A second sample used fresh launches for those two shapes plus d6 and d20 as controls. The table uses that second sample alone. The per-face cutoff was 4.5 standardized units. A positive frequency gap means the prototype produced the outcome more often.

| Die | Per host | Total variation | Max z | Largest absolute gap, percentage points | Frequency limits |
| --- | -------: | --------------: | ----: | --------------------------------------: | ---------------: |
| d7  |   32,768 |         0.02271 | 4.904 |                                   1.291 |         **Fail** |
| d16 |   32,768 |         0.02734 | 3.847 |                                   0.708 |             Pass |
| d6  |   32,768 |         0.00766 | 1.876 |                                   0.546 |             Pass |
| d20 |   32,768 |         0.01254 | 2.275 |                                   0.388 |             Pass |

#### All d7 outcomes in the larger sample

| Outcome | Landing |  Node | Rust tray | Rapier prototype | Prototype gap, percentage points |
| ------- | ------: | ----: | --------: | ---------------: | -------------------------------: |
| 1       |    Side | 4,881 |     4,881 |            5,138 |                           +0.784 |
| 2       |    Side | 4,642 |     4,642 |            4,844 |                           +0.616 |
| 3       |    Side | 4,557 |     4,557 |            4,666 |                           +0.333 |
| 4       |    Side | 4,908 |     4,908 |            5,012 |                           +0.317 |
| 5       |    Side | 4,775 |     4,775 |            4,847 |                           +0.220 |
| 6       |     End | 4,491 |     4,491 |            4,068 |                           -1.291 |
| 7       |     End | 4,514 |     4,514 |            4,193 |                           -0.980 |

### Embedded JavaScript option

This separate check ran [Cannon in QuickJS](../../crates/devils-toys/adapter/physics.js) and Node V8 on the same 1,812 selected launches. “Different faces” and “Different replay” count launches. Distance uses tray units. Angles use the shorter rotation after normalization. Each comparison uses the same recorded time step in the two replays.

| Case       | Throws | Faces | Different faces | Different replay | Max frame count gap | Max distance | Max angle in degrees |
| ---------- | -----: | ----: | --------------: | ---------------: | ------------------: | -----------: | -------------------: |
| d3         |    128 |   128 |               0 |                1 |                   1 |     0.005598 |             1.285047 |
| d4         |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| d5         |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| d6         |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| d7         |    128 |   128 |               0 |                1 |                   1 |     0.000156 |             0.078066 |
| d8         |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| d10        |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| d12        |    128 |   128 |               0 |                2 |                   0 |     0.000017 |             0.001980 |
| d14        |    128 |   128 |               0 |                2 |                   0 |     0.000010 |             0.001146 |
| d16        |    128 |   128 |               0 |                4 |                   0 |     0.000014 |             0.001867 |
| d20        |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| d24        |    128 |   128 |               0 |                8 |                   2 |     0.038802 |             4.983663 |
| d30        |    128 |   128 |               3 |               39 |                  89 |     4.297730 |           176.033822 |
| test:prism |    128 |   128 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| single     |      4 |     4 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| matching   |      4 |    24 |               0 |                0 |                   0 |     0.000000 |             0.000000 |
| mixed      |      4 |    56 |               0 |                2 |                   0 |     0.000014 |             0.001907 |
| crowded    |      4 |   160 |               0 |                1 |                   0 |     0.000000 |             0.001621 |
| held       |      4 |     8 |               0 |                0 |                   0 |     0.000000 |             0.000000 |

### Replay on other builds

The native Linux x64 result has replay SHA-256 `72b4e28b6ec3ca5b4ce9fc0b8527af4adfae4b097ecc7d07a3abb66193c5a073`. The [replay tool](../../scripts/rust/physics-replay.mjs) compared the serialized outcome and every recorded position and orientation for the same inputs, excluding timing. The counts include failures to settle, which must match too. Emulation only tests compatibility. No emulator timings are used in the speed comparisons.

| Target                                                         | Matched throws | Faces covered | Unsettled |                                                 Executable SHA-256 |
| -------------------------------------------------------------- | -------------: | ------------: | --------: | -----------------------------------------------------------------: |
| [Windows x64 (Wine)](replay-windows-x64.json)                  |         57,464 |        58,856 |         0 | `ec2076b010f56595db0e5deda965d3279e5b04af385e496891c76ca45dc3b70c` |
| [Linux ARM64 (QEMU)](replay-linux-arm64.json)                  |         57,464 |        58,856 |         0 | `86db6cf0872aa232718edc751d1da965f9c04b18a33879f9417feb85ea4bd3d4` |
| [Linux x64 (container build)](replay-container-linux-x64.json) |         57,464 |        58,856 |         0 | `627576434f6137ab475ffd5bb5ed415deec63c6efdff2cc9b8bc565a6fa27a03` |
