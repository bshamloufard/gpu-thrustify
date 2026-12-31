//! Worlds for the training in Python, which owns the rows and reads them by position.
use crate::physics::{
    Body, Command, Load, Pose, Vec2, BUTTON_WIDTH_PX, GRAVITY, JET_COUNT, TICKS_PER_SECOND,
};
use std::{array, slice};

const COST_PER_TICK: f32 = 120. / TICKS_PER_SECOND as f32;

#[derive(Clone, Copy)]
#[repr(C)]
pub struct Release {
    pose: Pose,
    half_viewport: Vec2,
    gravity: f32,
    load: Load,
    change_tick: f32,
    broken_by_change: f32,
    reversed_by_change: f32,
}

#[repr(C)]
pub struct Sample {
    pose: Pose,
    gravity: f32,
    load_mass: f32,
    mass_offset: Vec2,
    half_viewport: Vec2,
    contact: f32,
    hold_seconds: f32,
    broken_jets: [f32; JET_COUNT],
    cost: f32,
}

pub struct Batch {
    worlds: Vec<World>,
    tick: u32,
}

/// # Safety
/// `releases` and `samples` must be distinct buffers with one row per world.
#[no_mangle]
pub unsafe extern "C" fn batch_create(
    count: usize,
    releases: *const Release,
    samples: *mut Sample,
) -> *mut Batch {
    let releases = unsafe { slice::from_raw_parts(releases, count) };
    let samples = unsafe { slice::from_raw_parts_mut(samples, count) };
    let worlds: Vec<_> = releases.iter().map(World::new).collect();
    for (world, sample) in worlds.iter().zip(samples) {
        *sample = world.sample(false, 0.);
    }
    Box::into_raw(Box::new(Batch { worlds, tick: 0 }))
}

/// # Safety
/// `batch` must be a live handle that nobody else uses. `commands` and `samples` must be distinct
/// buffers with one row per world.
#[no_mangle]
pub unsafe extern "C" fn batch_advance(
    batch: *mut Batch,
    ticks: u32,
    commands: *const Command,
    samples: *mut Sample,
) {
    let batch = unsafe { &mut *batch };
    let count = batch.worlds.len();
    let commands = unsafe { slice::from_raw_parts(commands, count) };
    let samples = unsafe { slice::from_raw_parts_mut(samples, count) };
    for ((world, &command), sample) in batch.worlds.iter_mut().zip(commands).zip(samples) {
        *sample = world.advance(batch.tick, ticks, command);
    }
    batch.tick += ticks;
}

/// # Safety
/// `batch` must be a live handle, which this call ends.
#[no_mangle]
pub unsafe extern "C" fn batch_free(batch: *mut Batch) {
    drop(unsafe { Box::from_raw(batch) });
}

struct World {
    body: Body,
    change_tick: u32,
    broken_by_change: u8,
    reversed_by_change: bool,
    hold_ticks: u32,
}

impl World {
    fn new(release: &Release) -> Self {
        let mut body = Body::new(release.half_viewport, release.pose);
        body.gravity = release.gravity;
        body.set_load(release.load);
        Self {
            body,
            change_tick: release.change_tick as u32,
            broken_by_change: release.broken_by_change as u8,
            reversed_by_change: release.reversed_by_change != 0.,
            hold_ticks: 0,
        }
    }

    fn advance(&mut self, start_tick: u32, ticks: u32, command: Command) -> Sample {
        let mut cost = 0.;
        let mut touched = false;
        for tick in start_tick..start_tick + ticks {
            if tick == self.change_tick {
                self.body.broken_jets = self.broken_by_change;
                if self.reversed_by_change {
                    self.body.gravity *= -1.;
                }
            }
            let contact = self.body.step(command, None);
            let pose = self.body.pose();
            if !contact && is_at_rest(pose) {
                self.hold_ticks = (self.hold_ticks + 1).min(TICKS_PER_SECOND);
            } else {
                self.hold_ticks = 0;
            }
            touched |= contact;
            cost += self.cost(pose, contact) * COST_PER_TICK;
        }
        self.sample(touched, cost)
    }

    fn cost(&self, pose: Pose, contact: bool) -> f32 {
        let distance_squared = pose.position.dot(pose.position);
        let speed_squared = pose.velocity.dot(pose.velocity);
        0.35 * saturate(distance_squared, 1.)
            + 0.25 * saturate(distance_squared, 0.02)
            + 0.12 * saturate(speed_squared, 0.5)
            + 0.06 * (1. - pose.angle.cos())
            + 0.08 * saturate(pose.spin * pose.spin, 1.)
            + 0.05 * f32::from(contact)
            - 0.02 * self.hold_ticks as f32 / TICKS_PER_SECOND as f32
    }

    fn sample(&self, contact: bool, cost: f32) -> Sample {
        let body = &self.body;
        Sample {
            pose: body.pose(),
            gravity: body.gravity / GRAVITY,
            load_mass: body.mass - 1.,
            mass_offset: body.mass_offset,
            half_viewport: body.half_viewport,
            contact: f32::from(contact),
            hold_seconds: self.hold_ticks as f32 / TICKS_PER_SECOND as f32,
            broken_jets: array::from_fn(|jet| f32::from(body.is_broken(jet))),
            cost,
        }
    }
}

fn is_at_rest(pose: Pose) -> bool {
    pose.position.dot(pose.position) <= (1. / BUTTON_WIDTH_PX).powi(2)
        && pose.velocity.dot(pose.velocity) <= (2. / BUTTON_WIDTH_PX).powi(2)
        && pose.angle.cos() >= 1_f32.to_radians().cos()
        && pose.spin.abs() <= 2_f32.to_radians()
}

fn saturate(square: f32, scale: f32) -> f32 {
    square / (scale * scale + square)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decision_cadence_changes_neither_motion_nor_cost() {
        let release = Release {
            pose: Pose {
                position: Vec2::new(0., -1.74),
                velocity: Vec2::new(0., -4.),
                ..Pose::default()
            },
            half_viewport: Vec2::new(2., 2.),
            gravity: -GRAVITY,
            load: Load {
                mass: 0.25,
                position: Vec2::new(0.5, 0.),
            },
            change_tick: 3.,
            broken_by_change: 8.,
            reversed_by_change: 1.,
        };
        let mut fast = World::new(&release);
        let mut slow = World::new(&release);
        let command = [0.3; JET_COUNT];
        let mut touched = false;
        for tick in (0..240).step_by(4) {
            let first = fast.advance(tick, 2, command);
            let second = fast.advance(tick + 2, 2, command);
            let both = slow.advance(tick, 4, command);
            assert_eq!(fast.body, slow.body);
            assert_eq!(first.contact.max(second.contact), both.contact);
            assert!((first.cost + second.cost - both.cost).abs() < 1e-6);
            touched |= both.contact > 0.;
        }
        assert_eq!(fast.body.gravity, GRAVITY);
        assert_eq!(fast.body.broken_jets, 8);
        assert!(touched);
    }
}
