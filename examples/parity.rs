//! Exercise exactly the same exported actor on native and Wasm targets.
use thrustify::{
    flight::run,
    pilot::{observe, Pilot},
    suite::{cases, Split},
};

const MODEL: &[u8] = include_bytes!("../models/pilot.bin");

#[no_mangle]
pub fn completion_ticks() -> *const u32 {
    let pilot = Pilot::parse(MODEL).unwrap();
    let result: Vec<u32> = cases(Split::Dev)
        .into_iter()
        .map(|case| {
            let mut h = pilot.initial;
            let flight = run(
                case,
                pilot.hz,
                |b, prior| pilot.request(&observe(b.pose(), prior), &mut h),
                pilot.prior,
            );
            assert!(!flight.outcome.invalid);
            flight.outcome.settled.unwrap_or(0)
        })
        .collect();
    // One call per short-lived test instance, which owns this array.
    result.leak().as_ptr()
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    use std::io::{self, Read, Write};
    let pilot = Pilot::parse(MODEL).unwrap();
    let mut stdin = io::stdin().lock();
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    let mut packet = [0; 47 * 4];
    while stdin.read_exact(&mut packet).is_ok() {
        let values: [f32; 47] = std::array::from_fn(|i| {
            f32::from_le_bytes(packet[i * 4..i * 4 + 4].try_into().unwrap())
        });
        let mut h = values[15..].try_into().unwrap();
        let cmd = pilot.request(values[..15].try_into().unwrap(), &mut h);
        for value in cmd.into_iter().chain(h) {
            stdout.write_all(&value.to_le_bytes()).unwrap()
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn main() {}
