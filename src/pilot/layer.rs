//! A dense layer in two memory layouts. Both add up the inputs in the same order and round alike.
pub use layout::Layer;

#[cfg(not(feature = "packed"))]
mod layout {
    pub struct Layer<const INPUTS: usize, const OUTPUTS: usize> {
        rows: Vec<[f32; INPUTS]>,
        bias: [f32; OUTPUTS],
    }

    impl<const INPUTS: usize, const OUTPUTS: usize> Layer<INPUTS, OUTPUTS> {
        pub fn new(weights: &[f32], bias: &[f32]) -> Self {
            Self {
                rows: weights.as_chunks().0.to_vec(),
                bias: bias.try_into().unwrap(),
            }
        }

        pub fn apply(&self, inputs: &[f32; INPUTS]) -> [f32; OUTPUTS] {
            let mut outputs = self.bias;
            for (output, row) in outputs.iter_mut().zip(&self.rows) {
                for (weight, input) in row.iter().zip(inputs) {
                    *output += weight * input;
                }
            }
            outputs
        }
    }
}

/// Eight outputs lie side by side, which the simd128 build turns into two f32x4 sums.
#[cfg(feature = "packed")]
mod layout {
    use std::array::from_fn;

    const LANES: usize = 8;

    pub struct Layer<const INPUTS: usize, const OUTPUTS: usize> {
        blocks: Vec<[[f32; LANES]; INPUTS]>,
        bias: [f32; OUTPUTS],
    }

    impl<const INPUTS: usize, const OUTPUTS: usize> Layer<INPUTS, OUTPUTS> {
        pub fn new(weights: &[f32], bias: &[f32]) -> Self {
            let rows: &[[f32; INPUTS]] = weights.as_chunks().0;
            let blocks = rows.as_chunks::<LANES>().0.iter();
            Self {
                blocks: blocks
                    .map(|rows| from_fn(|input| from_fn(|lane| rows[lane][input])))
                    .collect(),
                bias: bias.try_into().unwrap(),
            }
        }

        #[inline(always)]
        pub fn apply(&self, inputs: &[f32; INPUTS]) -> [f32; OUTPUTS] {
            let mut outputs = self.bias;
            for (lanes, block) in outputs.as_chunks_mut().0.iter_mut().zip(&self.blocks) {
                let mut sums: [f32; LANES] = *lanes;
                for (weights, input) in block.iter().zip(inputs) {
                    for lane in 0..LANES {
                        sums[lane] += weights[lane] * input;
                    }
                }
                *lanes = sums;
            }
            outputs
        }
    }
}
