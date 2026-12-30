//! Score the actual JavaScript pilot on public suites.
#![cfg(target_arch = "wasm32")]

use thrustify::{
    flight::{self, Command},
    physics::Body,
    pilot::{observe, Pilot},
    suite::{cases, Split},
};

extern "C" {
    fn fill(data: *mut u8, len: usize);
    fn reset();
    fn infer(pose: *const f32, prior: *const f32, output: *mut f32);
    fn record(data: *const u8, len: usize);
}

fn start_episode() -> Command {
    unsafe { reset() };
    Command::default()
}

fn decide(body: &Body, prior: Command) -> Command {
    let p = body.pose();
    let pose = [p.p.x, p.p.y, p.v.x, p.v.y, p.angle, p.spin];
    let mut output = Command::default();
    // The synchronous host reads six pose values and eight prior commands,
    // then fills the eight-element output before these arrays leave scope.
    unsafe { infer(pose.as_ptr(), prior.as_ptr(), output.as_mut_ptr()) };
    output
}

fn write(value: &impl serde::Serialize) {
    let bytes = serde_json::to_vec(value).unwrap();
    // The host copies this slice before returning.
    unsafe { record(bytes.as_ptr(), bytes.len()) };
}

fn public_suite(split: u32) -> Split {
    match split {
        0 => Split::Dev,
        1 => Split::Validation,
        2 => Split::Stress,
        3 => Split::Factorial,
        _ => panic!("unknown public suite"),
    }
}

fn read(len: usize) -> Vec<u8> {
    let mut bytes = vec![0; len];
    // The host copies a model or replay synchronously into this buffer.
    unsafe { fill(bytes.as_mut_ptr(), len) };
    bytes
}

#[no_mangle]
pub extern "C" fn verify(len: usize) -> bool {
    serde_json::from_slice::<flight::Flight>(&read(len))
        .is_ok_and(|flight| !matches!(flight.case.split, Split::Final(_)) && flight.verify())
}

#[no_mangle]
pub extern "C" fn measure_full(len: usize, split: u32) {
    let pilot = &Pilot::parse(&read(len)).unwrap();
    let fresh = || {
        let mut h = pilot.initial;
        move |body: &Body, prior| pilot.request(&observe(body.pose(), prior), &mut h)
    };
    write(&flight::idle(pilot.hz, fresh(), pilot.prior));
    for case in cases(public_suite(split)) {
        write(&flight::run(case, pilot.hz, fresh(), pilot.prior));
    }
}

#[no_mangle]
pub extern "C" fn measure(hz: u32, split: u32) {
    write(&flight::idle(hz, decide, start_episode()));
    for case in cases(public_suite(split)) {
        write(&flight::run(case, hz, decide, start_episode()));
    }
}
