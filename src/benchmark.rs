//! Workloads for the native and Wasm benchmarks. Only `run` is timed, by a clock of the caller.
use crate::{
    physics::{half_viewport, Body, Placement, Pose, Vec2, BUTTON_WIDTH_PX, JET_COUNT},
    pilot::{observe, Observation, Pilot, MOTION_INPUTS},
    recovery::Trial,
    score::Score,
    state::FlightState,
};

const VIEWPORT_PX: [f32; 2] = [1366., 768.];
const MAX_COUNT: usize = 4096;

#[derive(Clone, Copy)]
pub enum Workload {
    Inference,
    Physics,
    Combined,
    Sweep,
    Verification,
    Playback,
}

impl Workload {
    pub fn decode(kind: u32) -> Self {
        match kind {
            0 => Self::Inference,
            1 => Self::Physics,
            2 => Self::Combined,
            3 => Self::Sweep,
            4 => Self::Verification,
            5 => Self::Playback,
            _ => panic!("unknown workload"),
        }
    }
}

#[derive(Default)]
pub struct Benchmark {
    states: Vec<FlightState>,
    observations: Vec<Observation>,
    scores: Vec<Score>,
    results: Vec<u32>,
    frames: Vec<[Placement; 2]>,
    output: Vec<f32>,
}

impl Benchmark {
    pub fn new(pilot: &Pilot, count: usize, every_jet_loss: bool) -> Self {
        assert!((1..=MAX_COUNT).contains(&count));
        let bodies = if every_jet_loss {
            assert_eq!(count, 1 << JET_COUNT);
            bodies_with_every_jet_loss()
        } else {
            scattered_bodies(count)
        };
        let mut benchmark = Self {
            results: vec![0; count],
            frames: vec![Default::default(); count],
            ..Self::default()
        };
        for body in bodies {
            let pose = body.pose();
            let observation = observe(pose, pilot.initial_command);
            benchmark.states.push(FlightState::new(body, pilot));
            benchmark.observations.push(observation);
            benchmark.scores.push(Score::new(pose, body.touching()));
        }
        benchmark
    }

    pub fn run(&mut self, pilot: &Pilot, workload: Workload, iterations: u32) {
        assert!(!self.states.is_empty());
        match workload {
            Workload::Inference => self.decide(pilot, iterations),
            Workload::Physics => self.step_bodies(iterations),
            Workload::Combined => self.step_decisions(pilot, iterations),
            Workload::Sweep => self.sweep(pilot, iterations),
            Workload::Verification => self.verify(pilot, iterations),
            Workload::Playback => self.play(pilot, iterations),
        }
    }

    fn decide(&mut self, pilot: &Pilot, iterations: u32) {
        for _ in 0..iterations {
            for (state, observation) in self.states.iter_mut().zip(&mut self.observations) {
                state.command = pilot.decide(observation, &mut state.memory);
                observation[MOTION_INPUTS..].copy_from_slice(&state.command);
            }
        }
    }

    fn step_bodies(&mut self, ticks: u32) {
        for _ in 0..ticks {
            for state in &mut self.states {
                state.body.step(state.command, None);
            }
        }
    }

    fn step_decisions(&mut self, pilot: &Pilot, decisions: u32) {
        for _ in 0..decisions {
            for state in &mut self.states {
                for _ in 0..pilot.ticks_per_decision() {
                    state.step(pilot, true, None);
                }
            }
        }
    }

    fn sweep(&mut self, pilot: &Pilot, ticks: u32) {
        for _ in 0..ticks {
            let scores = self.scores.iter_mut().zip(&mut self.results);
            for (state, (score, settled_tick)) in self.states.iter_mut().zip(scores) {
                let contact = state.step(pilot, true, None);
                score.step(state.body.pose(), contact, state.command);
                if *settled_tick == 0 && score.settled() {
                    *settled_tick = state.tick;
                }
            }
        }
    }

    fn verify(&mut self, pilot: &Pilot, iterations: u32) {
        assert_eq!(iterations, 1);
        for (state, verdict) in self.states.iter().zip(&mut self.results) {
            *verdict = Trial::run(*state, pilot).verdict as u32;
        }
    }

    fn play(&mut self, pilot: &Pilot, ticks: u32) {
        for (state, frame) in self.states.iter_mut().zip(&mut self.frames) {
            state.step_frame(pilot, ticks, frame);
        }
    }

    pub fn frames(&self) -> &[f32] {
        self.frames.as_flattened().as_flattened()
    }

    /// Observation and memory of every button, in the layout of the pilot on the GPU.
    pub fn packets(&mut self) -> &[f32] {
        self.output.clear();
        for (state, observation) in self.states.iter().zip(&self.observations) {
            self.output.extend(observation);
            self.output.extend(state.memory);
        }
        &self.output
    }

    pub fn snapshot(&mut self) -> &[f32] {
        self.output.clear();
        for (state, &result) in self.states.iter().zip(&self.results) {
            let pose = state.body.pose();
            let (position, velocity) = (pose.position, pose.velocity);
            self.output
                .extend([position.x, position.y, velocity.x, velocity.y]);
            self.output.extend([pose.angle, pose.spin]);
            self.output.extend(state.command);
            self.output.extend(state.memory);
            self.output.push(result as f32);
        }
        &self.output
    }
}

fn bodies_with_every_jet_loss() -> Vec<Body> {
    let pose = Pose {
        velocity: Vec2::new(2., 1.),
        ..Pose::default()
    };
    let mut body = Body::new(half_viewport(VIEWPORT_PX), pose);
    let mut bodies = vec![];
    for tile in 0..=u8::MAX {
        body.broken_jets = broken_jets_on_tile(tile);
        bodies.push(body);
    }
    bodies
}

/// Numbered like the tiles on the page, where neighbors differ in one jet.
fn broken_jets_on_tile(tile: u8) -> u8 {
    let gray_code = |number: u8| number ^ (number >> 1);
    gray_code(tile % 16) | (gray_code(tile / 16) << 4)
}

/// The same crowd as on the page, which draws in this order and rounds from f64 at the end.
fn scattered_bodies(count: usize) -> Vec<Body> {
    let mut seed = 17u32;
    let mut random = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        seed as f64 / 4294967296.
    };
    let [width, height] = VIEWPORT_PX.map(|size| size as f64 / BUTTON_WIDTH_PX as f64 - 1.2);
    let mut bodies = vec![];
    for _ in 0..count {
        let x = ((random() - 0.5) * width) as f32;
        let y = ((random() - 0.5) * height) as f32;
        let angle = (random() * 6. - 3.) as f32;
        let spin = (random() * 12. - 6.) as f32;
        let velocity_x = (random() * 6. - 3.) as f32;
        let velocity_y = (random() * 6. - 3.) as f32;
        let pose = Pose {
            position: Vec2::new(x, y),
            velocity: Vec2::new(velocity_x, velocity_y),
            angle,
            spin,
        };
        bodies.push(Body::new(half_viewport(VIEWPORT_PX), pose));
    }
    bodies
}
