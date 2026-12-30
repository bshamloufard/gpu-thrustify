//! Single-button runtime and independently replayable challenge boundary.
use crate::{
    ball::Ball,
    physics::{Body, Command, Grab, Pose, Vec2},
    pilot::{observe, Memory, Pilot},
    score::Score,
};

mod recovery;
pub use recovery::{challenge, Recovery, Trial};

/// Stable event codes shared with the browser replay stream.
pub mod event {
    pub const POWER: u32 = 0;
    pub const GRAVITY: u32 = 1;
    pub const MASK: u32 = 2;
    pub const LOAD: u32 = 3;
    pub const GRAB: u32 = 4;
    pub const RELEASE: u32 = 5;
    pub const RESIZE: u32 = 6;
    pub const LEGACY_SHOT: u32 = 7;
    pub const THROW: u32 = 8;
    pub const SHOT: u32 = 9;
    pub const FLING: u32 = 10;
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct State {
    pub body: Body,
    pub tick: u32,
    #[serde(rename = "memory")]
    pub hidden: Memory,
    #[serde(rename = "prior")]
    pub requested: Command,
}

impl State {
    pub fn new(pilot: &Pilot, half: Vec2) -> Self {
        Self::from_body(Body::new(half, Pose::default()), pilot)
    }

    pub fn from_body(body: Body, pilot: &Pilot) -> Self {
        Self {
            body,
            hidden: pilot.initial,
            requested: pilot.prior,
            tick: 0,
        }
    }

    pub fn decision_due(&self, pilot: &Pilot) -> bool {
        self.tick.is_multiple_of(pilot.period())
    }

    fn request(&mut self, pilot: &Pilot) -> Command {
        pilot.request(&observe(self.body.pose(), self.requested), &mut self.hidden)
    }

    fn integrate(&mut self, grab: Option<Grab>) -> bool {
        self.tick += 1;
        self.body.step(self.requested, grab)
    }

    pub fn step(&mut self, pilot: &Pilot, powered: bool, grab: Option<Grab>) -> bool {
        if !powered {
            self.requested = Command::default();
        } else if self.decision_due(pilot) {
            self.requested = self.request(pilot);
        }
        self.integrate(grab)
    }
}

pub struct Live {
    pub state: State,
    pub powered: bool,
    pub grab: Option<Grab>,
    pub ball: Option<Ball>,
    pub release: State,
    pub held: bool,
    pub contact: bool,
    after_impact: bool,
    score: Score,
}

impl Live {
    pub fn new(state: State) -> Self {
        Self {
            state,
            powered: true,
            grab: None,
            ball: None,
            release: state,
            held: false,
            contact: false,
            after_impact: false,
            score: Score::default(),
        }
    }

    pub fn disturb(&mut self) {
        self.release = self.state;
        self.score = Score::new(self.state.body.pose(), self.state.body.touching());
        self.held = false;
        self.after_impact = false;
    }

    /// Match the hand along its travel direction with one impulse at the
    /// original grip. Only close the gap left by the spring during a fast flick.
    pub fn fling(&mut self, hand: Vec2) {
        const LIMIT: f32 = 6.;
        let Some(grab) = self.grab.take() else { return };
        let speed = hand.length();
        if !(0.75..=LIMIT + 1e-5).contains(&speed) {
            return;
        }
        let direction = hand * speed.recip();
        let body = &mut self.state.body;
        let offset = body.q.rotate(body.angle);
        let arm = (grab.at - body.q).rotate(body.angle);
        let grip_speed = body.velocity_at(arm).dot(direction);
        let lever = arm.cross(direction);
        let turn = lever / body.inertia;
        let inverse_mass = body.mass.recip() + lever * turn;
        let mut impulse = (speed.min(LIMIT) - grip_speed).max(0.) / inverse_mass;

        // Bound the change in visible velocity and spin without clamping any
        // momentum already present or adding a compensating torque.
        let response = direction * body.mass.recip() - offset.perp() * turn;
        let velocity = body.pose().v;
        let response_speed = response.length();
        let axis = response * response_speed.recip();
        let transverse = velocity.cross(axis);
        let along = (LIMIT * LIMIT - transverse * transverse).max(0.).sqrt();
        let speed_room = (along - velocity.dot(axis)).max(0.);
        impulse = impulse
            .min(LIMIT * body.mass)
            .min(speed_room / response_speed);
        if turn != 0. {
            let spin_room = (12. - body.spin * turn.signum()).max(0.);
            impulse = impulse.min(spin_room / turn.abs());
        }
        body.impulse(body.c + arm, direction * impulse);
    }

    pub fn external_step(&mut self, requested: Command) {
        self.state.requested = requested;
        let contact = self.state.integrate(None);
        self.score_interval(contact);
    }

    fn score_interval(&mut self, contact: bool) {
        self.score
            .step(self.state.body.pose(), contact, self.state.requested);
        self.held = self.score.recovered();
    }

    /// Project a release now, assuming no further input. The pilot and its
    /// previous commands advance only on the private copy.
    pub fn predict_shot(&self, pilot: &Pilot, mut ball: Ball, mut plot: impl FnMut(Vec2)) -> bool {
        let mut state = self.state;
        plot(ball.p);
        while ball.active {
            let before = state.body.pose();
            state.step(pilot, self.powered, self.grab);
            let hit = ball.step(before, &mut state.body);
            plot(ball.p);
            if hit.is_some() {
                return true;
            }
        }
        false
    }

    pub fn advance(&mut self, pilot: &Pilot) {
        if self.after_impact && self.state.decision_due(pilot) {
            self.disturb();
        }
        let before = self.state.body.pose();
        self.contact = self.state.step(pilot, self.powered, self.grab);
        if let Some(ball) = &mut self.ball {
            if ball.step(before, &mut self.state.body).is_some() {
                self.after_impact = true;
                self.held = false;
            }
            if !ball.active {
                self.ball = None;
            }
        }
        if self.powered && self.grab.is_none() && !self.after_impact {
            self.score_interval(self.contact);
        }
    }
}
