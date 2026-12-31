# Can a pilot fit under 1,000 bytes?

**Yes.** [Micro](models/micro.mjs) fits the network, weights and inference code into 932 raw bytes of JavaScript. It recovered **765 of 768** validation flights. [Mirror](models/mirror.bin) spends 904 bytes on a recurrent model, uses a [separate decoder and runtime](training/mirror.mjs) and recovered **767 of 768**. The full 20,036-byte model recovered **766 of 768**. All three passed the one-minute idle test.

**99.999% remains unproved.** Both new pilots missed real flights. The 12,000-case final benchmark is still sealed. Even a perfect run of 12,000 independent, representative trials would give a one-sided 95% lower bound of about 99.975%. Under that idealized sampling assumption, zero failures in at least 299,572 trials would be needed for a 99.999% lower bound, from `ceil(log(0.05) / log(0.99999))`. Our fixed, stratified suites serve a different purpose. They expose failures and allow exact paired comparisons.

## What the pilots did

| Pilot | Raw bytes | Gzip bytes | 60 s peak drift, px | Standard dev | Validation | Validation median / p95, s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original Tiny, executable | 1,331 | 1,016 | 0.07324 | 324/384 | 664/768 (86.46%) | 1.40 / 3.86 |
| Full GRU, model | 20,036 | 18,715 | 0.00758 | 381/384 | 766/768 (99.74%) | 1.24 / 2.82 |
| Micro, executable | 932 | 730 | 0.07859 | 384/384 | 765/768 (99.61%) | 1.27 / 3.30 |
| Mirror GRU, model | 904 | 872 | 0.06143 | 384/384 | 767/768 (99.87%) | 1.34 / 2.84 |

Raw size counts the exact artifact on disk. Gzip uses level 9 and mtime zero. Mirror's readable JS inference file adds 3,078 raw bytes. No size includes physics, a JS engine, the application, or working memory. Each shared network runs twice per decision. The validation harness took 3.49 s for Micro, 8.83 s for Mirror, 1.54 s for the full pilot and 6.46 s for Tiny, including Node startup, simulation and writing traces. These single timings include host load. They do not measure browser latency or GPU performance.

| Validation family | Original Tiny | Full | Micro | Mirror |
| --- | ---: | ---: | ---: | ---: |
| Throw | 114/128 | 128/128 | 128/128 | 128/128 |
| Resize | 128/128 | 128/128 | 128/128 | 128/128 |
| Gravity | 128/128 | 128/128 | 128/128 | 128/128 |
| One lost jet | 112/128 | 128/128 | 128/128 | 128/128 |
| Payload | 116/128 | 128/128 | 128/128 | 128/128 |
| Mixed | 66/128 | 126/128 | 125/128 | 127/128 |

The last two columns were frozen at `f6c4849` before their first validation run. This validation set was used historically to select the full pilot. Development informed the new checkpoints. All four pilots used the same WebAssembly build and identical cases. Native Rust and Wasm differed slightly in 3 of 514 development inputs, so the evaluator rejected a preliminary cross-engine comparison.

- **Mirror** gained 103 flights and lost none [against Tiny](evidence/micro/validation/mirror-vs-tiny.md). It gained two and lost one [against the full model](evidence/micro/validation/mirror-vs-pilot.md). The [timeout](evidence/micro/validation/mirror-mixed-082.json.gz) reached 215 of 240 consecutive intervals. At the deadline it was 0.090 px from center. A good last frame earns no partial credit.
- **Micro** gained 102 flights and lost one [against Tiny](evidence/micro/validation/micro-vs-tiny.md). It gained two and lost three [against the full model](evidence/micro/validation/micro-vs-pilot.md). All three misses combined a 25% payload, reversed gravity and damage. Two ended within 0.2 px while still moving over 3 px/s. The third was still recovering.
- The reports give descriptive 95% Wilson intervals per family. For mixtures, Mirror got 95.7–99.9% and Micro got 93.3–99.2%. The one-flight lead on validation is too small to establish superiority. Timings count the full one-second hold among successful episodes. Failures remain in denominators and continuous metrics.

## A harder check

