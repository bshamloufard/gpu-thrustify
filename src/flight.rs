pub use crate::physics::Command;
use crate::physics::{valid_command, Body, Grab, Pose, Vec2, HZ, PX};
use crate::score::{Outcome, Score, DEADLINE};
use crate::suite::{half, Case, Change};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Flight {
    pub case: Case,
    pub hz: u32,
    pub requests: Vec<Command>,
    pub release: Pose,
    pub outcome: Outcome,
}

impl Flight {
    /// Reconstruct the input from the suite, then consume every request exactly once.
    pub fn verify(&self) -> bool {
        if !matches!(self.hz, 60 | 120) {
            return false;
        }
        let Some(case) = crate::suite::canonical(&self.case) else {
            return false;
        };
        if case != self.case {
            return false;
        }
        let mut tape = self.requests.iter().copied();
        let replay = run(
            case,
            self.hz,
            |_, _| tape.next().unwrap_or([f32::NAN; 8]),
            [0.; 8],
        );
        tape.next().is_none() && !replay.outcome.invalid && replay == *self
    }
}

pub fn run(
    case: Case,
    hz: u32,
    mut decide: impl FnMut(&Body, Command) -> Command,
    mut requested: Command,
) -> Flight {
    assert!(matches!(hz, 60 | 120));
    let mut body = Body::new(half(case.size), case.start);
    body.gravity = case.gravity;
    let mut powered = true;
    let mut grab = None;
    let mut requests = vec![];
    let mut release = case.start;
    let mut score = Score::default();
    let mut events = case.events.iter().peekable();
    let boundary = case.events.last().map_or(0, |event| event.tick);
    for tick in 0..boundary + DEADLINE {
        while let Some(event) = events.next_if(|e| e.tick == tick) {
            match event.change {
                Change::Power(on) => {
                    powered = on;
                    if !on {
                        requested = [0.; 8]
                    }
                }
                Change::Break(mask) => body.broken = mask,
                Change::Reverse => body.gravity = -body.gravity,
                Change::Resize(size) => {
                    body.resize(half(size));
                }
                Change::Attach(load) => body.set_load(load),
                Change::Grab(target) => {
                    grab = Some(Grab {
                        at: Vec2::new(0.3, 0.),
                        target,
                    })
                }
                Change::Release => grab = None,
            }
        }
        if tick == boundary {
            release = body.pose();
            score = Score::new(release, body.touching() || grab.is_some());
        }
        if powered && tick % (HZ as u32 / hz) == 0 {
            requested = decide(&body, requested);
            if !valid_command(&requested) {
                score.step(body.pose(), true, requested);
                break;
            }
            requests.push(requested);
        }
        let contact = body.step(requested, grab);
        if tick >= boundary {
            score.step(body.pose(), contact || grab.is_some(), requested)
        }
    }
    Flight {
        case,
        hz,
        requests,
        release,
        outcome: score.finish(),
    }
}

pub fn idle(
    hz: u32,
    mut decide: impl FnMut(&Body, Command) -> Command,
    mut requested: Command,
) -> Option<f32> {
    let mut body = Body::default();
    let mut peak = 0_f32;
    for tick in 0..60 * HZ as u32 {
        if tick % (HZ as u32 / hz) == 0 {
            requested = decide(&body, requested)
        }
        if !valid_command(&requested) {
            return None;
        }
        body.step(requested, None);
        let drift = body.pose().p.length() * PX;
        if !drift.is_finite() {
            return None;
        }
        peak = peak.max(drift);
    }
    Some(peak)
}
