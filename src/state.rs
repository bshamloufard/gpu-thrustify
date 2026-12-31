use crate::{
    physics::{Body, Command, Grab, Placement},
    pilot::{observe, Memory, Pilot},
};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct FlightState {
    pub body: Body,
    pub tick: u32,
    pub memory: Memory,
    #[serde(rename = "prior")]
    pub command: Command,
}

impl FlightState {
    pub fn new(body: Body, pilot: &Pilot) -> Self {
        Self {
            body,
            tick: 0,
            memory: pilot.initial_memory,
            command: pilot.initial_command,
        }
    }

    pub fn decision_due(&self, pilot: &Pilot) -> bool {
        self.tick.is_multiple_of(pilot.ticks_per_decision())
    }

    pub(crate) fn decide(&mut self, pilot: &Pilot) -> Command {
        pilot.decide(&observe(self.body.pose(), self.command), &mut self.memory)
    }

    pub fn step(&mut self, pilot: &Pilot, powered: bool, grab: Option<Grab>) -> bool {
        if !powered {
            self.command = Command::default();
        } else if self.decision_due(pilot) {
            self.command = self.decide(pilot);
        }
        self.advance(grab)
    }

    /// Keeps the placements before and after the last tick, because the page draws in between.
    pub fn step_frame(&mut self, pilot: &Pilot, ticks: u32, frame: &mut [Placement; 2]) {
        for tick in 1..=ticks {
            if tick == ticks {
                frame[0] = self.body.pose().placement();
            }
            self.step(pilot, true, None);
        }
        frame[1] = self.body.pose().placement();
    }

    pub(crate) fn advance(&mut self, grab: Option<Grab>) -> bool {
        self.tick += 1;
        self.body.step(self.command, grab)
    }
}
