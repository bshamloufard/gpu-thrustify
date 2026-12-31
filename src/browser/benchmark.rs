//! Additional functions for the page of the benchmark.
use super::with_session;
use crate::benchmark::{Benchmark, Workload};

#[no_mangle]
pub fn bench_reset(count: usize, every_jet_loss: bool) {
    with_session(|session| {
        session.benchmark = Benchmark::new(&session.pilot, count, every_jet_loss);
    });
}

#[no_mangle]
pub fn bench_run(kind: u32, iterations: u32) {
    let workload = Workload::decode(kind);
    with_session(|session| session.benchmark.run(&session.pilot, workload, iterations));
}

#[no_mangle]
pub fn bench_packets() -> *const f32 {
    with_session(|session| session.benchmark.packets().as_ptr())
}

#[no_mangle]
pub fn bench_read() -> *const f32 {
    with_session(|session| session.benchmark.snapshot().as_ptr())
}

#[no_mangle]
pub fn bench_poses() -> *const f32 {
    with_session(|session| session.benchmark.frames().as_ptr())
}
