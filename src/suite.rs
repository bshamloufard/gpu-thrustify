//! Reproducible cases, the same for every controller. The key of the final split stays secret.
mod factorial;
mod open;
mod random;
mod sealed;

use crate::physics::{Load, Pose, Vec2, GRAVITY, HALF_HEIGHT, HALF_WIDTH};
use serde::{Deserialize, Serialize};
use std::num::NonZeroU64;

pub const VERSION: u32 = 1;

const VIEWPORTS_PX: [[f32; 2]; 10] = [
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
const LOAD_MASSES: [f32; 4] = [0.05, 0.1, 0.2, 0.25];
const LOAD_SIDES: [f32; 2] = [-HALF_WIDTH, HALF_WIDTH];
const LOAD_HEIGHTS: [f32; 3] = [0., HALF_HEIGHT, -HALF_HEIGHT];
const MAX_THROW_SPEED: f32 = 6.;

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
    #[serde(rename = "size")]
    pub viewport_px: [f32; 2],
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

pub fn family_counts(split: Split) -> Vec<(Family, usize)> {
    let standard = |count| STANDARD.map(|family| (family, count)).to_vec();
    match split {
        Split::Dev => {
            let mut counts = standard(64);
            counts.extend([(Family::Surprise, 100), (Family::Opening, 30)]);
            counts
        }
        Split::Validation => standard(128),
        Split::Stress => vec![(Family::Destruction, 256)],
        Split::Factorial => vec![(Family::Mixed, factorial::COUNT)],
        Split::Final(_) => standard(sealed::PER_FAMILY),
    }
}

pub fn cases(split: Split) -> Vec<Case> {
    let mut cases = vec![];
    for (family, count) in family_counts(split) {
        cases.extend((0..count).map(|index| draw(split, family, index)));
    }
    cases
}

pub(crate) fn redraw(case: &Case) -> Option<Case> {
    let exists = family_counts(case.split)
        .into_iter()
        .any(|(family, count)| case.family == family && case.index < count);
    exists.then(|| draw(case.split, case.family, case.index))
}

fn draw(split: Split, family: Family, index: usize) -> Case {
    match split {
        Split::Dev => open::draw(split, 0, family, index),
        Split::Validation => open::draw(split, 1, family, index),
        Split::Stress => open::draw(split, 2, family, index),
        Split::Factorial => factorial::draw(3, index),
        Split::Final(key) => sealed::draw(key, family, index),
    }
}

fn public_seed(split_number: usize, family: Family, index: usize) -> u64 {
    ((split_number as u64 + 1) << 48) | ((family as u64 + 1) << 32) | index as u64
}

struct Mixture {
    load: Load,
    reverse: bool,
    resize: Option<[f32; 2]>,
    broken_jets: u8,
}

impl Case {
    fn new(split: Split, family: Family, index: usize, seed: u64, viewport_px: [f32; 2]) -> Self {
        Self {
            version: VERSION,
            split,
            family,
            index,
            seed,
            viewport_px,
            start: Pose::default(),
            gravity: -GRAVITY,
            events: vec![],
        }
    }

    fn add(&mut self, tick: u32, change: Change) {
        self.events.push(Event { tick, change });
    }

    fn add_mixture(&mut self, last_tick: u32, mixture: Mixture) {
        self.add(last_tick / 3, Change::Attach(mixture.load));
        if mixture.reverse {
            self.add(last_tick / 2, Change::Reverse);
        }
        if let Some(viewport_px) = mixture.resize {
            self.add(last_tick * 2 / 3, Change::Resize(viewport_px));
        }
        self.add(last_tick, Change::Break(mixture.broken_jets));
    }
}
