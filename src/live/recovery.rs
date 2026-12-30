//! Unsupported flights from a captured release, shared by audits and browser challenges.
use super::State;
use crate::{
    balance::no_lift,
    physics::{Command, Pose, PX},
    pilot::Pilot,
    reference,
    score::{Outcome, Score, DEADLINE},
};
use serde::Serialize;

#[derive(Serialize, Debug, PartialEq)]
pub struct Recovery {
    pub first: Command,
    pub peak_px: f32,
    pub outcome: Outcome,
}

impl State {
    pub fn fly(self, pilot: &Pilot, plot: impl FnMut(Pose)) -> Recovery {
        self.recover(pilot, |state| state.request(pilot), plot)
    }

    /// Generate a bounded reference tape, then verify it in a fresh copy of
    /// the release with no solver present. Preserve any held command.
    pub fn rescue(self, pilot: &Pilot, plot: impl FnMut(Pose)) -> (Recovery, Vec<Command>) {
        let mut solver = self;
        let mut commands = Vec::with_capacity((DEADLINE / pilot.period()) as usize);
        for _ in 0..DEADLINE {
            if solver.decision_due(pilot) {
                solver.requested = reference::request(&solver.body);
                commands.push(solver.requested);
            }
            solver.integrate(None);
        }
        let mut tape = commands.iter();
        let verified = self.recover(pilot, |_| *tape.next().unwrap(), plot);
        assert!(tape.next().is_none());
        (verified, commands)
    }

    fn recover(
        mut self,
        pilot: &Pilot,
        mut request: impl FnMut(&mut Self) -> Command,
        mut plot: impl FnMut(Pose),
    ) -> Recovery {
        let start = self.body.pose();
        let mut score = Score::new(start, self.body.touching());
        let mut peak_px = start.p.length() * PX;
        let mut first = None;
        plot(start);
        for _ in 0..DEADLINE {
            if self.decision_due(pilot) {
                self.requested = request(&mut self);
                first.get_or_insert(self.requested);
            }
            let contact = self.integrate(None);
            let pose = self.body.pose();
            peak_px = peak_px.max(pose.p.length() * PX);
            score.step(pose, contact, self.requested);
            plot(pose);
        }
        Recovery {
            first: first.unwrap(),
            peak_px,
            outcome: score.finish(),
        }
    }
}

pub struct Trial {
    pub recovered: bool,
    pub rescue: bool,
    pub impossible: bool,
    pub pilot_path: Vec<Pose>,
    pub rescue_path: Vec<Pose>,
}

/// Fork only the mask, keeping the exact phase, prior requests and memory.
pub fn challenge(mut state: State, pilot: &Pilot, mask: u8) -> Trial {
    state.body.broken = mask;
    let mut pilot_path = Vec::with_capacity(DEADLINE as usize + 1);
    let mut rescue_path = Vec::new();
    let recovered = state.fly(pilot, |p| pilot_path.push(p)).outcome.success;
    let impossible = !recovered && no_lift(&state.body);
    let rescue = if recovered || impossible {
        false
    } else {
        let (verified, _) = state.rescue(pilot, |p| rescue_path.push(p));
        verified.outcome.success
    };
    Trial {
        recovered,
        rescue,
        impossible,
        pilot_path,
        rescue_path,
    }
}
