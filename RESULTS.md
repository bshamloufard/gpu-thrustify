# What the pilot actually did

The 60 Hz GRU completed **766 of 768 validation holds**. It started centered, reached 0.00758 CSS px peak drift in 60 seconds and passed 30/30 development openings. Validation informed checkpoint selection. The independent 12,000-trial final benchmark has never been run.

## Matched results

| Family | Development | Validation | Validation 95% Wilson | Median / p95 seconds | Gains / regressions |
| --- | ---: | ---: | ---: | ---: | ---: |
| Throw | 63/64 | 128/128 | 97.1–100% | 2.12 / 2.95 | 0 / 0 |
| Resize | 64/64 | 128/128 | 97.1–100% | 1.91 / 2.86 | 0 / 0 |
| Gravity | 64/64 | 128/128 | 97.1–100% | 1.17 / 1.24 | 0 / 0 |
| One jet lost | 64/64 | 128/128 | 97.1–100% | 1.15 / 1.19 | 0 / 0 |
| Payload | 64/64 | 128/128 | 97.1–100% | 1.02 / 1.04 | 0 / 0 |
| Mixed | 62/64 | 126/128 | 94.5–99.6% | 2.04 / 3.39 | 7 / 1 |

Settling time includes the full hold and is conditional on success. Paired changes use the prior 60 Hz export on the same validation cases. The two timeouts were both mixed. A 5% corner load, reversed gravity, a large resize and a nozzle failure left [case 12](evidence/validation/mixed-012.json.gz) with only 163 consecutive eligible intervals. [Case 53](evidence/validation/mixed-053.json.gz) reached 180 after a 25% corner load and jet cut. Both fell short of 240. No invalid trials were removed. One development throw and one mixture regressed while six mixtures improved.

[Development](evidence/development/report.md) and [validation](evidence/validation/report.md) include the per-family errors, timeouts, drift, overshoot, chatter and compute. Each directory includes ordered raw cases and outcomes for both pilots, summary hashes and the selected model's failure tapes. Wilson intervals are descriptive. These small samples cannot establish the release targets.

On the [same validation cases](evidence/reference/report.md), the informed reference solved 763/768. The blind pilot solved 762/763 of those, including 126/127 mixed cases. It also passed three throws and a resize that the reference missed. Both missed mixed case 12. Only the pilot missed case 53. This comparison uses identical starting conditions and disturbances. The two controllers can reach different states before the last disturbance.

## How the controller changed

1. The initial [baseline](evidence/report.md) measured 0/514 holds without thrust and 514/514 for the bounded allocator with known physics. Zeroing the allocator caused 100/100 regressions on the fault-and-load subset.
2. From scratch, synthetic nominal force and torque fitting produced a pilot with 64/64 throws but 0/100 surprise cuts, 20/30 openings and 0.989 px drift. Training-only acceleration targets never enter live inference. The main pilot never uses the reference allocator as a teacher or fallback.
3. Short differentiable free-flight segments with randomized dynamics raised surprise recovery to 100/100. At the matched 360-update checkpoint, warming memory at a forcibly fixed observation gave 0.168 and 0.267 px peak drift at 120 and 60 Hz. Exporting the same weights with the state from free flight reduced those to 0.013 and 0.017 px. This changes only the initial pilot state.
4. Each cadence received 36,864,000 differentiable physics steps followed by 1,048,576 shared Rust steps with recurrent PPO and a privileged critic. That is 157,969 simulated seconds per cadence, rounded. The 60 Hz pilot passed 748/768 validation cases versus 742/768 at 120 Hz, with ten gains and four regressions. Its native run took 1.05 s versus 2.13 s. [Matched cadence report](evidence/cadence/report.md).
5. Further 60 Hz work broadened initial states, trained the network to push away from walls when inverted and then penalized slow approaches. Eleven of the sixteen broad-run misses had ended nearly upside down and one sideways. The wall objective and PPO recovered all validation throws. Adding the approach objective followed by the same PPO schedule improved mixtures from 120/128 to 126/128. Selection required idle, opening and surprise gates, then preferred more validation holds. This is an engineering selection from a sequence of experiments, without a causal claim about any single change.

