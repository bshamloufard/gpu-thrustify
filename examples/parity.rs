//! The pilot of the Rust crate, for tests that compare it with other targets and with training.
use thrustify::{
    flight::fly,
    pilot::Pilot,
    suite::{cases, Split},
};

const PILOT: &[u8] = include_bytes!("../models/pilot.bin");

#[no_mangle]
pub fn completion_ticks() -> *const u32 {
    let pilot = Pilot::parse(PILOT).unwrap();
    let mut ticks = vec![];
    for case in cases(Split::Dev) {
        let flight = fly(case, pilot.controller());
        assert!(!flight.outcome.invalid);
        ticks.push(flight.outcome.settled_tick.unwrap_or(0));
    }
    // The caller reads the ticks from the memory of this instance.
    ticks.leak().as_ptr()
}

/// Answers every observation and memory on stdin with a command and the next memory.
#[cfg(not(target_arch = "wasm32"))]
fn main() {
    use std::io::{self, BufWriter, Read, Write};
    use thrustify::pilot::{INPUTS, MEMORY_CELLS};

    const PACKET_FLOATS: usize = INPUTS + MEMORY_CELLS;
    let pilot = Pilot::parse(PILOT).unwrap();
    let mut input = io::stdin().lock();
    let mut output = BufWriter::new(io::stdout().lock());
    let mut packet = [0; PACKET_FLOATS * size_of::<f32>()];
    while input.read_exact(&mut packet).is_ok() {
        let floats: Vec<f32> = packet
            .as_chunks()
            .0
            .iter()
            .copied()
            .map(f32::from_le_bytes)
            .collect();
        let (observation, memory) = floats.split_at(INPUTS);
        let mut memory = memory.try_into().unwrap();
        let command = pilot.decide(observation.try_into().unwrap(), &mut memory);
        for float in command.into_iter().chain(memory) {
            output.write_all(&float.to_le_bytes()).unwrap();
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn main() {}
