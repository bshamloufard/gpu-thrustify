//! Scored flights from a release that nobody disturbs any more.
use crate::{
    balance::no_lift,
    physics::{Command, Pose, BUTTON_WIDTH_PX},
    pilot::Pilot,
    reference,
    score::{Outcome, Score, DEADLINE_TICKS},
    state::FlightState,
};
use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
pub struct Recovery {
    #[serde(rename = "first")]
    pub first_command: Command,
    pub peak_px: f32,
    pub outcome: Outcome,
    #[serde(skip)]
    pub commands: Vec<Command>,
    #[serde(skip)]
    pub path: Vec<Pose>,
}

impl FlightState {
    pub fn fly(self, pilot: &Pilot) -> Recovery {
        self.recover(pilot, |state| state.decide(pilot))
    }

    pub fn rescue(self, pilot: &Pilot) -> Recovery {
        let mut plan = self.plan_rescue(pilot).into_iter();
        self.recover(pilot, |_| plan.next().unwrap())
    }

    fn plan_rescue(mut self, pilot: &Pilot) -> Vec<Command> {
        let mut commands = vec![];
        for _ in 0..DEADLINE_TICKS {
            if self.decision_due(pilot) {
                self.command = reference::decide(&self.body);
                commands.push(self.command);
            }
            self.advance(None);
        }
        commands
    }

    fn recover(mut self, pilot: &Pilot, mut decide: impl FnMut(&mut Self) -> Command) -> Recovery {
        let mut commands = vec![];
        let mut path = vec![self.body.pose()];
        let mut score = Score::new(path[0], self.body.touching());
        for _ in 0..DEADLINE_TICKS {
            if self.decision_due(pilot) {
                self.command = decide(&mut self);
                commands.push(self.command);
            }
            let contact = self.advance(None);
            let pose = self.body.pose();
            score.step(pose, contact, self.command);
            path.push(pose);
        }
        let distances_px = path
            .iter()
            .map(|pose| pose.position.length() * BUTTON_WIDTH_PX);
        Recovery {
            first_command: commands[0],
            peak_px: distances_px.reduce(f32::max).unwrap(),
            outcome: score.finish(),
            commands,
            path,
        }
    }
}

/// Codes shared with the page and with bench/.
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Verdict {
    Missed = 0,
    Recovered = 1,
    Possible = 2,
    Impossible = 3,
}

pub struct Trial {
    pub verdict: Verdict,
    pub flight: Recovery,
    pub rescue: Option<Recovery>,
}

impl Trial {
    pub fn run(release: FlightState, pilot: &Pilot) -> Self {
        let flight = release.fly(pilot);
        let rescue = if flight.outcome.success || no_lift(&release.body) {
            None
        } else {
            Some(release.rescue(pilot))
        };
        let verdict = match &rescue {
            Some(rescue) if rescue.outcome.success => Verdict::Possible,
            Some(_) => Verdict::Missed,
            None if flight.outcome.success => Verdict::Recovered,
            None => Verdict::Impossible,
        };
        Self {
            verdict,
            flight,
            rescue,
        }
    }
}