The selected path used 25,669,632 simulated decisions over 102,678,528 physics intervals, 4,608,000 synthetic warmup decisions and 1,689,600 auxiliary wall samples. Its seven logged stages took 303 seconds combined, excluding compilation, imports, external evaluation and other candidates. The first run used a single CPU thread for each training process. Some experiments overlapped. PPO used 512 worlds, four passes, 0.2 clipping, 0.5 gradient clipping, learning rates of 0.00003 for the pretrained actor and 0.001 for the critic, and time-adjusted discount, trace decay and correlated Gaussian exploration. The critic is discarded at export.

[First runs](evidence/training) and [clean retraining](evidence/reproduction) include seeds, losses, elapsed time and decisions. Early logs identify the then-current Git parent during implementation. The complete reproduction from clean revision 141f690 yielded identical bytes and the same hash for every development trace combined. The pilot SHA-256 is `bb56a1a6ead39089f3a37a13e27734c1ee46f2fb86392e0f12ac72312675e163`. No paid service, instance, CI or storage was used.

## Independent research

- **Architectures.** A separate [short comparison](evidence/ablation.json) ran all 514 development cases for each of three seeds per model. Standard holds out of 384 were 365/343/357 for GRU32, 336/343/324 for the parameter-matched feedforward network, 324/308/330 for a fully informed GRU and 232/222/215 for GRU8. All three short GRU32 runs failed the 0.1 px startup criterion. The comparison used much shorter optimization, zero initial state, and no PPO. It cannot estimate variation in the final deployment recipe.
- **Memory.** In 32 matched histories per gravity sign, own, sham and swapped memories all recovered, 64/64 each. Sham outcomes matched exactly. Swapping increased mean peak drift from 0.155 to 0.239 px downward and 0.323 to 0.535 px upward. This intervention supports sensitivity to history. It does not establish fault identification.
- **Compact pilot.** The [8-unit challenger](evidence/tiny.json) was distilled from the incumbent. Its executable module, initialization, decoding and 672 int8 parameters occupy 1,331 raw and 1,016 gzip-9 bytes with zero timestamp. It passed 324/384 standard development cases, 67/100 surprise cuts and 30/30 openings. It meets the byte limit only. No 1 KiB recovery claim.
- **Opponent.** A [learned distribution](evidence/opponent.json) over three legal timed moves delayed mean pilot completion from 1.407 s for uniform attacks to 1.652 s on fresh attacks. All 256/256 trials in each arm recovered. The largest verified challenge took 574 ticks. No claim of a successful defeat. The initial discarded opponent run counted 894,652 calls, the frozen one 895,380 including reference checks.
- **Unrestricted damage.** Across the 256 distinct mask and 40% load cases, 35 recovered, 39 more had a legal reference rescue, 48 had insufficient lift by the one-second momentum bound, and 134 remain unresolved. The reference succeeded on 74 cases. The pilot recovered on 35/74 of that subset. A failed search never proves impossibility.
- **Original withheld projectile (mass 0.18).** The frozen pilot and reference both passed 96/96 actual impacts. Direct, glancing and banked hits each passed 32/32, with median completion times of 1.54, 1.59 and 1.51 seconds. The 32 intentional misses remain separate. Each comparison began on the first decision boundary after contact. No ball trials informed training or selection.

[Raw audit rows](evidence/audit.jsonl.gz) retain the control histories, release states, normalized inputs for memory swaps, contact data for shots and certificates for stress cases.

## Slingshot power

The live slingshot uses a ball with mass 1.5 times the unloaded button mass. The speed limit remains 12 widths/s. Replay event 9 identifies these shots. Event 7 and the original withheld trials retain the 0.18 mass.

