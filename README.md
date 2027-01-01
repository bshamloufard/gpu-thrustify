# Thrustify

I trained a neural network to center a div.

Cut power, let the button fall, then turn it on again. Flick it across the screen or pull back on empty space to shoot a ball. Open **Break it** in the corner at any time. The button is a real HTML element. Its pilot, physics, replays and verification all run on the device.

[Sub-kilobyte pilots](MICRO.md) · Two research models, held-out scores, and a three-seed optimizer comparison.

## Start here

With rustup, Node 24 and Python 3.12 installed, run these commands at the repository root.

| Task | Command |
| --- | --- |
| Play on [localhost](http://localhost:3000/) | `npm ci && npm start` |
| Build static assets and a standalone HTML copy | `npm run build` |
| Film the loop that [b3n.ai/thrustify](https://b3n.ai/thrustify) shows in link previews | `python preview/render.py` with Playwright, ffmpeg and a GPU |
| Compare the pilot with its predecessor on development cases | `python evaluate.py --candidate models/pilot.bin --incumbent models/incumbent.bin --split dev` |
| Verify a real failure | `python evaluate.py --verify evidence/development/throw-052.json.gz` |
| Train the selected pilot from scratch | `bash training/reproduce.sh` after installing the CPU dependencies below |

### Play

- **Throw the button.** Drag through the release for momentum. Grab a corner to spin it. Hold still before letting go for a gentler drop. The spring moves the body during the drag. A fast release applies a bounded impulse at the grip using recent pointer velocity. Both the grip and release are recorded for replay.
- **Shoot a ball.** Pull back anywhere on empty space, farther for more power. The page is a sheet of squares. They follow your hand to the side you pull to, trail the ball and burst out of the spot it hits. The handle stops after a quarter of the shorter viewport dimension, limited to 80–120 CSS px. Move back to the launch point to cancel. The dots predict the flight, including a wall bounce. A hollow circle marks a predicted hit. A click without a pull shows how it is done.
- **Break it.** The panel shows the button up close. Press a jet to blow it off and its outline to repair it. Press the hull to make it heavier there. A tap adds 10%, and holding on goes up to 40%. The weight is part of the hull: squares that crowd around that point, with the area of its mass. Drag it along the hull to move it. Tap it or drag it off to be rid of it. What is there is solid, what is missing is an outline. A jet that goes and a weight that lands both hit the button, and the recording has the impulse. Reverse gravity with the first glyph. The second, **Surprise me**, throws the button with one broken jet and a weight at one end. Point at anything to read its name.
- **Pause.** Space stops time on every page, and starts it again. Meanwhile you can look around, change things and set up a shot. With the panel closed, a play button in the corner starts it again too.
- **Feel it.** A phone ticks as you tap the button, blow off a jet and pull back a ball, once per quarter and when the aim locks on. Slamming the button into a wall is a hard hit. Android also vibrates when a ball strikes or the button lands. Safari on an iPhone has no vibration API, so an invisible native switch makes the ticks. Since iOS 26.5 they need a finger on the page.
- **Keyboard.** With the button focused, arrows throw it and Enter toggles power. On the hull of the panel, up and down make it heavier or lighter, left and right move the weight and Enter puts it on or takes it off. Press B to aim a ball, adjust with arrows and press Enter to shoot. R resets. Escape cancels a gesture or goes back one page.

### Race the two pilots

Open **Break it → Race a smaller AI**. The page splits and both buttons launch automatically. Drag either one away from center and release to race from a new position. A longer pull adds power up to 100%. **Throw again** picks a different start. **Replay at half speed** plays the same paths.

The full pilot, **20 KB**, has 32 recurrent memory cells. The small one, **1.3 KB**, has eight. Both get the same starting pose, off-center impulse and five-second limit in an independent arena. The brackets close during the uninterrupted second at center that finishes a run. The clocks show simulated time, including during replay. The race leaves your flight alone.

### Inspect a flight

The panel draws the simulation directly.

- **The figure** is the distance from center in CSS px.
- **The memory** next to it is the pilot at work. Its squares are the 32 recurrent values, sized by how far each is from where it has been of late, and hollow below that. They are dots once it has found its balance, with or without a weight.
- **The drawing** moves like the button. Hollow flames are commands to a cut jet.
- **The strip** covers about five simulated seconds. Distance rises above the line on a log scale, fuel burnt hangs below it and your actions are blue. Point at a moment to see where the button was.

Pause to step through a pilot decision at a time. The noninteractive copy counts are reserved for the performance benchmark via `window.setCopies`.

**Break it → Test all 256 jet failures** flies your last release again with every combination of working and broken jets, all at once. Solid ones recover and hollow ones miss. Orange marks a verified full-information recovery where the blind pilot misses. Select one to replay it, and drag anywhere on the stage to move through time. This page also saves and opens recordings, which include the model ID, and saves the timing trace. The standalone copy uses local replay files. Hosted copies can also share a fragment link.

The [pilot](models/pilot.bin) is 20,036 bytes. Training used included CPU resources and incurred **$0 in external compute charges**. There is no remote inference or provisioning code. See [measured results](RESULTS.md), [training records](evidence/training) and the [reproduction record](evidence/reproduction/summary.json). The 12,000-case final benchmark remains sealed.

## Reproduce the baseline

With rustup and Python 3.12, from the repository root run

```sh
python evaluate.py --out runs/baseline
```

This builds the locked Rust verifier, runs both controllers on the same cases and writes a Markdown report, JSON summary, per-episode JSONL and gzipped failure tapes. Use a new directory per run. The native build has no training dependencies.

The [archived results](RESULTS.md) link to the records kept in `evidence/`. Revision IDs in those records identify the original development commits. New runs record your checkout's revision and write disposable output to `runs/`.

```sh
cargo test --locked --release
python -m unittest discover -s tests
python evaluate.py --verify runs/baseline/incumbent/throw-000.json.gz
python evaluate.py --incumbent reference --candidate off
```

The last command deliberately regresses the incumbent. The verifier regenerates the exact case and physical state, consumes the entire requested command tape, checks actuator bounds and recomputes the score. A legal tape alone does not authenticate the controller. SHA-256 covers the full ordered trace before compression. Compute time includes native simulation, idle, command recording and serialization. Compare wall times on the same host.

## Flight contract v1

One width is 144 CSS px. The origin is the visible center of the viewport. Y points up. The scalar f32 simulator advances loaded mass and inertia at 240 Hz with velocity-first Euler. Gravity is ±5. Corner order is bottom left, bottom right, top left, top right, first vertical then angled. Each full jet gives 8 force units. A set mask bit disables the corresponding jet. A 5 px foot under the left corner is part of contact geometry, so the button comes to rest leaning by 2°. The page draws the foot while the AI is off. Changes preserve geometric pose and the velocity field on load exchange. Resizing preserves top-left screen coordinates, correcting wall overlap. Events at a boundary run in recorded order before observation. Power cuts immediately zero commands and freeze controller memory.

Scoring begins at the last change, including release or restoration. The deadline is interval 1,200 inclusive. Require 240 consecutive unsupported, input-free and contact-free intervals, both endpoints within 1 CSS px Euclidean error, 1° upright, 2 CSS px/s and 2°/s. Score the rectangle center and its velocity. Invalid traces fail. Report the first completion time, peak radial error during the final second, overshoot along the initial approach direction, absolute throttle variation per jet per second and final errors. Run all five seconds even after a hold. Measure idle separately from exact rest for 14,400 steps, allowing 0.1 CSS px peak drift.

## Sampling and release gates

The SplitMix64 stream is addressed by split, family and index. See [src/suite.rs](src/suite.rs) for bounds and [src/suite/open.rs](src/suite/open.rs) for events. To reproduce the frozen comparison, use the command above with `--split validation`. The fixed development set covers 64 cases per standard family plus 100 surprise cuts under a side load and 30 opening flights across ten viewport sizes. A quarter of the throw cases include grab and release. Training cannot sample benchmark records. Validation has 128 per standard family, different seeds and a later event band (104–181 instead of 24–101). Keep every case including invalid runs and timeouts. Wilson intervals describe individual families. Related trajectories and all-mask forks must not be pooled as independent evidence.

The [final sampler](src/suite/sealed.rs) reserves 2,000 fresh cases per family for throws, resize, gravity, single failures, added mass and mixtures. Each family balances ten viewports and both gravity directions. For the relevant families, assign 250 per nozzle or launch octant and 500 per load level. A quarter of throws include a grab and release. The other single disturbances begin at rest at sampled legal positions to distinguish trials with the same timing and screen. Reserve the late event band at ticks 264–359 and compound cut-before-load order. Use legal releases with speed up to 6 widths/s, spin up to 4π rad/s, full rotations and at most 25% added mass. Require ≥99% in each single family and ≥95% mixed. These are targets. Never use final results for tuning. Run unrestricted damage separately with --split stress. Keep projectile interactions outside training, selection and standard tests.

Ordinary runs cannot select the final split. Only after freezing all candidates, comparisons and code, the release evaluator takes an external JSON manifest via `--seal` in place of `--split`. It checks the clean Git revision and both model files against `revision`, `candidate_sha256` and `incumbent_sha256`. The external `seed` must be a nonzero unsigned 64-bit integer. A release run includes the reference-success subset. Its retained cases disclose the seed for reproducibility, so treat the suite as spent after opening. This is a workflow guard. No seed is bundled. Automated tests check allocations and reject manifest errors without drawing final cases.

## Training and tests

CPU setup used Linux x86-64, Python 3.12.14, PyTorch 2.9.1+cpu, NumPy 2.3.5, Rust 1.90.0 and Node 24.22.3. Training needs no cloud account.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install torch==2.9.1 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r training/requirements.txt
bash training/reproduce.sh
```

The script creates a fresh run directory, runs all stages through the selected checkpoint, compares against the bundled pilot and checks the exact bytes. Supply a new path as the first argument to repeat it. Expect some variation outside the recorded CPU and library versions. For a short smoke test, use `python training/warmup.py --out runs/smoke --updates 2`.

The training-only PyTorch mirror differentiates through free flight. The PPO batch calls the native Rust simulator over a contiguous C interface, including wall contacts. It uses the same 240 Hz steps as the verifier. Gravity, mass, offset, walls, contact, dwell and motor health enter a separate value network. The exported actor receives exactly 15 floats. Its inputs are asinh of two signed position errors scaled by 0.02 widths, asinh of two geometric velocities scaled by 0.25 widths/s, sine, cosine, asinh of spin scaled by 2 rad/s and the last command as eight unmodified throttles. See [the inference code](src/pilot.rs).

The file is little-endian f32. It contains cadence, the two PyTorch GRU matrices, their two separate bias vectors, readout matrix and bias, 32 initial memory values and the eight throttles of an initial command. Packed row order is reset, update, new. Apply reset to the recurrent candidate term including its bias. Each output is half of one plus tanh of the latent mean. The model has 4,968 learned scalars. Its initial memory and command are sampled after four seconds of its own nominal free flight. Each copy then owns its recurrent state. The solver only participates in comparisons and recovery verification.

Run browser tests with a local Chromium binary named `chromium` on PATH and Playwright 1.62.0. The GPU test requests a software adapter in a separate headless Chromium process. The timing script defaults to three 60-second runs per workload.

```sh
python -m pip install playwright==1.62.0
npm ci
npm run build
python tests/parity.py models/pilot.bin
python tests/gpu.py models/pilot.bin
python -m unittest discover -s tests/site
python tests/throw.py
node tests/power.mjs
python tests/performance.py --traces runs/traces
cargo run --locked --release --bin audit -- models/pilot.bin
```

### Research commands

- `python training/compare.py --out runs/diagnostic` trains twelve short matched controllers and runs the separate diagnostic adapter. Run after CPU setup.
- `python training/tiny.py --measure-only --out runs/tiny-check` scores the exact compressed challenger module. Omitting `--measure-only` retrains it and rewrites `web/tiny.js`.
- `cargo run --release --bin opponent -- models/pilot.bin` learns a distribution over three timed moves and checks fresh attacks against a uniform baseline.
- `cargo run --release --bin audit -- models/pilot.bin memory` runs controlled memory swaps. The same binary accepts `ball` and `destruction` on frozen artifacts.

To reproduce the original cadence comparison, start with the same nominal warmup file. For H equal to 60 and 120, run `python training/refine.py --hz H --model runs/reproduction/warm/3000.bin --out runs/base-H`, then `python training/ppo.py --model runs/base-H/1200.bin --out runs/ppo-H`. Compare both eighth exports at their own cadence. The two packaged exports are `models/cadence60.bin` and `models/cadence120.bin`. The later 60 Hz refinements start from the pre-PPO base and have their own budget.

### Implementation map

| Follow a flight | Code to read in order |
| --- | --- |
| Drag the button | [App](web/app.ts) → [carry](web/play/carry.ts) → [live flight](web/flight/live-flight.ts) → [engine](web/flight/engine.ts) → [Wasm bridge](src/browser.rs) |
| Advance one physical step | [Live flight](src/live.rs) → [flight state](src/state.rs) → [pilot](src/pilot.rs) → [physics](src/physics.rs) → [wall contacts](src/physics/contacts.rs) |
| Aim a ball | [Slingshot](web/play/slingshot.ts) → [trajectory preview](web/play/aim.ts) → [projectile collisions](src/ball.rs) |
| Race the pilots | [Race](web/race/race.ts) → [throw](web/race/thrower.ts) → [both flights](web/race/simulation.ts) → [both lanes on the stage](web/race/lane.ts) |
| Break the button | [Button up close](web/panel/closeup.ts) → its [jets](web/panel/closeup-jet.ts) and [weight](web/panel/load-control.ts) → [free flight](web/play/free-flight.ts) |
| Show the result | [Stage](web/stage/stage.ts) draws interpolated poses → [exhaust](web/stage/exhaust.ts) simulates the air and [page tiles](web/stage/page-tiles.ts) the page, both printed as squares. The [panel](web/panel/panel.ts), its [strip](web/panel/history.ts) and the [memory](web/panel/memory.ts) read the simulation directly. |
| Change the look | [Colors and type](web/base.css) → [squares, brackets and digits](web/drawing) → [springs and timing](web/animation.ts) → [panel layout](web/panel/panel.css) and [how it opens](web/panel/frame.ts) |
| Check a recording | [Recording](web/flight/recording.ts) → [verification worker](web/review/verifier.ts) → [review page](web/review/review.ts). The worker runs the [recovery check](src/recovery.rs) and [balance certificates](src/balance.rs). |
| Run parallel worlds | [WebGPU host](web/gpu/gpu-crowd.ts) → [pilot shader](web/gpu/pilot.wgsl) → [world shader](web/gpu/world.wgsl) |
| Score controllers | [CLI](evaluate.py) → [runner](evaluation/runner.py) → [native benchmark](src/bin/bench.rs) → [paired metrics](evaluation/metrics.py) → [report](evaluation/report.py) |
| Inspect the scoring contract | [Cases](src/suite.rs) → [flight records](src/flight.rs) → [scoring](src/score.rs). The [reference controller](src/reference.rs) follows the same contract. |
| Retrain the pilot | [Stages](training/reproduce.sh) → [actor](training/thrustify/pilot.py) and [dynamics](training/thrustify/dynamics.py) → [free flight](training/thrustify/flight.py) → [policy updates](training/thrustify/recurrent_ppo.py) |
| Retrain Micro and Mirror | [Training](training/micro.py) → [shared network](training/compact/policy.py) → [encoder](training/compact/encoding.py) |
| Compare the browser pilots | [Experiment](training/measure_micro.py) → [Wasm runner](training/thrustify/wasm_benchmark.py) → [browser host](training/tiny-host.mjs) |
| Edit the 1 KiB pilot | [Runtime template](training/compact/tiny-runtime.js.in) → [generator](training/compact/tiny_pilot.py) → [generated module](web/tiny.js) |

The single-line files `web/tiny.js` and `models/micro.mjs` are generated size-constrained executables. Edit their templates in [training/compact](training/compact) and use the training commands above to regenerate them.

Recordings include a version, model digest prefix, viewport, actions by tick and an optional final state. The worker rebuilds memory from reset and recomputes the verdict. It rejects incompatible models and divergent states. Imports are limited to 30 minutes, 30,000 events and four million characters.
