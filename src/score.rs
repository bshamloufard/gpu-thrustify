//! Score raw, consecutive geometric poses on the physics clock.
use crate::physics::{valid_command, Command, Pose, Vec2, HZ, PX};
use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

// Loose outer bounds on the rotation used to apply thrust. At huge angles
// f32 remainder by TAU alone can report upright while the jets point sideways.
pub(crate) const MAX_SIN: f32 = 0.018;
pub(crate) const MAX_COS: f32 = 1.00001;

pub const HOLD: u32 = HZ as u32;
pub const DEADLINE: u32 = 5 * HOLD;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Outcome {
    pub success: bool,
    /// First interval completing the hold, measured from the last disturbance.
    pub settled: Option<u32>,
    pub invalid: bool,
    pub longest_hold: u32,
    pub blocked_steps: u32,
    pub error_px: f32,
    pub speed_px_s: f32,
    pub angle_deg: f32,
    pub spin_deg_s: f32,
    /// Peak center error over the final second, including both endpoints.
    pub drift_px: f32,
    /// Peak excursion past the target along the initial approach axis.
    pub overshoot_px: f32,
    /// Total absolute throttle change per motor per second.
    pub chatter: f32,
}

#[derive(Default)]
pub struct Score {
    tick: u32,
    streak: u32,
    previous_valid: bool,
    previous_command: Option<Command>,
    approach: Option<Vec2>,
    outcome: Outcome,
}

impl Score {
    /// Supply the state at the boundary where the score clock starts.
    pub fn new(initial: Pose, blocked: bool) -> Self {
        let mut score = Self::default();
        score.previous_valid = score.sample(initial) && !blocked;
        score
    }

    fn sample(&mut self, pose: Pose) -> bool {
        let radius = pose.p.length();
        let error = radius * PX;
        let speed = pose.v.length() * PX;
        let rotation = pose.angle.abs() % TAU;
        let angle = rotation.min(TAU - rotation).to_degrees();
        let spin = pose.spin.abs().to_degrees();

        let result = &mut self.outcome;
        if ![error, speed, angle, spin].into_iter().all(f32::is_finite) {
            result.invalid = true;
            return false;
        }
        result.error_px = error;
        result.speed_px_s = speed;
        result.angle_deg = angle;
        result.spin_deg_s = spin;
        if self.tick >= DEADLINE - HOLD {
            result.drift_px = result.drift_px.max(error);
        }
        // A centered release has no approach axis until its first departure.
        if radius > 0.0 {
            let axis = self
                .approach
                .get_or_insert_with(|| -pose.p * radius.recip());
            result.overshoot_px = result.overshoot_px.max(pose.p.dot(*axis) * PX);
        }
        let (sin, cos) = pose.angle.sin_cos();
        error <= 1.0
            && speed <= 2.0
            && angle <= 1.0
            && spin <= 2.0
            && sin.abs() <= MAX_SIN
            && (0.999..=MAX_COS).contains(&cos)
    }

    /// Call once per physics interval. Block on any support, input or contact.
    pub fn step(&mut self, end: Pose, blocked: bool, requested: Command) {
        if self.tick >= DEADLINE {
            return;
        }
        self.tick += 1;
        let valid = self.sample(end) && !blocked;
        let result = &mut self.outcome;
        result.blocked_steps += u32::from(blocked);
        if !valid_command(&requested) {
            result.invalid = true;
        } else if let Some(previous) = self.previous_command.replace(requested) {
            for (before, after) in previous.into_iter().zip(requested) {
                result.chatter += (after - before).abs();
            }
        }

        if self.previous_valid && valid {
            self.streak += 1;
            result.longest_hold = result.longest_hold.max(self.streak);
            if self.streak == HOLD {
                result.settled.get_or_insert(self.tick);
            }
        } else {
            self.streak = 0;
        }
        self.previous_valid = valid;
    }

    pub fn recovered(&self) -> bool {
        self.outcome.settled.is_some() && !self.outcome.invalid
    }

    pub fn finish(self) -> Outcome {
        let mut result = self.outcome;
        if result.invalid {
            result.settled = None;
        }
        result.success = result.settled.is_some();
        if self.tick > 0 {
            result.chatter *= HZ as f32 / (8.0 * self.tick as f32);
        }
        result
    }
}
