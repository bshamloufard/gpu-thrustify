//! Native reference. One warmed process per workload, fresh worlds for each run.
use std::{
    env,
    hint::black_box,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use thrustify::{benchmark::Batch, pilot::Pilot};

fn main() {
    let mut args = env::args().skip(1);
    let mut next = || {
        args.next()
            .expect("count kind iterations repeats")
            .parse::<u32>()
            .unwrap()
    };
    let (count, kind, iterations, repeats) = (next() as usize, next(), next(), next());
    let model = Pilot::parse(include_bytes!("../models/pilot.bin")).unwrap();
    let mut batch = Batch::default();
    if repeats == 0 {
        // Steady-state energy window, matching the browser's burn-in and batch sizes.
        assert_eq!(kind, 2);
        batch.reset(&model, count, false);
        let wall = || {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_secs_f64()
        };
        let begin = Instant::now();
        while begin.elapsed() < Duration::from_millis(1500) {
            batch.run(&model, kind, iterations);
        }
        let start = wall();
        let mut cycles = 0u64;
        while begin.elapsed() < Duration::from_secs(5) {
            batch.run(&model, kind, iterations);
            cycles += u64::from(iterations);
        }
        black_box(&batch);
        println!(
            "{}",
            serde_json::json!({"cycles":cycles,"start":start,"end":wall()})
        );
        return;
    }
    let mut us = Vec::with_capacity(repeats as usize);
    for rep in 0..=repeats {
        batch.reset(&model, count, matches!(kind, 3 | 4));
        let start = Instant::now();
        batch.run(&model, kind, iterations);
        black_box(&batch);
        let elapsed = start.elapsed();
        if rep > 0 {
            us.push(elapsed.as_secs_f64() * 1e6);
        }
    }
    println!(
        "{}",
        serde_json::json!({ "us": us, "states": batch.snapshot() })
    );
}