The original mixed generator ties several factors to the same index. I added a separate [factorial diagnostic](src/suite/factorial.rs) after both pilots were frozen. It crosses eight failed jets, four payload masses, six mounting positions, both gravity choices, and resize present or absent. Each of the 768 combinations gets an early and a late fault with distinct seeded releases. This is a deliberate challenge distribution. Its results stay separate from the standard suites.

| Diagnostic | Tiny | Full | Micro | Mirror |
| --- | ---: | ---: | ---: | ---: |
| [Surprise cuts](evidence/micro/dev/summary.json) | 67/100 | 100/100 | 100/100 | 100/100 |
| [Power restored](evidence/micro/dev/summary.json) | 30/30 | 30/30 | 30/30 | 30/30 |
| [Factorial mixtures](evidence/micro/factorial/summary.json) | 752/1,536 | 1,503/1,536 | 1,457/1,536 | 1,500/1,536 |
| [40% payload and all damage masks](evidence/micro/stress/summary.json) | 12/256 | 35/256 | 21/256 | 42/256 |

Mirror gained 22 and lost 25 against the full pilot on the factorial check. Gravity reversed in 27 of its 36 misses. Nine ended more than 90° from upright. Micro missed 79, including 46 with a 25% payload. In 28 misses it finished within a pixel while moving too quickly. For the next training cycle I would target contact recovery for Mirror and near-hover oscillation for Micro, then use fresh independent cases for confirmation. Some unrestricted masks remove all control authority. None of the tests here measures ball impacts.

## What changed in training

Both pilots get the same 15 inputs as the existing neural pilot. Seven features describe visible motion relative to the target and eight carry the last command. No controller sees gravity, wall positions, damage, payload, or a hand controller. Each acts at 60 Hz, with four 240 Hz physics intervals per decision.

1. **Exploit left-right symmetry.** Reflect horizontal error and velocity, sine, spin and the jet pairs of the last command. Run the same network on both views. Swap the mirrored output pairs back and average the logits before applying the bounded throttle function. In a single-seed exploratory comparison at 600 updates, the 10-unit GRU went from 360/384 without reflection to 375/384 with it. This comparison used the same evaluation cases and training budget. Drawing two memory states changes the training random stream.
2. **Spend the bytes differently.** Mirror uses a shared 10-unit GRU with two independent state vectors. Its six-byte header describes format, version, cadence, width and scale. The remaining 898 bytes store signed coefficients divided by 48, in PyTorch GRUCell and linear layer order. Micro has 22 tanh units and 536 coefficients. Its only memory is the previous command vector. Integer coefficients from −46 to 46 map to printable ASCII at offset 79 and decode at scale 16. The [source template](training/compact/micro-runtime.js.in) produces the compact module.
3. **Train through physics.** Seed 17 starts with 1,500 synthetic inverse-dynamics updates. Then 256 worlds run 20-decision segments with random initial motion, gravity, faults and loads. Gradients pass through free flight. Late training rounds weights on the forward pass with straight-through gradients. A separate inverted-pose objective rewards thrust away from a wall and corrective torque. It supplies no actions during evaluation. The selected Mirror path spans 1,350 base and 750 refinement updates, or 43,008,000 simulated intervals. Micro spans 1,800 and 600, or 49,152,000. Counts exclude warmup, auxiliary examples, evaluation and search.
4. **Calibrate the discrete model.** Micro passed development flights but drifted 0.1233 px in one minute before calibration. During export we compare the unchanged vector and each possible single-coordinate ±1 step on two seconds of nominal hover. One coefficient went up by one unit. The actual JS then drifted 0.07859 px in 60 seconds. A longer 900-update calibrated refinement passed 383/384, so the 600-update version stayed frozen.

### Did group-relative optimization help?

I compared two short fine-tunes of the same unrounded Mirror checkpoint. Both use 12 updates of 256 worlds × 64 decisions, four optimization passes, 0.2 clipping, 0.00003 learning rate, identical exploration noise and matched scenarios per seed. PPO uses a privileged training critic. The critic-free variant normalizes discounted returns across worlds at each decision, following the main idea of GR²PO. These are short full-precision refinements followed by int8 export. The experiment tests this update rule on Thrustify with a fixed, short training budget.

