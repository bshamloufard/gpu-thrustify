//! Did the button recover? Judged from raw consecutive poses on the physics clock.
use crate::physics::{
    is_valid_command, Command, Pose, Vec2, BUTTON_WIDTH_PX, JET_COUNT, TICKS_PER_SECOND,
};
use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

pub const HOLD_TICKS: u32 = TICKS_PER_SECOND;
pub const DEADLINE_TICKS: u32 = 5 * HOLD_TICKS;

// At huge angles the f32 remainder by TAU can look upright while the thrust points sideways.
pub(crate) const MAX_SIN: f32 = 0.018;
pub(crate) const MAX_COS: f32 = 1.00001;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Outcome {
    pub success: bool,
    #[serde(rename = "settled")]
    pub settled_tick: Option<u32>,
    pub invalid: bool,
    pub longest_hold: u32,
    pub blocked_steps: u32,
    pub error_px: f32,
    pub speed_px_s: f32,
    pub angle_deg: f32,
    pub spin_deg_s: f32,
    /// Largest error during the final second.
    pub drift_px: f32,
    /// Largest distance past the target along the initial approach.
    pub overshoot_px: f32,
    /// Throttle change per jet and second.
    pub chatter: f32,
}

#[derive(Default)]
pub struct Score {
    tick: u32,
    hold_ticks: u32,
    at_rest: bool,
    last_command: Option<Command>,
    approach: Option<Vec2>,
    outcome: Outcome,
}

impl Score {
    pub fn new(release: Pose, blocked: bool) -> Self {
        let mut score = Self::default();
        score.at_rest = score.measure(release) && !blocked;
        score
    }

    pub fn step(&mut self, end: Pose, blocked: bool, command: Command) {
        if self.tick >= DEADLINE_TICKS {
            return;
        }
        self.tick += 1;
        self.outcome.blocked_steps += u32::from(blocked);
        self.record_command(command);

        let was_at_rest = self.at_rest;
        self.at_rest = self.measure(end) && !blocked;
        if !(was_at_rest && self.at_rest) {
            self.hold_ticks = 0;
            return;
        }
        self.hold_ticks += 1;
        self.outcome.longest_hold = self.outcome.longest_hold.max(self.hold_ticks);
        if self.hold_ticks == HOLD_TICKS {
            self.outcome.settled_tick.get_or_insert(self.tick);
        }
    }

    pub fn settled(&self) -> bool {
        self.outcome.settled_tick.is_some() && !self.outcome.invalid
    }

    pub fn finish(self) -> Outcome {
        let mut outcome = self.outcome;
        if outcome.invalid {
            outcome.settled_tick = None;
        }
        outcome.success = outcome.settled_tick.is_some();
        if self.tick > 0 {
            outcome.chatter *= TICKS_PER_SECOND as f32 / (JET_COUNT as f32 * self.tick as f32);
        }
        outcome
    }

    fn record_command(&mut self, command: Command) {
        if !is_valid_command(&command) {
            self.outcome.invalid = true;
        } else if let Some(last_command) = self.last_command.replace(command) {
            for (before, after) in last_command.into_iter().zip(command) {
                self.outcome.chatter += (after - before).abs();
            }
        }
    }

    fn measure(&mut self, pose: Pose) -> bool {
        let error_px = pose.position.length() * BUTTON_WIDTH_PX;
        let speed_px_s = pose.velocity.length() * BUTTON_WIDTH_PX;
        let turn = pose.angle.abs() % TAU;
        let angle_deg = turn.min(TAU - turn).to_degrees();
        let spin_deg_s = pose.spin.abs().to_degrees();

        let outcome = &mut self.outcome;
        let finite = [error_px, speed_px_s, angle_deg, spin_deg_s]
            .into_iter()
            .all(f32::is_finite);
        if !finite {
            outcome.invalid = true;
            return false;
        }
        outcome.error_px = error_px;
        outcome.speed_px_s = speed_px_s;
        outcome.angle_deg = angle_deg;
        outcome.spin_deg_s = spin_deg_s;
        if self.tick >= DEADLINE_TICKS - HOLD_TICKS {
            outcome.drift_px = outcome.drift_px.max(error_px);
        }
        self.record_overshoot(pose.position);

        let (sin, cos) = pose.angle.sin_cos();
        error_px <= 1.
            && speed_px_s <= 2.
            && angle_deg <= 1.
            && spin_deg_s <= 2.
            && sin.abs() <= MAX_SIN
            && (0.999..=MAX_COS).contains(&cos)
    }

    fn record_overshoot(&mut self, position: Vec2) {
        let distance = position.length();
        // A centered release has no approach until it first departs.
        if distance == 0. {
            return;
        }
        let approach = self
            .approach
            .get_or_insert_with(|| -position * distance.recip());
        let overshoot_px = position.dot(*approach) * BUTTON_WIDTH_PX;
        self.outcome.overshoot_px = self.outcome.overshoot_px.max(overshoot_px);
    }
}
