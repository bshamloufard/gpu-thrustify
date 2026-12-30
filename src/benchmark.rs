//! Identical deterministic inputs and workload kernels for native and Wasm runs.
//! The harness supplies a clock. Reset, packet export and validation are untimed.
use crate::{
    live::{challenge, State},
    physics::{Body, Pose, Vec2, PX},
    pilot::{observe, Observation, Pilot, HIDDEN, INPUTS},
    score::Score,
    suite::half,
};

const VIEW: [f32; 2] = [1366., 768.];
const WORDS: usize = INPUTS + HIDDEN;

/// Match web/gpu/crowd.ts, including the order of JS doubles rounded to f32.
fn scatter(seed: &mut u32) -> Pose {
    let mut random = || {
        *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        *seed as f64 / 4294967296.
    };
    let [sx, sy] = VIEW.map(|d| d as f64 / PX as f64 - 1.2);
    Pose {
        p: Vec2::new(
            ((random() - 0.5) * sx) as f32,
            ((random() - 0.5) * sy) as f32,
        ),
        angle: (random() * 6. - 3.) as f32,
        spin: (random() * 12. - 6.) as f32,
        v: Vec2::new((random() * 6. - 3.) as f32, (random() * 6. - 3.) as f32),
    }
}

fn tile_mask(i: u8) -> u8 {
    let gray = |n: u8| n ^ (n >> 1);
    gray(i % 16) | (gray(i / 16) << 4)
}

#[derive(Default)]
pub struct Batch {
    states: Vec<State>,
    inputs: Vec<Observation>,
    scores: Vec<(Score, u32)>,
    output: Vec<[f32; WORDS]>,
    poses: Vec<[f32; 6]>,
}

impl Batch {
    pub fn reset(&mut self, pilot: &Pilot, count: usize, masks: bool) {
        assert!((1..=4096).contains(&count) && (!masks || count == 256));
        self.states.clear();
        self.inputs.clear();
        self.scores.clear();
        self.output.resize(count, [0.; WORDS]);
        self.poses.resize(count, [0.; 6]);
        let mut seed = 17;
        for i in 0..count {
            let pose = if masks {
                Pose {
                    v: Vec2::new(2., 1.),
                    ..Pose::default()
                }
            } else {
                scatter(&mut seed)
            };
            let mut body = Body::new(half(VIEW), pose);
            if masks {
                body.broken = tile_mask(i as u8);
            }
            self.states.push(State::from_body(body, pilot));
            self.inputs.push(observe(pose, pilot.prior));
            self.scores.push((Score::new(pose, body.touching()), 0));
        }
    }

    pub fn run(&mut self, pilot: &Pilot, kind: u32, iterations: u32) {
        assert!(!self.states.is_empty());
        match kind {
            // Freeze the seven kinematic inputs. The eight commands and memory recur.
            0 => {
                for _ in 0..iterations {
                    for (state, input) in self.states.iter_mut().zip(&mut self.inputs) {
                        state.requested = pilot.request(input, &mut state.hidden);
                        input[7..].copy_from_slice(&state.requested);
                    }
                }
            }
            1 => {
                for _ in 0..iterations {
                    for state in &mut self.states {
                        state.body.step(state.requested, None);
                    }
                }
            }
            2 => {
                for _ in 0..iterations {
                    for state in &mut self.states {
                        for _ in 0..pilot.period() {
                            state.step(pilot, true, None);
                        }
                    }
                }
            }
            // One scored physics tick, with the same pilot cadence as the visual sweep.
            3 => {
                for _ in 0..iterations {
                    for (state, (score, settled)) in self.states.iter_mut().zip(&mut self.scores) {
                        let contact = state.step(pilot, true, None);
                        score.step(state.body.pose(), contact, state.requested);
                        if *settled == 0 && score.recovered() {
                            *settled = state.tick;
                        }
                    }
                }
            }
            // Includes rescue and no-lift checks. GPU playback does neither.
            4 => {
                assert_eq!(iterations, 1);
                for (state, (_, verdict)) in self.states.iter().zip(&mut self.scores) {
                    let trial = challenge(*state, pilot, state.body.broken);
                    *verdict = if trial.recovered {
                        1
                    } else if trial.rescue {
                        2
                    } else if trial.impossible {
                        3
                    } else {
                        0
                    };
                }
            }
            // Mirror crowd_step's final two poses for Canvas interpolation.
            5 => {
                for (state, out) in self.states.iter_mut().zip(&mut self.poses) {
                    for t in 0..iterations {
                        if t + 1 == iterations {
                            let p = state.body.pose();
                            out[..3].copy_from_slice(&[p.p.x, p.p.y, p.angle]);
                        }
                        state.step(pilot, true, None);
                    }
                    let p = state.body.pose();
                    out[3..].copy_from_slice(&[p.p.x, p.p.y, p.angle]);
                }
            }
            _ => panic!("unknown workload"),
        }
    }

    pub fn poses(&self) -> &[f32] {
        self.poses.as_flattened()
    }

    /// Directly usable by pilot.wgsl (15 inputs followed by 32 hidden units).
    pub fn packets(&mut self) -> &[f32] {
        for ((state, input), row) in self.states.iter().zip(&self.inputs).zip(&mut self.output) {
            row[..INPUTS].copy_from_slice(input);
            row[INPUTS..].copy_from_slice(&state.hidden);
        }
        self.output.as_flattened()
    }

    /// x, y, vx, vy, angle, spin, eight requests, 32 hidden units, settled tick or verdict.
    pub fn snapshot(&mut self) -> &[f32] {
        for ((state, (_, value)), row) in self.states.iter().zip(&self.scores).zip(&mut self.output)
        {
            let p = state.body.pose();
            row[..6].copy_from_slice(&[p.p.x, p.p.y, p.v.x, p.v.y, p.angle, p.spin]);
            row[6..14].copy_from_slice(&state.requested);
            row[14..46].copy_from_slice(&state.hidden);
            row[46] = *value as f32;
        }
        self.output.as_flattened()
    }
}
