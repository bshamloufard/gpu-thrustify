//! Training-only native batch. Each row owns the same scalar body used by replay.
use crate::physics::{Body, Command, Load, Pose, Vec2, HZ, PX};
use std::slice;

struct World {
    body: Body,
    change_at: u32,
    damage: u8,
    flip: bool,
    dwell: u32,
}

type Initial = [f32; 15];
type Sample = [f32; 23];

impl World {
    fn new(row: Initial) -> Self {
        let [x, y, vx, vy, angle, spin, w, h, g, mass, lx, ly, change, damage, flip] = row;
        let pose = Pose {
            p: Vec2::new(x, y),
            v: Vec2::new(vx, vy),
            angle,
            spin,
        };
        let mut body = Body::new(Vec2::new(w, h), pose);
        body.gravity = g;
        body.set_load(Load {
            mass,
            at: Vec2::new(lx, ly),
        });
        Self {
            body,
            change_at: change as u32,
            damage: damage as u8,
            flip: flip != 0.,
            dwell: 0,
        }
    }

    fn sample(&self, contact: bool, cost: f32) -> Sample {
        let b = self.body;
        let pose = b.pose();
        let mut row = [0.; 23];
        row[..6].copy_from_slice(&[
            pose.p.x, pose.p.y, pose.v.x, pose.v.y, pose.angle, pose.spin,
        ]);
        row[6..14].copy_from_slice(&[
            b.gravity / 5.,
            b.mass - 1.,
            b.q.x,
            b.q.y,
            b.half.x,
            b.half.y,
            u8::from(contact) as f32,
            self.dwell as f32 / HZ as f32,
        ]);
        for (i, flag) in row[14..22].iter_mut().enumerate() {
            *flag = ((b.broken >> i) & 1) as f32;
        }
        row[22] = cost;
        row
    }

    fn step_cost(&mut self, wall: bool) -> f32 {
        let pose = self.body.pose();
        let distance2 = pose.p.dot(pose.p);
        let speed2 = pose.v.dot(pose.v);
        let cos = pose.angle.cos();
        let close = !wall
            && distance2 <= (1. / PX).powi(2)
            && speed2 <= (2. / PX).powi(2)
            && cos >= 1_f32.to_radians().cos()
            && pose.spin.abs() <= 2_f32.to_radians();
        self.dwell = if close {
            (self.dwell + 1).min(HZ as u32)
        } else {
            0
        };
        let bounded = |square: f32, scale: f32| square / (scale * scale + square);
        0.35 * bounded(distance2, 1.)
            + 0.25 * bounded(distance2, 0.02)
            + 0.12 * bounded(speed2, 0.5)
            + 0.06 * (1. - cos)
            + 0.08 * bounded(pose.spin * pose.spin, 1.)
            + 0.05 * u8::from(wall) as f32
            - 0.02 * self.dwell as f32 / HZ as f32
    }

    fn advance(&mut self, start: u32, steps: u32, command: Command) -> Sample {
        let mut total = 0.;
        let mut contact = false;
        for tick in start..start + steps {
            if tick == self.change_at {
                self.body.broken = self.damage;
                if self.flip {
                    self.body.gravity *= -1.;
                }
            }
            let wall = self.body.step(command, None);
            contact |= wall;
            total += self.step_cost(wall) * (120. / HZ as f32);
        }
        self.sample(contact, total)
    }
}

pub struct Batch {
    worlds: Vec<World>,
    tick: u32,
}

/// # Safety
/// Supply distinct contiguous CPU buffers of n initialized input and output rows.
#[no_mangle]
pub unsafe extern "C" fn batch_create(
    n: usize,
    input: *const Initial,
    output: *mut Sample,
) -> *mut Batch {
    let input = unsafe { slice::from_raw_parts(input, n) };
    let output = unsafe { slice::from_raw_parts_mut(output, n) };
    let worlds: Vec<_> = input.iter().copied().map(World::new).collect();
    for (row, world) in output.iter_mut().zip(&worlds) {
        *row = world.sample(false, 0.);
    }
    Box::into_raw(Box::new(Batch { worlds, tick: 0 }))
}

/// # Safety
/// Use a live exclusive batch handle. Both buffers must be distinct and hold
/// one initialized row per world, with eight throttles in each input row.
#[no_mangle]
pub unsafe extern "C" fn batch_advance(
    handle: *mut Batch,
    steps: u32,
    commands: *const Command,
    output: *mut Sample,
) {
    let batch = unsafe { &mut *handle };
    let n = batch.worlds.len();
    let requests = unsafe { slice::from_raw_parts(commands, n) };
    let samples = unsafe { slice::from_raw_parts_mut(output, n) };
    for ((world, &command), row) in batch.worlds.iter_mut().zip(requests).zip(samples) {
        *row = world.advance(batch.tick, steps, command);
    }
    batch.tick += steps;
}

/// # Safety
/// Release each handle exactly once after its final use.
#[no_mangle]
pub unsafe extern "C" fn batch_free(handle: *mut Batch) {
    drop(unsafe { Box::from_raw(handle) });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cadence_grouping_preserves_motion_and_mid_command_events() {
        let row = [
            0., -1.74, 0., -4., 0., 0., 2., 2., -5., 0.25, 0.5, 0., 3., 8., 1.,
        ];
        let mut fast = World::new(row);
        let mut slow = World::new(row);
        let command = [0.3; 8];
        let mut touched = false;
        for tick in (0..240).step_by(4) {
            let a = fast.advance(tick, 2, command);
            let b = fast.advance(tick + 2, 2, command);
            let c = slow.advance(tick, 4, command);
            assert_eq!(fast.body, slow.body);
            assert_eq!(a[12].max(b[12]), c[12]);
            assert!((a[22] + b[22] - c[22]).abs() < 1e-6);
            touched |= c[12] > 0.;
        }
        assert_eq!(fast.body.gravity, 5.);
        assert_eq!(fast.body.broken, 8);
        assert!(touched);
    }
}
