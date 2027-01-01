# Reproducing the M1 Pro measurements

From the repository root on the measured Mac, run

```sh
python3 bench/run.py
```

The runner expects macOS on ARM64, a graphical session with Google Chrome and Safari in Applications, Python 3.12+, Node with npm, Xcode command-line tools and rustup. It uses the repository's pinned Rust toolchain and npm lockfile. It builds locally, serves only `dist/` on a random loopback port, opens browser tabs and prints each completed stage. Keep the active benchmark tab visible, leave the machine on AC and avoid unrelated work. Browsers run sequentially. Allow about half an hour. No WebDriver, administrator access or browser preference changes are needed.

Each run creates a new directory under `runs/`. The [recorded results](results/summary.json) and [engineering report](../BENCHMARK.md) are available without rerunning. The original hosted JS and Wasm for the measured version are pinned by SHA-256 in [baseline.zip](results/baseline.zip). The deployment at [b3n.ai/thrustify](https://b3n.ai/thrustify) can change. Site tests use those files locally with the matching model, CSS, worker, shader sources and page markup. The site has a newer interface now, so the runner builds that markup, CSS and worker from commit `4bdc460`. The harness swaps only the Wasm binary for the site comparison. It excludes network delivery and startup from the steady-state comparison.

The `power` and `native-energy` stages use the [macmon 0.13.0 Homebrew bottle](https://formulae.brew.sh/formula/macmon) for macOS 27 ARM64. The runner fetches the hash-pinned bottle to `runs/` on demand, verifies its digest and extracts only the executable there. It reads system-wide chip estimates using [macmon pipe](https://github.com/vladkens/macmon/blob/main/readme.md). No global installation is required.

## Useful commands

```sh
# Build the optimized site, including the single-file dist/Thrustify.html
THRUSTIFY_FAST=1 npm run build

# Restore the normal production build
npm run build

# Shorter run with the two packaged GPU paths and a Wasm replay
python3 bench/run.py --modes integration

# Compute only
python3 bench/run.py --modes core,serial,native,native-serial

# Recompute summaries and figures from archived raw records
mkdir -p runs && unzip -q bench/results/raw.zip -d runs/review
python3 bench/analyze.py runs/review
python3 bench/charts.py runs/review
```

Use `--browsers chrome` or `--browsers safari` for one browser. The `--skip-build` and `--bundle` options are for iterating locally after a full build. Use a fresh folder for each repetition. Each stage appends raw records, including warmups, before aggregation. A failed browser run preserves its partial data. Check the final flags and the presence of all requested modes before accepting a run.

## Workloads

- The physical viewport for the simulation is 1,366 × 768 CSS pixels. An independent world owns its rigid body, recurrent memory and last command. The Rust and Wasm harnesses reproduce the JS scatter generator with seed 17. GPU setup copies the exact Wasm observation and pose words. Masks use the site's Gray-code grid order, tick zero, a centered release and velocity (2, 1). The 60 Hz frozen pilot has 15 inputs, 32 memory values and 8 outputs. The simulation clock runs at 240 Hz.
- `inference` holds the seven kinematic features fixed while the last command and GRU memory recur. `physics` holds the initial command fixed and isolates body integration. Long physics-only blocks can hit walls repeatedly. `combined` runs one decision and four steps, matching each shipping path. The production GPU also samples score and observation every tick. The CPU crowd generates observations on decision ticks and omits score bookkeeping. The scored sweep includes scoring on both sides.
- `sweep` evaluates 256 masks over 1,200 steps each. `verification` additionally checks lift, runs the reference solver and verifies rescue tapes where needed. It is CPU-only. `site` exercises the deployed Wasm exports including replay copies. `ui` runs the actual app, DOM and worker in a same-origin iframe, with eight synthetic arrow-key events 225 ms apart. Wall-clock events can land on different ticks. Compare exact verdicts on the fixed release and replay, not on independently timed UI runs.
- The site limits crowds to 512 total buttons and keeps the interactive HTML button on Wasm. The scalable rendering tests run homogeneous groups outside that UI cap. They use the same sprite and Canvas 2D culling rule or the instanced GPU shader with interpolation fraction 1. Each requested frame advances exactly two or four ticks. A 60 Hz test on a 120 Hz clock uses every other callback. A slow test falls behind instead of skipping work. Safari receives no artificial 120 Hz timestamps.
- `frames` measures three randomized traces per group after five warmup frames, each with 0.65 seconds' worth of target intervals. `sustained` adds three longer 360-interval traces on 120 Hz clocks for an empty page, a simulated SIMD button and larger GPU+ crowds, with the stock GPU repeated at 2,048 and 4,096. A smooth result requires at most 1% estimated misses, at least 97% of target FPS in each trace and a pooled p95 gap at most 1.25 periods. The miss estimate sums max(0, round(gap / period) − 1). Frame timestamps indicate callback delivery. CPU canvas work ends at draw submission. GPU completion uses an asynchronous queue fence. Neither indicates physical presentation.
- `power` runs maximum-throughput combined blocks of 512, 32 or 4 intervals for 1, 256 or 4,096 bodies respectively. Each five-second window discards the first 1.5 seconds. Browser process CPU is in units of one logical core (100% per core), RSS sums process resident sizes and can double count shared pages. The Safari selection includes WebKit helpers. IORegistry GPU counters and macmon readings cover the entire system. Energy in µJ is estimated whole-chip watts divided by completed decisions per second times one million. This includes four steps per decision, other apps, OS and sampling overhead. No idle subtraction or battery-life projection is made. Stale battery load counters are retained only as diagnostics.

## Timing and validation

The same model and declared block lengths are used across backends within each comparison. A fixed shuffle seed of 4891 controls task order. Each browser compute workload has a discarded warmup round and eleven measured rounds with reset state. The tuning stage has seven measured rounds. A separate 15-round GPU confirmation uses the full mask sweep and 32 decision intervals at 4,096 worlds. Native Rust uses three separately launched processes per case, each with a discarded warmup and three measured blocks, or one for full sweeps. Native code is a single-threaded ARM64 release reference without a browser renderer.

Batched time includes command encoding, submission and a GPU queue completion fence per block. Divide by iterations for amortized latency. Short, serialized blocks wait for every GPU operation. Synchronous CPU timings use matching short trajectories and repeat small blocks for timer resolution, with resets outside the timed intervals. No transfer back to JS is required for ordinary GPU playback. Overheads separately measure idle fences, a no-op dispatch, an actual dispatch, 120-byte readback and two concurrent readbacks.

The tables use median elapsed time across reset runs. The p95 and p99 of compute results describe block averages. With 11 samples both are the observed maximum. Frame and input tails use individual intervals. Confidence intervals are percentile bootstrap estimates for the median over whole trials using 2,000 seeded resamples. Short series are descriptive. Native blocks within one process can be correlated. Raw JSONL is the source of truth. The first tested crossover is a workload on this grid and can have overlapping intervals with its competitor.

The benchmark checks direct outputs at 4,096 starts, short trajectories and all 256 settlement ticks. It compares every GPU candidate with the original FP32 pipeline independently of CPU differences. The integration check compares two actual production bundles at each of four starting phases with uneven frame sizes and compares all 56 packet words for 1,200 live Wasm ticks. These are development inputs. No sealed evaluation is invoked.

## Output map

| File | Interpretation |
| --- | --- |
| `machine.json` | Hardware, versions, binary digests and power source. Its `implementation` commit is published as `af8a622` |
| `summary.json` | Nested distributions, parity deltas, clocks, overheads and validation flags |
| `compute.csv` | Block and per-operation latency, confidence limits, aggregate decisions, physics steps and simulated seconds per wall second |
| `fastest.csv` | Lowest median by browser, operation, count and synchronization policy, including the native reference |
| `app.csv` | Exact website-binary tests and instrumented interactions |
| `frames.csv` and `sustained.csv` | Callback gaps, FPS, estimated misses, submission work, GPU completion and smoothness |
| `energy.csv` | CPU and GPU load, resident memory, chip watts, energy per decision and long-run throughput |
| `*-*.jsonl` | Raw records by browser and stage, with each timed block, all intervals, adapter features and reference checks |

The site's embedded source download excludes this folder and the engineering report. The normal and optimized runtime sources remain in that download.
