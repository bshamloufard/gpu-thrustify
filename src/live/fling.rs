//! One push at the grip, so that the button leaves as fast as the hand that lets go of it.
use crate::physics::{Body, Vec2};

const MIN_HAND_SPEED: f32 = 0.75;
const MAX_SPEED: f32 = 6.;
const MAX_SPIN: f32 = 12.;

pub fn fling(body: &mut Body, grip: Vec2, hand_velocity: Vec2) {
    let hand_speed = hand_velocity.length();
    // The page scales fast hands down to the limit, which can round up.
    if !(MIN_HAND_SPEED..=MAX_SPEED + 1e-5).contains(&hand_speed) {
        return;
    }
    let direction = hand_velocity * hand_speed.recip();
    let arm = (grip - body.mass_offset).rotate(body.angle);
    let lever = arm.cross(direction);
    let spin_gain = lever / body.inertia;

    let missing_speed = hand_speed.min(MAX_SPEED) - body.velocity_at(arm).dot(direction);
    let grip_speed_gain = body.mass.recip() + lever * spin_gain;
    let impulse = (missing_speed.max(0.) / grip_speed_gain)
        .min(MAX_SPEED * body.mass)
        .min(impulse_to_max_speed(body, direction, spin_gain))
        .min(impulse_to_max_spin(body, spin_gain));
    body.apply_impulse(body.center_of_mass + arm, direction * impulse);
}

fn impulse_to_max_speed(body: &Body, direction: Vec2, spin_gain: f32) -> f32 {
    let offset = body.mass_offset.rotate(body.angle);
    let velocity_gain = direction * body.mass.recip() - offset.perpendicular() * spin_gain;
    let speed_gain = velocity_gain.length();
    let axis = velocity_gain * speed_gain.recip();
    let velocity = body.pose().velocity;
    let sideways = velocity.cross(axis);
    let limit = (MAX_SPEED * MAX_SPEED - sideways * sideways).max(0.).sqrt();
    (limit - velocity.dot(axis)).max(0.) / speed_gain
}

fn impulse_to_max_spin(body: &Body, spin_gain: f32) -> f32 {
    if spin_gain == 0. {
        return f32::INFINITY;
    }
    (MAX_SPIN - body.spin * spin_gain.signum()).max(0.) / spin_gain.abs()
}
