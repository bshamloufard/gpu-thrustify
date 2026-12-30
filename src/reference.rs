//! Full-information baseline. No part of this solver is in the learned controller.
use crate::physics::{Body, Vec2};
use std::f32::consts::TAU;

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn allocate(body: &Body, force: Vec2, torque: f32) -> [f32; 8] {
    // Box-constrained least squares. Weight torque to avoid losing attitude
    // when simultaneous translation and rotation saturate the actuators.
    let mut residual = [force.x, force.y, 3. * torque];
    let columns: [_; 8] = std::array::from_fn(|i| {
        let [x, y, t] = body.wrench(i);
        [x, y, 3. * t]
    });
    let mut commands = [0.; 8];
    for _ in 0..32 {
        for (i, column) in columns.iter().enumerate() {
            if body.broken & (1 << i) != 0 {
                continue;
            }
            let step = dot(*column, residual) / dot(*column, *column);
            let next = (commands[i] + step).clamp(0., 1.);
            for j in 0..3 {
                residual[j] -= (next - commands[i]) * column[j];
            }
            commands[i] = next;
        }
        if dot(residual, residual) < 1e-11 {
            break;
        }
    }
    commands
}

pub fn request(body: &Body) -> [f32; 8] {
    let pose = body.pose();
    let angle = pose.angle - TAU * (pose.angle / TAU).round();
    let alpha = (-90. * angle - 18. * pose.spin).clamp(-75., 75.);
    let target_v = pose.p * (-3.6 / (1. + pose.p.length()));
    let accel = (target_v - pose.v) * 9.;
    let accel = accel * (8. / accel.length()).min(1.);
    let relative = body.q.perp() * alpha - body.q * pose.spin.powi(2);
    let force = (accel - Vec2::new(0., body.gravity)).rotate(-pose.angle) + relative;
    allocate(body, force * body.mass, alpha * body.inertia)
}
