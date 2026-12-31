use crate::physics::{Body, Command, TICKS_PER_SECOND};

type Decide<'a> = Box<dyn FnMut(&Body, Command) -> Command + 'a>;

pub struct Controller<'a> {
    pub decisions_per_second: u32,
    pub initial_command: Command,
    decide: Decide<'a>,
}

impl<'a> Controller<'a> {
    pub fn new(
        decisions_per_second: u32,
        decide: impl FnMut(&Body, Command) -> Command + 'a,
    ) -> Self {
        Self {
            decisions_per_second,
            initial_command: Command::default(),
            decide: Box::new(decide),
        }
    }

    pub fn decision_due(&self, tick: u32) -> bool {
        tick.is_multiple_of(TICKS_PER_SECOND / self.decisions_per_second)
    }

    pub fn decide(&mut self, body: &Body, last_command: Command) -> Command {
        (self.decide)(body, last_command)
    }
}
