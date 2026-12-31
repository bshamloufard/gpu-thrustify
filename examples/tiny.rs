//! Runs the public suites with a pilot in JavaScript, for training/tiny-host.mjs.
#![cfg(target_arch = "wasm32")]

use serde::Serialize;
use thrustify::{
    controller::Controller,
    flight::{fly, idle_drift_px, Flight},
    physics::{Body, Command},
    pilot::Pilot,
    suite::{cases, Split},
};

extern "C" {
    fn fill(bytes: *mut u8, len: usize);
    fn reset();
    fn infer(pose: *const f32, last_command: *const f32, command: *mut f32);
    fn record(json: *const u8, len: usize);
}

#[no_mangle]
pub extern "C" fn measure(decisions_per_second: u32, split: u32) {
    record_flights(split, || {
        unsafe { reset() };
        Controller::new(decisions_per_second, decide_in_javascript)
    });
}

#[no_mangle]
pub extern "C" fn measure_full(len: usize, split: u32) {
    let pilot = Pilot::parse(&read_input(len)).unwrap();
    record_flights(split, || pilot.controller());
}

#[no_mangle]
pub extern "C" fn verify(len: usize) -> bool {
    let Ok(flight) = serde_json::from_slice::<Flight>(&read_input(len)) else {
        return false;
    };
    !matches!(flight.case.split, Split::Final(_)) && flight.verify()
}

fn record_flights<'a>(split: u32, new_controller: impl Fn() -> Controller<'a>) {
    record_json(&idle_drift_px(new_controller()));
    for case in cases(public_suite(split)) {
        record_json(&fly(case, new_controller()));
    }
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

fn decide_in_javascript(body: &Body, last_command: Command) -> Command {
    let pose = body.pose();
    let mut command = Command::default();
    // The host reads the six floats of a pose and is done with all pointers when it returns.
    unsafe {
        infer(
            (&raw const pose).cast(),
            last_command.as_ptr(),
            command.as_mut_ptr(),
        )
    };
    command
}

fn read_input(len: usize) -> Vec<u8> {
    let mut bytes = vec![0; len];
    unsafe { fill(bytes.as_mut_ptr(), len) };
    bytes
}

fn record_json(value: &impl Serialize) {
    let json = serde_json::to_vec(value).unwrap();
    unsafe { record(json.as_ptr(), json.len()) };
}
