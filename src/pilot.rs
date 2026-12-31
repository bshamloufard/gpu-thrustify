//! The neural pilot, a small GRU. It sees only visible motion and its own last command.
mod layer;

use crate::{
    controller::Controller,
    physics::{is_valid_command, Command, Pose, JET_COUNT, TICKS_PER_SECOND},
};
use layer::Layer;

pub const MOTION_INPUTS: usize = 7;
pub const INPUTS: usize = MOTION_INPUTS + JET_COUNT;
pub const MEMORY_CELLS: usize = 32;
const GATES: usize = 3 * MEMORY_CELLS;

pub type Observation = [f32; INPUTS];
pub type Memory = [f32; MEMORY_CELLS];

pub fn observe(pose: Pose, last_command: Command) -> Observation {
    let (sin, cos) = pose.angle.sin_cos();
    let motion = [
        (-pose.position.x / 0.02).asinh(),
        (-pose.position.y / 0.02).asinh(),
        (pose.velocity.x / 0.25).asinh(),
        (pose.velocity.y / 0.25).asinh(),
        sin,
        cos,
        (pose.spin / 2.).asinh(),
    ];
    let mut observation = [0.; INPUTS];
    observation[..MOTION_INPUTS].copy_from_slice(&motion);
    observation[MOTION_INPUTS..].copy_from_slice(&last_command);
    observation
}

pub struct Pilot {
    pub decisions_per_second: u32,
    from_observation: Layer<INPUTS, GATES>,
    from_memory: Layer<MEMORY_CELLS, GATES>,
    readout: Layer<MEMORY_CELLS, JET_COUNT>,
    pub initial_memory: Memory,
    pub initial_command: Command,
}

impl Pilot {
    pub const FLOAT_COUNT: usize = 1
        + GATES * (INPUTS + MEMORY_CELLS + 2)
        + JET_COUNT * (MEMORY_CELLS + 1)
        + MEMORY_CELLS
        + JET_COUNT;

    pub fn parse(bytes: &[u8]) -> Result<Self, &'static str> {
        let (floats, []) = bytes.as_chunks() else {
            return Err("malformed pilot");
        };
        let floats: Vec<_> = floats.iter().copied().map(f32::from_le_bytes).collect();
        Self::from_floats(&floats)
    }

    pub fn from_floats(floats: &[f32]) -> Result<Self, &'static str> {
        if floats.len() != Self::FLOAT_COUNT || !bounded(floats, 128.) {
            return Err("malformed pilot");
        }
        let mut rest = floats;
        let mut take = |count| rest.split_off(..count).unwrap();
        let decisions_per_second = take(1)[0];
        let observation_weights = take(GATES * INPUTS);
        let memory_weights = take(GATES * MEMORY_CELLS);
        let observation_bias = take(GATES);
        let memory_bias = take(GATES);
        let readout_weights = take(JET_COUNT * MEMORY_CELLS);
        let readout_bias = take(JET_COUNT);
        let initial_memory: Memory = take(MEMORY_CELLS).try_into().unwrap();
        let initial_command: Command = take(JET_COUNT).try_into().unwrap();
        if !matches!(decisions_per_second, 60. | 120.)
            || !bounded(&initial_memory, 1.)
            || !is_valid_command(&initial_command)
        {
            return Err("malformed pilot");
        }
        Ok(Self {
            decisions_per_second: decisions_per_second as u32,
            from_observation: Layer::new(observation_weights, observation_bias),
            from_memory: Layer::new(memory_weights, memory_bias),
            readout: Layer::new(readout_weights, readout_bias),
            initial_memory,
            initial_command,
        })
    }

    pub fn ticks_per_decision(&self) -> u32 {
        TICKS_PER_SECOND / self.decisions_per_second
    }

    pub fn decide(&self, observation: &Observation, memory: &mut Memory) -> Command {
        let input = self.from_observation.apply(observation);
        let recurrent = self.from_memory.apply(memory);
        for (i, cell) in memory.iter_mut().enumerate() {
            let (update, candidate) = (i + MEMORY_CELLS, i + 2 * MEMORY_CELLS);
            let reset = sigmoid(input[i] + recurrent[i]);
            let update = sigmoid(input[update] + recurrent[update]);
            let candidate = (input[candidate] + reset * recurrent[candidate]).tanh();
            *cell = (1. - update) * candidate + update * *cell;
        }
        self.readout.apply(memory).map(throttle)
    }

    pub fn controller(&self) -> Controller<'_> {
        let mut memory = self.initial_memory;
        let mut controller =
            Controller::new(self.decisions_per_second, move |body, last_command| {
                self.decide(&observe(body.pose(), last_command), &mut memory)
            });
        controller.initial_command = self.initial_command;
        controller
    }
}

fn bounded(values: &[f32], limit: f32) -> bool {
    values.iter().all(|value| value.abs() <= limit)
}

fn sigmoid(x: f32) -> f32 {
    1. / (1. + (-x).exp())
}

fn throttle(output: f32) -> f32 {
    (1. + output.tanh()) * 0.5
}
