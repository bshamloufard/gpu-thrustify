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

#[cfg(not(feature = "packed"))]
fn affine<const N: usize>(weights: &[f32], bias: &[f32], x: &[f32]) -> [f32; N] {
    std::array::from_fn(|i| {
        let row = &weights[i * x.len()..(i + 1) * x.len()];
        row.iter().zip(x).fold(bias[i], |a, (w, x)| a + w * x)
    })
}

// Keep each output's accumulation order intact. Eight adjacent output rows
// become two independent f32x4 accumulators in the simd128 build.
#[cfg(feature = "packed")]
fn pack(weights: &mut [f32], columns: usize) {
    let mut rows = [0.; HIDDEN * 8];
    for block in weights.chunks_exact_mut(8 * columns) {
        rows[..block.len()].copy_from_slice(block);
        for (i, dst) in block.iter_mut().enumerate() {
            *dst = rows[(i % 8) * columns + i / 8];
        }
    }
}

#[cfg(feature = "packed")]
#[inline(always)]
fn affine<const N: usize>(weights: &[f32], bias: &[f32], x: &[f32]) -> [f32; N] {
    let mut result = [0.; N];
    result.copy_from_slice(bias);
    let blocks = weights.as_chunks::<8>().0.chunks_exact(x.len());
    for (dst, block) in result.as_chunks_mut::<8>().0.iter_mut().zip(blocks) {
        let mut sum = *dst;
        for (row, value) in block.iter().zip(x) {
            for i in 0..8 {
                sum[i] += row[i] * value;
            }
        }
        *dst = sum;
    }
    result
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
        #[cfg(feature = "packed")]
        let pilot = {
            let mut packed = pilot;
            pack(&mut packed.input, INPUTS);
            pack(&mut packed.recurrent, HIDDEN);
            pack(&mut packed.readout, HIDDEN);
            packed
        };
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