In the [Wasm comparison](tests/power.mjs), the pilot hovers for 240 ticks in a 1280 × 720 viewport. Each horizontal shot starts 360 CSS px left of center. The test tracks the center’s maximum displacement over six seconds from launch. At full power the new shot reaches the opposite wall. The neural pilot controls the button throughout.

| Pull | Peak displacement (CSS px) |
| --- | ---: |
| Original full power | 48.47 |
| 25% | 46.89 |
| 50% | 187.61 |
| 75% | 404.54 |
| 100% | 566.06 |

Run `node tests/power.mjs` after building. These are matched single-shot measurements. Angle, payload, available space and the motion at contact affect the result.

## Browser checks

- [Native and Wasm](evidence/wasm.json) both matched PyTorch to 0.000000716 maximum throttle error on 10,000 common packets. Native and Wasm agreed on all 514 development verdicts and completion ticks.
- [WebGPU](evidence/gpu.json) on Chromium SwiftShader passed 10,000 decisions and 10,000 non-contact steps, with maximum errors of 0.000000835 throttle and 0.000000341 widths. On 48 development throws without grab events, verdicts and completion ticks agreed exactly. These are software adapter results.
- Browser integration covers delayed startup, midair capture, repeated landings, keyboard and emulated touch, cancellation, reduced motion, damaged jets, free load placement, copies, experiments, and identical mask outcomes on replay at a different viewport.

### Frame timing

Headless Linux Chromium 156 offered a median 16.7 ms callback interval, approximately 59.88 Hz. Each row uses 60 seconds at 1366 × 768, DPR 1, with the same timed keyboard sequence. The main button ran Wasm. The crowd used Wasm and Canvas. Each copy retained its own simulation. Redundant rasterization was skipped when all corners differed from the preceding drawn copy by less than 0.125 CSS px. The workload starts with scattered copies that converge on the target. The input sequence acts on the original.

| Pass | Worlds | Callback Hz | Missed | Frame p95 ms | Work p95 ms | Pose age p95 ms | Input to DOM p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Optimized | 1 | 59.82 | 0.31% | 16.7 | 0.5 | 7.27 | 15.4 |
| Optimized | 256 | 59.64 | 0.61% | 16.8 | 2.7 | 9.07 | 14.3 |
| Optimized | 512 | 58.54 | 2.44% | 16.8 | 7.8 | 17.47 | 24.8 |
| Repeat | 1 | 59.35 | 1.08% | 16.8 | 0.5 | 7.87 | 12.3 |
| Repeat | 256 | 57.09 | 4.86% | 16.8 | 2.9 | 10.17 | 14.8 |
| Repeat | 512 | 58.07 | 3.22% | 16.8 | 4.9 | 12.27 | 26.3 |

[Reports and traces](evidence/timing) include the slower pre-optimization run, sample counts, p99s and build hashes. The optimized and repeat passes were taken during development on a shared CPU, with other work running. They are not three isolated acceptance runs. Pose age is estimated at DOM write from callback time, simulation backlog and display interpolation. Physical display latency is unmeasured.

**Release remains open.** The missed-refresh requirement was inconsistent. No physical phone, Safari or X session, Android, M1 Pro, Windows GPU, hardware WebGPU, 120/144 Hz display, thermal run or high-speed camera was available. Direct browser WebGPU versus Rust wgpu and worker hosting have not been benchmarked. The single HTML button uses Wasm. WebGPU serves crowds and the optional parallel animation. A separate Wasm worker verifies challenge results. The ball targets the primary button in the site. Other copies are independent background worlds. The projectile solver sweeps a moving rectangle and applies a hit impulse at the completed tick before the next observation. The live page uses a 5 px foot, without a 4/5/6 px device comparison.

Verified rescues currently use the bounded full-information feedback allocator. Harder search and an informed learned rescue fallback remain future experiments. The adversary has no response-trained follow-up. The release sampler implements the predeclared family counts, timing band and cut-before-load order. Its allocation and rejection checks passed. The final seed has never been supplied and no final cases have been generated or scored.
