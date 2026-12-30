//! Inference receives only visible motion, the previous request and private memory.
use crate::physics::{valid_command, Command, Pose, HZ, JETS};

pub const INPUTS: usize = 15;
pub const HIDDEN: usize = 32;
const OUTPUTS: usize = JETS.len();
const GATES: usize = 3 * HIDDEN;
const PARAMETERS: usize = GATES * (INPUTS + HIDDEN + 2) + OUTPUTS * (HIDDEN + 1);
pub const FLOATS: usize = 1 + PARAMETERS + HIDDEN + OUTPUTS;
pub type Memory = [f32; HIDDEN];
pub type Observation = [f32; INPUTS];

pub fn observe(pose: Pose, prior: Command) -> Observation {
    let (s, c) = pose.angle.sin_cos();
    let mut x = [0.; INPUTS];
    x[..7].copy_from_slice(&[
        (-pose.p.x / 0.02).asinh(),
        (-pose.p.y / 0.02).asinh(),
        (pose.v.x / 0.25).asinh(),
        (pose.v.y / 0.25).asinh(),
        s,
        c,
        (pose.spin / 2.).asinh(),
    ]);
    x[7..].copy_from_slice(&prior);
    x
}

pub struct Pilot {
    pub hz: u32,
    input: Vec<f32>,
    recurrent: Vec<f32>,
    bias_input: Vec<f32>,
    bias_recurrent: Vec<f32>,
    readout: Vec<f32>,
    bias_output: Vec<f32>,
    pub initial: Memory,
    pub prior: Command,
}

fn affine<const N: usize>(weights: &[f32], bias: &[f32], x: &[f32]) -> [f32; N] {
    std::array::from_fn(|i| {
        let row = &weights[i * x.len()..(i + 1) * x.len()];
        row.iter().zip(x).fold(bias[i], |a, (w, x)| a + w * x)
    })
}

fn sigmoid(x: f32) -> f32 {
    1. / (1. + (-x).exp())
}

impl Pilot {
    pub fn parse(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() != 4 * FLOATS {
            return Err("malformed pilot");
        }
        let floats: Vec<_> = bytes
            .chunks_exact(4)
            .map(|q| f32::from_le_bytes(q.try_into().unwrap()))
            .collect();
        if !matches!(floats[0], 60. | 120.)
            || !floats.iter().all(|x| x.is_finite() && x.abs() <= 128.)
        {
            return Err("malformed pilot");
        }
        let mut values = floats.into_iter();
        let hz = values.next().unwrap() as u32;
        let mut take = |n| values.by_ref().take(n).collect::<Vec<_>>();
        let pilot = Self {
            hz,
            input: take(GATES * INPUTS),
            recurrent: take(GATES * HIDDEN),
            bias_input: take(GATES),
            bias_recurrent: take(GATES),
            readout: take(OUTPUTS * HIDDEN),
            bias_output: take(OUTPUTS),
            initial: take(HIDDEN).try_into().unwrap(),
            prior: take(OUTPUTS).try_into().unwrap(),
        };
        if pilot.initial.iter().any(|x| x.abs() > 1.) || !valid_command(&pilot.prior) {
            return Err("malformed pilot");
        }
        Ok(pilot)
    }

    pub fn period(&self) -> u32 {
        HZ as u32 / self.hz
    }

    pub fn request(&self, observation: &Observation, memory: &mut Memory) -> Command {
        let input = affine::<GATES>(&self.input, &self.bias_input, observation);
        let recurrent = affine::<GATES>(&self.recurrent, &self.bias_recurrent, memory);
        for (i, h) in memory.iter_mut().enumerate() {
            let reset = sigmoid(input[i] + recurrent[i]);
            let update = sigmoid(input[i + HIDDEN] + recurrent[i + HIDDEN]);
            let candidate = (input[i + 2 * HIDDEN] + reset * recurrent[i + 2 * HIDDEN]).tanh();
            *h = (1. - update) * candidate + update * *h;
        }
        affine::<OUTPUTS>(&self.readout, &self.bias_output, memory).map(|u| (1. + u.tanh()) * 0.5)
    }
}
