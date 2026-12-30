# Thrustify on an M1 Pro

**Keep the interactive HTML button and the authoritative verifier on packed SIMD Wasm. Use FP32 WebGPU for large visual crowds and the 256-mask animation.** Select by task and workload when a flight starts. Keep a Canvas fallback and avoid changing backends mid-flight. A GPU copy of a single button introduces a completion or readback dependency for a few microseconds of computation.

[All workload winners](bench/results/winners.md) · [CPU/GPU curves](bench/results/combined.svg) · [Frame pacing](bench/results/pacing.svg) · [Data](bench/results/summary.json) · [Reproduce](bench/README.md)

## What improved

The comparison uses the deployed [site](https://b3n.ai/thrustify) binaries locally. Its model, source archive, worker, client JS, CSS and WGSL matched the checked-out source or build. The compiled Wasm differed, so this comparison uses the downloaded Wasm directly. The local branch `local/m1-pro-bench` enables the optional implementation with `THRUSTIFY_FAST=1 npm run build`. No UI or control-rate change is required.

| Median | Chrome deployed → optimized | Safari deployed → optimized |
|---|---:|---:|
| One live decision and four ticks | 2.622 → 1.654 µs (1.59×) | 2.470 → 1.622 µs (1.52×) |
| All 256 authoritative trials with replay copies | 383.1 → 309.6 ms (1.24×) | 373.8 → 308.0 ms (1.21×) |
| UI request through completion of worker results | 442.0 → 364.6 ms | 443.5 → 371.2 ms |
| Interactive animation callbacks/s | 115.86 → 116.29 | 60.08 → 60.13 |
| Synthetic key to DOM update | 4.79 → 4.37 ms | 8.54 → 7.62 ms |

The single-button speedup saves about one microsecond per control interval. The frame-rate difference is inconclusive. The clearest user-visible benefit is the shorter wait for verification. No external sensor measured physical input latency or display scanout. Worker runs include actual DOM creation and independently timed throws, which can land on different ticks. Fixed initial conditions are used for the binary and correctness comparisons.

## Where the GPU wins

Each entry is the first tested count at which the optimized GPU median beat packed SIMD. Counts double from 1 to 4,096. The transition can lie between two measurements. A narrow win, especially at the first crossing, is not a universal switching threshold.

| Operation | Chrome batched | Safari batched | Chrome waiting each time | Safari waiting each time |
|---|---:|---:|---:|---:|
| [GRU inference](bench/results/inference.svg) | 8 | 32 | 512 | 512 |
| [Physics alone](bench/results/physics.svg) | 32 | 64 | None | None |
| [Decision and four ticks](bench/results/combined.svg) | 16 | 32 | 256 | 512 |

In Chrome at 256 buttons, a batched decision interval cost 745 µs on stock Wasm, 513 µs on SIMD, 120 µs on stock GPU and 57 µs on the optimized GPU. In matched short blocks, the optimized GPU took 442 µs including a wait after each interval, versus 505 µs on SIMD. Safari measured 716, 498, 177 and 123 µs respectively, with 588 µs on serialized GPU and 483 µs on short-block SIMD. The GPU does additional score and observation work in the crowd path. Physics-only long blocks can reach sustained wall contact. Compare backends within a row.

For a single recurrent decision in the short-block test, SIMD took 1.66 µs in Chrome and 1.60 µs in Safari, versus 429 and 448 µs on GPU+ waiting for each result. Median empty dispatch through completion was 315 µs in Chrome and 330 µs in Safari. A 120-byte copy through mapping took 345 and 340 µs. Two overlapping reads took 430 and 380 µs total. Chrome reported about 10 µs for decision submission and 353 µs through completion. Safari often rounded submission to zero at its timer resolution. No timings use submission alone as GPU execution time.

At 4,096 buttons in the batched combined test, optimized GPU sustained 11.18 million decisions/s in Chrome and 6.55 million in Safari. That represents 186,394 and 109,227 simulated button-seconds per wall second. Single-threaded native Rust reached 0.60 million decisions/s. These rates describe compute without rendering. The [per-workload CSV](bench/results/compute.csv) includes latency percentiles, confidence intervals, throughput and the longer confirmation runs.

## The 256 jet failures

A full five-second pilot sweep across all 256 masks took **19.87 ms** in Chrome on optimized GPU (95% bootstrap interval 19.27–21.32 ms), versus 192.06 ms on SIMD. Safari took **49.90 ms** (48.96–51.06 ms) versus 193.52 ms. The stock GPU took 39.11 and 61.64 ms. Single-threaded native Rust took 165.15 ms.

The GPU supports simultaneous pilot playback. Only the CPU verifier also proves rescue trajectories and checks lift. From the fixed release at (0, 0) with velocity (2, 1), all 256 settlement ticks matched across native, Wasm and FP32 GPU, with 61 pilot recoveries (23.8%). The full verifier additionally found 30 rescues, 48 no-lift cases and 117 unresolved. That is one release, not a general success estimate.

## Frame pacing and energy

Chrome reached **118.5 callbacks/s with 4,096 GPU+ buttons** on the 120 Hz clock. The empty-page control reached 117.4. Neither met the [smoothness test](bench/README.md) in three longer runs. At 4,096 GPU+ estimated misses were 1.82%, the p95 interval was 10.62 ms and p95 GPU completion took 6.16 ms. The empty control had 0.74% misses and a 10.72 ms p95 interval. No reliable 120 FPS maximum was established. A short stock GPU run at 2,048 passed but did not repeat in the longer check. Safari supplied only a 60 Hz clock.

At the 60 Hz target, Chrome sustained 4,096 GPU+ buttons with zero estimated misses across the three short traces. Stock Wasm with Canvas reached 43.3 FPS and SIMD with Canvas reached 55.8 FPS at the same count. The scaling harness uses a 1,366 × 768 surface and independent worlds. The production UI remains capped at 512. See [long traces](bench/results/sustained.csv) and [callback intervals](bench/results/frames.csv).

**Native ARM64 used the least energy for one world, with packed SIMD leading the browser implementations. Packed and fused WebGPU led at 256 and 4,096.** The table reports median estimated whole-chip µJ per completed decision and four physics ticks under sustained load.

| Buttons | Chrome SIMD | Chrome GPU+ | Safari SIMD | Safari GPU+ | Native ARM64 |
|---:|---:|---:|---:|---:|---:|
| 1 | 22.97 | 296.76 | 24.56 | 563.86 | 20.61 |
| 256 | 20.82 | 2.36 | 21.99 | 3.87 | 19.69 |
| 4,096 | 24.22 | 1.44 | 22.68 | 2.70 | 21.05 |

At 4,096 in Chrome, GPU+ drew 21.3 W at the chip versus 16.0 W with SIMD, but finished far more work. Browser processes averaged about 24% of a CPU core on GPU+ versus 104% on SIMD. GPU utilization was about 79% and 48% respectively. Browser RSS was 2.84 and 3.09 GiB, including unrelated tabs and shared pages. GPU memory counters are system-wide.

The physical GPU was already around 50% busy during idle samples. Estimates from [macmon](https://github.com/vladkens/macmon/blob/main/readme.md) include this background work. The trials ran flat out, without rendering. They do not establish per-app watts, battery life or energy per frame at a fixed interactive rate.

## Changes and checks

- The baseline already fused GRU gates into WGSL vectors, kept simulation state and model weights resident, and batched dispatches. The CPU change packs eight adjacent output rows and preserves accumulation order. Enabling SIMD alone had little effect. At 256 worlds in Chrome, stock inference took 668 µs, layout alone 587 µs and layout with SIMD 437 µs in the tuning run.
- GPU gate weights are transposed once. Physics runs in pairs or groups of four only when no decision boundary intervenes. Every contact, score sample and interpolation pose remains. A wider 64-lane physics group was inconsistent across browsers. The default build stays available. In a separate 15-round confirmation at 256 masks, transposition alone took 26.9 ms in Chrome and 57.8 ms in Safari. Adding fusion reduced these to 20.1 and 49.9 ms. Some shorter Safari tuning blocks favored packing alone.
- The Wasm candidate matched the scalar model and replay exactly. The optimized GPU matched the original FP32 GPU. CPU and GPU can follow different trajectories. Across 4,096 one-step inference packets the maximum request difference was about 5.4 × 10⁻⁷. After five seconds the maximum difference in a pose or velocity component was 43.34 in simulation units. Never substitute a GPU trajectory for the authoritative replay. FP16 storage changed settling times for masks 19, 129, 141, 196, 200 and 204 despite the same number of successes. It was rejected.

## Machine and evidence

MacBookPro18,1, Apple M1 Pro, 8 performance and 2 efficiency CPU cores, 16 GPU cores, 16 GB unified memory, 3,456 × 2,234 internal display, AC power. macOS 27.2.1 (26B131), Chrome 159.0.8154.113, Safari 27.2, Rust 1.90.0 ARM64. Base commit `4bdc460f48dd545609360da8be50797f49dbfe35`, model SHA-256 prefix `bb56a1a6ead39089`. Only one physical GPU was present. Both browsers reported vendor Apple and fallback false. Chrome reported metal-3 and ANGLE Metal Renderer Apple M1 Pro. Safari reported Apple GPU. [Apple describes WebKit's Metal execution path](https://developer.apple.com/videos/play/wwdc2025/236/). Device utilization was observed through macOS AGX counters. Software, emulated and unidentified adapters fail the suite.

Two early Safari launches stalled before recording any results. A fresh Safari instance ran successfully. The first Safari telemetry session lacked high-frequency power samples for its opening blocks, so it was retained separately and repeated in full. The [method and controls](bench/README.md) cover seeds, warmups, randomization, confidence intervals and limits. [Compute samples](bench/results/compute.csv), [frame statistics](bench/results/frames.csv), [energy measurements](bench/results/energy.csv) and [raw traces](bench/results/raw.zip) preserve the individual comparisons. No sealed evaluation was used.

[Apple's guidance on shared memory and batching](https://developer.apple.com/videos/play/tech-talks/10580/), the [WebGPU completion contract](https://www.w3.org/TR/webgpu/#dom-gpuqueue-onsubmittedworkdone), [Rust's Wasm SIMD support](https://doc.rust-lang.org/core/arch/wasm32/), [GRU equations](https://github.com/pytorch/pytorch/blob/main/torch/nn/modules/rnn.py) and [recurrent weight reuse research](https://proceedings.mlr.press/v48/diamos16.html) informed the experiments. All reported performance comes from this Mac.
