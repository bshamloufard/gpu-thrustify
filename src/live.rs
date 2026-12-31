//! The flight that people play with.
mod action;
mod fling;

pub use action::{kind, Action};
use fling::fling;

use crate::{
    ball::Ball,
    physics::{Command, Grab, Vec2},
    pilot::Pilot,
    score::Score,
    state::FlightState,
};

pub struct LiveFlight {
    pub state: FlightState,
    pub powered: bool,
    pub grab: Option<Grab>,
    pub ball: Option<Ball>,
    pub release: FlightState,
    pub settled: bool,
    pub contact: bool,
    hit_since_release: bool,
    score: Score,
}

pub struct ShotPrediction {
    pub path: Vec<Vec2>,
    pub hits: bool,
}

impl LiveFlight {
    pub fn new(state: FlightState) -> Self {
        Self {
            state,
            powered: true,
            grab: None,
            ball: None,
            release: state,
            settled: false,
            contact: false,
            hit_since_release: false,
            score: Score::default(),
        }
    }

    pub fn apply(&mut self, action: Action) {
        let body = &mut self.state.body;
        match action {
            Action::TogglePower => {
                self.powered = !self.powered;
                if !self.powered {
                    self.state.command = Command::default();
                }
            }
            Action::ReverseGravity => body.gravity = -body.gravity,
            Action::BreakJets(broken_jets) => body.broken_jets = broken_jets,
            Action::Load(load) => body.set_load(load),
            Action::Grab(grab) => self.grab = Some(grab),
            Action::Release => self.grab = None,
            Action::Resize { half_viewport } => {
                body.resize(half_viewport);
                self.ball = None;
            }
            Action::Throw { velocity } => {
                body.apply_impulse(body.center_of_mass, velocity * body.mass)
            }
            Action::Fling { hand_velocity } => {
                if let Some(grab) = self.grab.take() {
                    fling(body, grab.grip, hand_velocity);
                }
            }
            Action::Shoot(ball) => return self.shoot(ball),
        }
        self.begin_recovery();
    }

    fn shoot(&mut self, ball: Ball) {
        if self.ball.is_none() && ball.active && !ball.overlaps(self.state.body.pose()) {
            self.ball = Some(ball);
        }
    }

    pub fn begin_recovery(&mut self) {
        let body = &self.state.body;
        self.score = Score::new(body.pose(), body.touching());
        self.release = self.state;
        self.settled = false;
        self.hit_since_release = false;
    }

    pub fn step(&mut self, pilot: &Pilot) {
        if self.hit_since_release && self.state.decision_due(pilot) {
            self.begin_recovery();
        }
        let before = self.state.body.pose();
        self.contact = self.state.step(pilot, self.powered, self.grab);
        if let Some(ball) = &mut self.ball {
            if ball.step(before, &mut self.state.body).is_some() {
                self.hit_since_release = true;
                self.settled = false;
            }
            if !ball.active {
                self.ball = None;
            }
        }
        if self.powered && self.grab.is_none() && !self.hit_since_release {
            self.score_tick(self.contact);
        }
    }

    pub fn step_with(&mut self, command: Command) {
        self.state.command = command;
        let contact = self.state.advance(None);
        self.score_tick(contact);
    }

    fn score_tick(&mut self, contact: bool) {
        self.score
            .step(self.state.body.pose(), contact, self.state.command);
        self.settled = self.score.settled();
    }

    pub fn predict_shot(&self, pilot: &Pilot, mut ball: Ball) -> ShotPrediction {
        let mut state = self.state;
        let mut path = vec![ball.position];
        let mut hits = false;
        while ball.active {
            let before = state.body.pose();
            state.step(pilot, self.powered, self.grab);
            hits = ball.step(before, &mut state.body).is_some();
            path.push(ball.position);
        }
        ShotPrediction { path, hits }
    }
}
