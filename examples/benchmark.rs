//! The native part of the benchmark. bench/ starts one process per measurement.
use serde_json::{json, Value};
use std::{
    env,
    hint::black_box,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use thrustify::{
    benchmark::{Benchmark, Workload},
    pilot::Pilot,
};

const WARM_UP: Duration = Duration::from_millis(1500);
const STEADY_RUN: Duration = Duration::from_secs(5);

fn main() {
    let numbers: Vec<u32> = env::args()
        .skip(1)
        .take(4)
        .map(|argument| argument.parse().unwrap())
        .collect();
    let [count, kind, iterations, repeats] = numbers[..] else {
        panic!("expected count, kind, iterations and repeats");
    };
    let count = count as usize;
    let pilot = Pilot::parse(include_bytes!("../models/pilot.bin")).unwrap();
    let result = if repeats == 0 {
        assert_eq!(kind, 2, "only the combined workload can run steadily");
        run_steadily(&pilot, count, iterations)
    } else {
        time_repeats(&pilot, count, Workload::decode(kind), iterations, repeats)
    };
    println!("{result}");
}

/// Keeps the processor busy while bench/ measures its power.
fn run_steadily(pilot: &Pilot, count: usize, iterations: u32) -> Value {
    let mut benchmark = Benchmark::new(pilot, count, false);
    let begin = Instant::now();
    while begin.elapsed() < WARM_UP {
        benchmark.run(pilot, Workload::Combined, iterations);
    }
    let start = unix_seconds();
    let mut cycles = 0;
    while begin.elapsed() < STEADY_RUN {
        benchmark.run(pilot, Workload::Combined, iterations);
        cycles += u64::from(iterations);
    }
    black_box(&benchmark);
    json!({ "cycles": cycles, "start": start, "end": unix_seconds() })
}

fn unix_seconds() -> f64 {
    let elapsed = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    elapsed.as_secs_f64()
}

/// Every repeat starts from the same state. The first of them only warms up.
fn time_repeats(
    pilot: &Pilot,
    count: usize,
    workload: Workload,
    iterations: u32,
    repeats: u32,
) -> Value {
    let every_jet_loss = matches!(workload, Workload::Sweep | Workload::Verification);
    let mut benchmark = Benchmark::default();
    let mut times_us = vec![];
    for _ in 0..=repeats {
        benchmark = Benchmark::new(pilot, count, every_jet_loss);
        let start = Instant::now();
        benchmark.run(pilot, workload, iterations);
        black_box(&benchmark);
        times_us.push(start.elapsed().as_secs_f64() * 1e6);
    }
    json!({ "us": times_us[1..], "states": benchmark.snapshot() })
}
