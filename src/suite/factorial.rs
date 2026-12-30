//! Public diagnostic crossing every supported fault and payload combination.
use super::{half, Case, Change, Event, Family, Random, Split, SIZES, VERSION};
use crate::physics::{Load, Vec2};

const MASSES: [f32; 4] = [0.05, 0.10, 0.20, 0.25];
const HEIGHTS: [f32; 3] = [0., 1. / 6., -1. / 6.];
const COMBINATIONS: usize = 8 * MASSES.len() * HEIGHTS.len() * 2 * 2 * 2;
pub(super) const COUNT: usize = 2 * COMBINATIONS;

pub(super) fn draw(index: usize) -> Case {
    let seed = (4 << 48) | ((Family::Mixed as u64 + 1) << 32) | index as u64;
    let mut rng = Random(seed);
    let viewport = (rng.next() % SIZES.len() as u64) as usize;
    let size = SIZES[viewport];
    let start = rng.release(half(size), 6., None);
    let late = index / COMBINATIONS;
    let tick = 24 + 80 * late as u32 + (rng.next() % 78) as u32;

    let jet = index % 8;
    let mass = MASSES[index / 8 % MASSES.len()];
    let placement = index / (8 * MASSES.len());
    let height = HEIGHTS[placement % HEIGHTS.len()];
    let flags = placement / HEIGHTS.len();
    let side = if flags & 1 == 0 { -0.5 } else { 0.5 };
    let load = Load {
        mass,
        at: Vec2::new(side, height),
    };

    let mut events = vec![];
    let mut add = |tick, change| events.push(Event { tick, change });
    add(tick / 3, Change::Attach(load));
    if flags & 2 != 0 {
        add(tick / 2, Change::Reverse);
    }
    if flags & 4 != 0 {
        let offset = 1 + (rng.next() % (SIZES.len() - 1) as u64) as usize;
        add(
            tick * 2 / 3,
            Change::Resize(SIZES[(viewport + offset) % SIZES.len()]),
        );
    }
    add(tick, Change::Break(1 << jet));
    Case {
        version: VERSION,
        split: Split::Factorial,
        family: Family::Mixed,
        index,
        seed,
        size,
        start,
        gravity: -5.,
        events,
    }
}