| Seed | PPO dev | Group-relative dev | Coefficients changed, PPO / relative |
| --- | ---: | ---: | ---: |
| 41 | 383/384 | 383/384 | 27 / 24 |
| 43 | 383/384 | 383/384 | 27 / 23 |
| 47 | 383/384 | 383/384 | 14 / 18 |

All six passed idle and both diagnostic sets. All six lost the same development mixture, number 54, which the base checkpoint held by interval 1,048. Both methods tied below the frozen result. No fine-tuned variant went to validation. This near-ceiling comparison can reveal regressions but cannot show an increase above 384/384. See the [paired results](evidence/micro/returns.json).

### Research behind the experiments

Exa and Parallel searches covered work available through December 29, 2026. These sources motivated experiments. Thrustify's numbers above come from local runs.

- [D’Elia et al., December 29 preprint](https://arxiv.org/abs/2612.46728v1) and [Reflex](https://arxiv.org/abs/2605.23415) discuss equivariance and reflection in control. The button has a direct physical reflection symmetry, so we can share the actor without adding an estimator.
- [Kresse and Lampert, L4DC 2026](https://proceedings.mlr.press/v331/kresse26a.html) study bit-width sensitivity in continuous controllers. Here we quantize parameters and preserve floating-point observations and state.
- [VisFly-Lab](https://arxiv.org/abs/2603.21123) studies differentiable flight control. [Micro Neural Policies](https://arxiv.org/abs/2610.08541) explores small policies and simulation-based search. Our local discrete search only calibrates hover.
- [Wang et al., GR²PO](https://arxiv.org/abs/2609.19850) use discounted returns for delayed action effects in dense continuous control. Removing the training critic by itself saves zero inference bytes because PPO already discards it at export.

## Reproduce

Scoring the saved pilots requires Python, Node and the pinned Rust toolchain. From the repository root, this single command builds the verifier, compares all four saved artifacts, writes outcomes and paired reports, and replays every failure in the scoring engine. Each run requires a fresh output directory.

```sh
python training/measure_micro.py --split validation --out runs/micro-validation
```

Other public choices are `dev`, `factorial` and `stress`. The [validation summary](evidence/micro/validation/summary.json) gives artifact and command-trace hashes, code revision, runtime versions, timings and family metrics. The [validation folder](evidence/micro/validation) includes per-flight data and all four new-model failure tapes. Verify a tape after building the bridge with the command above.

```sh
node training/tiny-host.mjs runs/micro-validation/measure.wasm --verify evidence/micro/validation/mirror-mixed-082.json.gz
```

For retraining, install the [CPU dependencies](README.md#training-and-tests) first. On the recorded Linux CPU, PyTorch 2.9.1+cpu, NumPy 2.3.5 and seed 17 reproduced both files byte for byte. The [Micro](evidence/micro/micro.jsonl) and [Mirror](evidence/micro/mirror.jsonl) runs used one thread each and overlapped. Different math libraries or CPUs can change rounding.

```sh
python training/micro.py micro --out runs/micro
python training/micro.py mirror --out runs/mirror
cmp runs/micro/micro.mjs models/micro.mjs
cmp runs/mirror/mirror.bin models/mirror.bin
python tests/micro.py
python training/compare_returns.py --checkpoint runs/mirror/refined.pt --out runs/returns
```

The parity test passes 1,024 successive frames through JavaScript and PyTorch, checks reflection and bounds, and rejects malformed headers. Maximum command errors were 3.58 × 10⁻⁷ for Micro and 5.36 × 10⁻⁷ for Mirror. All four development command-trace hashes repeated exactly. The website still runs the original pilots.

### Run Micro locally

```js
import createPilot, { hz } from "./models/micro.mjs";

const pilot = createPilot();
const lastCommand = new Float32Array(8);
function decide(x, y, vx, vy, angle, spin) {
  lastCommand.set(pilot([x, y, vx, vy, angle, spin], lastCommand));
  return lastCommand.slice();
}
```

Use one instance per body. Start with a zero `lastCommand` and call once per decision at `hz`. Positions are in button widths from center with y up, velocities in widths per second, angles in radians and spin in radians per second. For Mirror, pass the model as a Uint8Array to `decode` from the separate runtime, then use the returned factory and cadence the same way.
