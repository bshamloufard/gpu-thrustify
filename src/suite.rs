//! Deterministic, controller-agnostic inputs. No final seed is distributed.
use crate::physics::{Load, Pose, Vec2};
use serde::{Deserialize, Serialize};
use std::f32::consts::{PI, TAU};
use std::num::NonZeroU64;

mod factorial;
mod sealed;

pub const VERSION: u32 = 1;
const SIZES: [[f32; 2]; 10] = [
    [320., 568.],
    [390., 844.],
    [768., 1024.],
    [1366., 768.],
    [1920., 1080.],
    [2560., 1440.],
    [844., 390.],
    [568., 320.],
    [393., 853.],
    [933.5, 430.25],
];

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Family {
    Throw,
    Resize,
    Gravity,
    Jet,
    Load,
    Mixed,
    Surprise,
    Opening,
    Destruction,
}

pub const STANDARD: [Family; 6] = [
    Family::Throw,
    Family::Resize,
    Family::Gravity,
    Family::Jet,
    Family::Load,
    Family::Mixed,
];

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Split {
    Dev,
    Validation,
    Stress,
    Factorial,
    Final(NonZeroU64),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    pub version: u32,
    pub split: Split,
    pub family: Family,
    pub index: usize,
    pub seed: u64,
    pub size: [f32; 2],
    pub start: Pose,
    pub gravity: f32,
    pub events: Vec<Event>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub tick: u32,
    pub change: Change,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Change {
    Break(u8),
    Reverse,
    Resize([f32; 2]),
    Attach(Load),
    Power(bool),
    Grab(Vec2),
    Release,
}

pub fn half([w, h]: [f32; 2]) -> Vec2 {
    Vec2::new(w / 288., h / 288.)
}

struct Random(u64);
impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut x = self.0;
        x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
        x ^ (x >> 31)
    }
    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / 16777216.
    }
    fn signed(&mut self) -> f32 {
        2. * self.unit() - 1.
    }

    fn position(&mut self, extent: Vec2) -> Vec2 {
        Vec2::new(
            (extent.x - 0.57) * self.signed(),
            (extent.y - 0.57) * self.signed(),
        )
    }

    fn release(&mut self, extent: Vec2, max_speed: f32, octant: Option<usize>) -> Pose {
        let p = self.position(extent);
        let speed = max_speed * self.unit();
        let direction = self.unit();
        let turns = octant.map_or(direction, |n| (n as f32 + direction) / 8.);
        Pose {
            p,
            v: Vec2::new(speed, 0.).rotate(TAU * turns),
            angle: PI * self.signed(),
            spin: 2. * TAU * self.signed(),
        }
    }
}

pub fn groups(split: Split) -> Vec<(Family, usize)> {
    match split {
        Split::Dev => STANDARD
            .map(|f| (f, 64))
            .into_iter()
            .chain([(Family::Surprise, 100), (Family::Opening, 30)])
            .collect(),
        Split::Validation => STANDARD.map(|f| (f, 128)).to_vec(),
        Split::Stress => vec![(Family::Destruction, 256)],
        Split::Factorial => vec![(Family::Mixed, factorial::COUNT)],
        Split::Final(_) => STANDARD.map(|f| (f, sealed::PER_FAMILY)).to_vec(),
    }
}

pub fn cases(split: Split) -> Vec<Case> {
    groups(split)
        .into_iter()
        .flat_map(|(f, n)| (0..n).map(move |i| draw(split, f, i)))
        .collect()
}

pub(crate) fn canonical(case: &Case) -> Option<Case> {
    groups(case.split)
        .iter()
        .any(|&(f, n)| case.family == f && case.index < n)
        .then(|| draw(case.split, case.family, case.index))
}

fn draw(split: Split, family: Family, index: usize) -> Case {
    use Change::*;

    let phase = match split {
        Split::Dev => 0,
        Split::Validation => 1,
        Split::Stress => 2,
        Split::Factorial => return factorial::draw(index),
        Split::Final(key) => return sealed::draw(key, family, index),
    };
    let seed = ((phase as u64 + 1) << 48) | ((family as u64 + 1) << 32) | index as u64;
    let mut rng = Random(seed);
    let size = SIZES[index % SIZES.len()];
    let extent = half(size);
    let mut events = vec![];
    let mut start = Pose::default();
    let tick = 24 + phase * 80 + ((index / 10 % 13) as u32 * 6 + (rng.next() % 6) as u32);
    let jet = (index + index / 8) % 8;
    let mask = 1 << jet;
    let side = if (index / 8).is_multiple_of(2) {
        -0.5
    } else {
        0.5
    };
    let y = match (index / 16 + phase as usize) % 3 {
        0 => 0.,
        1 => 1. / 6.,
        _ => -1. / 6.,
    };
    let load = Load {
        mass: [0.05, 0.1, 0.2, 0.25][(index / 4 + index / 8) % 4],
        at: Vec2::new(side, y),
    };
    let mut gravity = if matches!(family, Family::Gravity | Family::Jet) && index % 2 == 1 {
        5.
    } else {
        -5.
    };
    let mut add = |tick, change| events.push(Event { tick, change });
    match family {
        Family::Throw => {
            start = rng.release(extent, 6., None);
            if index.is_multiple_of(4) {
                add(
                    0,
                    Grab(Vec2::new(rng.signed() * extent.x, rng.signed() * extent.y)),
                );
                add(12, Release);
            }
        }
        Family::Resize => add(
            tick,
            Resize(SIZES[(index + 1 + (rng.next() % 9) as usize) % 10]),
        ),
        Family::Gravity => add(tick, Reverse),
        Family::Jet => add(tick, Break(mask)),
        Family::Load => add(tick, Attach(load)),
        Family::Surprise => {
            start.p = Vec2::new(0.45 * rng.signed(), 0.45 * rng.signed());
            start.v = Vec2::new(rng.signed(), rng.signed());
            start.angle = 0.35 * rng.signed();
            start.spin = rng.signed();
            add(
                0,
                Attach(Load {
                    at: Vec2::new(side, 0.),
                    ..load
                }),
            );
            add(tick, Break(mask));
        }
        Family::Mixed => {
            start = rng.release(extent, 6., None);
            add(tick / 3, Attach(load));
            if index.is_multiple_of(2) {
                add(tick / 2, Reverse)
            }
            if index.is_multiple_of(3) {
                add(tick * 2 / 3, Resize(SIZES[(index + 3) % 10]))
            }
            add(tick, Break(mask));
        }
        Family::Opening => {
            add(0, Power(false));
            if index >= 20 {
                gravity = 5.
            }
            add(if index < 10 { 60 } else { 720 }, Power(true));
        }
        Family::Destruction => {
            start = rng.release(extent, 10., None);
            add(0, Attach(Load { mass: 0.4, ..load }));
            add(tick, Break(index as u8));
        }
    }
    Case {
        version: VERSION,
        split,
        family,
        index,
        seed,
        size,
        start,
        gravity,
        events,
    }
}
