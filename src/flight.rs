//! Flies the cases of a suite. A recorded flight can be checked without its controller.
use crate::{
    controller::Controller,
    physics::{
        half_viewport, is_valid_command, Body, Command, Grab, Pose, Vec2, BUTTON_WIDTH_PX,
        JET_COUNT, TICKS_PER_SECOND,
    },
    score::{Outcome, Score, DEADLINE_TICKS},
    suite::{redraw, Case, Change},
};
use serde::{Deserialize, Serialize};

const CASE_GRIP: Vec2 = Vec2::new(0.3, 0.);
const IDLE_TICKS: u32 = 60 * TICKS_PER_SECOND;

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Flight {
    pub case: Case,
    #[serde(rename = "hz")]
    pub decisions_per_second: u32,
    #[serde(rename = "requests")]
    pub commands: Vec<Command>,
    pub release: Pose,
    pub outcome: Outcome,
}

impl Flight {
    pub fn verify(&self) -> bool {
        if !matches!(self.decisions_per_second, 60 | 120) {
            return false;
        }
        let Some(case) = redraw(&self.case) else {
            return false;
        };
        let mut commands = self.commands.iter().copied();
        let replay = Controller::new(self.decisions_per_second, |_, _| {
            commands.next().unwrap_or([f32::NAN; JET_COUNT])
        });
        let flight = fly(case, replay);
        !flight.outcome.invalid && flight == *self
    }
}

pub fn fly(case: Case, mut controller: Controller) -> Flight {
    assert!(matches!(controller.decisions_per_second, 60 | 120));
    let mut world = World::new(&case, controller.initial_command);
    let mut commands = vec![];
    let mut release = case.start;
    let mut score = Score::default();
    let release_tick = case.events.last().map_or(0, |event| event.tick);
    for tick in 0..release_tick + DEADLINE_TICKS {
        for event in case.events.iter().filter(|event| event.tick == tick) {
            world.apply(&event.change);
        }
        if tick == release_tick {
            release = world.body.pose();
            score = Score::new(release, world.grab.is_some() || world.body.touching());
        }
        if world.powered && controller.decision_due(tick) {
            world.command = controller.decide(&world.body, world.command);
            if !is_valid_command(&world.command) {
                score.step(world.body.pose(), true, world.command);
                break;
            }
            commands.push(world.command);
        }
        let contact = world.body.step(world.command, world.grab);
        if tick >= release_tick {
            let blocked = contact || world.grab.is_some();
            score.step(world.body.pose(), blocked, world.command);
        }
    }
    Flight {
        case,
        decisions_per_second: controller.decisions_per_second,
        commands,
        release,
        outcome: score.finish(),
    }
}

struct World {
    body: Body,
    command: Command,
    powered: bool,
    grab: Option<Grab>,
}

impl World {
    fn new(case: &Case, command: Command) -> Self {
        let mut body = Body::new(half_viewport(case.viewport_px), case.start);
        body.gravity = case.gravity;
        Self {
            body,
            command,
            powered: true,
            grab: None,
        }
    }

    fn apply(&mut self, change: &Change) {
        match *change {
            Change::Break(broken_jets) => self.body.broken_jets = broken_jets,
            Change::Reverse => self.body.gravity = -self.body.gravity,
            Change::Resize(viewport_px) => self.body.resize(half_viewport(viewport_px)),
            Change::Attach(load) => self.body.set_load(load),
            Change::Power(powered) => {
                self.powered = powered;
                if !powered {
                    self.command = Command::default();
                }
            }
            Change::Grab(hand) => {
                self.grab = Some(Grab {
                    grip: CASE_GRIP,
                    hand,
                })
            }
            Change::Release => self.grab = None,
        }
    }
}

/// Peak distance from the target while hovering there for a minute. None after a fault.
pub fn idle_drift_px(mut controller: Controller) -> Option<f32> {
    let mut body = Body::default();
    let mut command = controller.initial_command;
    let mut peak_px = 0f32;
    for tick in 0..IDLE_TICKS {
        if controller.decision_due(tick) {
            command = controller.decide(&body, command);
        }
        if !is_valid_command(&command) {
            return None;
        }
        body.step(command, None);
        let distance_px = body.pose().position.length() * BUTTON_WIDTH_PX;
        if !distance_px.is_finite() {
            return None;
        }
        peak_px = peak_px.max(distance_px);
    }
    Some(peak_px)
}
