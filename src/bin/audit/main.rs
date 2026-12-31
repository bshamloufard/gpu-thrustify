//! Audits of a frozen pilot, which start every comparison from a copied state in mid flight.
mod ball;
mod destruction;
mod memory;

use serde::Serialize;
use std::{
    env,
    error::Error,
    fs,
    io::{self, BufWriter, StdoutLock, Write},
};
use thrustify::{
    physics::{Body, Load, Vec2, GRAVITY},
    pilot::Pilot,
    recovery::Recovery,
    state::FlightState,
    suite,
};

const SCENARIOS: usize = 32;

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args().skip(1);
    let path = args.next().ok_or("expected frozen pilot path")?;
    let pilot = Pilot::parse(&fs::read(path)?)?;
    let group = args.next().unwrap_or_else(|| "all".into());
    let known = ["memory", "ball", "destruction", "all"].contains(&group.as_str());
    if !known || args.next().is_some() {
        return Err("expected ball, memory, destruction or all".into());
    }

    let mut report = Report {
        decisions_per_second: pilot.decisions_per_second,
        output: BufWriter::new(io::stdout().lock()),
    };
    if group == "memory" || group == "all" {
        memory::audit(&pilot, &mut report)?;
    }
    if group == "ball" || group == "all" {
        ball::audit(&pilot, &mut report)?;
    }
    if group == "destruction" || group == "all" {
        destruction::audit(&pilot, &mut report)?;
    }
    Ok(report.output.flush()?)
}

struct Report {
    decisions_per_second: u32,
    output: BufWriter<StdoutLock<'static>>,
}

impl Report {
    fn write(&mut self, kind: &str, index: usize, trial: impl Serialize) -> io::Result<()> {
        #[derive(Serialize)]
        struct Row<'a, Trial> {
            version: u32,
            kind: &'a str,
            hz: u32,
            index: usize,
            #[serde(flatten)]
            trial: Trial,
        }
        let row = Row {
            version: suite::VERSION,
            kind,
            hz: self.decisions_per_second,
            index,
            trial,
        };
        serde_json::to_writer(&mut self.output, &row)?;
        writeln!(self.output)
    }
}

#[derive(Serialize)]
struct Comparison {
    release: FlightState,
    pilot: Recovery,
    reference: Recovery,
}

impl Comparison {
    fn new(release: FlightState, pilot: &Pilot) -> Self {
        Self {
            release,
            pilot: release.fly(pilot),
            reference: release.rescue(pilot),
        }
    }
}

fn moving_body(scenario: usize) -> Body {
    let side = if scenario.is_multiple_of(2) { -1. } else { 1. };
    let mut body = Body {
        gravity: if scenario % 4 < 2 { -GRAVITY } else { GRAVITY },
        velocity: Vec2::new(0.4 * side, (scenario / 16) as f32 * 0.45 - 0.2),
        ..Body::default()
    };
    body.set_load(Load {
        mass: [0., 0.05, 0.1, 0.25][scenario / 4 % 4],
        position: Vec2::new(0.5 * side, 0.),
    });
    body
}

#[cfg(test)]
fn pilot_without_weights(decisions_per_second: f32) -> Pilot {
    let mut floats = [0.; Pilot::FLOAT_COUNT];
    floats[0] = decisions_per_second;
    Pilot::from_floats(&floats).unwrap()
}
