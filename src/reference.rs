//! Full-information baseline. The pilot never sees the load, gravity and damage that it uses.
use crate::physics::{Body, Command, Vec2, JETS};
use std::f32::consts::TAU;

/// Keeps attitude ahead of position when the jets saturate.
const TORQUE_WEIGHT: f32 = 3.;

pub fn decide(body: &Body) -> Command {
    let pose = body.pose();
    let angle = pose.angle - TAU * (pose.angle / TAU).round();
    let angular_acceleration = (-90. * angle - 18. * pose.spin).clamp(-75., 75.);
    let target_velocity = pose.position * (-3.6 / (1. + pose.position.length()));
    let acceleration = (target_velocity - pose.velocity) * 9.;
    let acceleration = acceleration * (8. / acceleration.length()).min(1.);

    let offset = body.mass_offset;
    let swing = offset.perpendicular() * angular_acceleration - offset * pose.spin.powi(2);
    let against_gravity = acceleration - Vec2::new(0., body.gravity);
    let force = (against_gravity.rotate(-pose.angle) + swing) * body.mass;
    allocate(body, force, angular_acceleration * body.inertia)
}

/// Least squares over throttles between 0 and 1, by coordinate descent.
fn allocate(body: &Body, force: Vec2, torque: f32) -> Command {
    let weighted = |force: Vec2, torque: f32| [force.x, force.y, TORQUE_WEIGHT * torque];
    let jets = JETS.map(|jet| {
        let arm = jet.position - body.mass_offset;
        weighted(jet.full_force, arm.cross(jet.full_force))
    });
    let mut residual = weighted(force, torque);
    let mut command = Command::default();
    for _ in 0..32 {
        for (i, jet) in jets.into_iter().enumerate() {
            if body.is_broken(i) {
                continue;
            }
            let step = dot(jet, residual) / dot(jet, jet);
            let throttle = (command[i] + step).clamp(0., 1.);
            for axis in 0..3 {
                residual[axis] -= (throttle - command[i]) * jet[axis];
            }
            command[i] = throttle;
        }
        if dot(residual, residual) < 1e-11 {
            break;
        }
    }
    command
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
