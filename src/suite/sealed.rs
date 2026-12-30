//! Final allocation only. No development path supplies a key.
use super::{half, Case, Change, Event, Family, Random, Split, SIZES, VERSION};
use crate::physics::{Load, Pose, Vec2};
use std::num::NonZeroU64;

pub(super) const PER_FAMILY: usize = 2000;

struct Stratum {
    viewport: usize,
    jet: usize,
    mass: usize,
    upward: bool,
    grab: bool,
}

fn allocation(index: usize) -> Stratum {
    let viewport = index % SIZES.len();
    let block = index / SIZES.len();
    let jet = block % 8;
    let cycle = block / 8;
    Stratum {
        viewport,
        jet,
        mass: (cycle + jet + viewport / 2) % 4,
        upward: (cycle + viewport + jet).is_multiple_of(2),
        grab: (cycle + viewport + jet / 2).is_multiple_of(4),
    }
}

pub(super) fn draw(key: NonZeroU64, family: Family, index: usize) -> Case {
    use Change::*;
    let slot = allocation(index);
    let address = (family as usize * PER_FAMILY + index) as u64;
    let seed = Random(key.get() ^ address).next();
    let mut rng = Random(seed);
    let size = SIZES[slot.viewport];
    let extent = half(size);
    let mut start = Pose::default();
    let mut events = Vec::new();
    let mut add = |tick, change| events.push(Event { tick, change });
    let tick = 264 + (rng.next() % 96) as u32;
    let mask = 1 << slot.jet;
    let load = Load {
        mass: [0.05, 0.1, 0.2, 0.25][slot.mass],
        at: Vec2::new(
            if rng.next().is_multiple_of(2) {
                -0.5
            } else {
                0.5
            },
            ((rng.next() % 3) as f32 - 1.) / 6.,
        ),
    };
    let resize = SIZES[(slot.viewport + 1 + (rng.next() % 9) as usize) % SIZES.len()];
    if matches!(family, Family::Throw | Family::Mixed) {
        start = rng.release(extent, 6., Some(slot.jet));
    } else {
        // A stationary start sampled inside the walls avoids repeated trials
        // when two cases share a viewport, timing tick and gravity sign.
        start.p = rng.position(extent);
    }
    match family {
        Family::Throw if slot.grab => {
            add(
                tick - 12,
                Grab(Vec2::new(rng.signed() * extent.x, rng.signed() * extent.y)),
            );
            add(tick, Release);
        }
        Family::Throw => (),
        Family::Resize => add(tick, Resize(resize)),
        Family::Gravity => add(tick, Reverse),
        Family::Jet => add(tick, Break(mask)),
        Family::Load => add(tick, Attach(load)),
        Family::Mixed => {
            let cut = 264 + (tick - 264) % 32;
            add(cut, Break(mask));
            if rng.next().is_multiple_of(2) {
                add(cut + 16, Reverse)
            }
            if rng.next().is_multiple_of(3) {
                add(cut + 32, Resize(resize))
            }
            add(cut + 64, Attach(load));
        }
        _ => unreachable!("only standard families have sealed slots"),
    }
    Case {
        version: VERSION,
        split: Split::Final(key),
        family,
        index,
        seed,
        size,
        start,
        gravity: if slot.upward { 5. } else { -5. },
        events,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allocation_balances_marginals_without_drawing_any_trials() {
        let mut viewports = [0; 10];
        let mut directions_by_jet = [[0; 2]; 8];
        let mut masses = [0; 4];
        let mut grabs = 0;
        for index in 0..PER_FAMILY {
            let s = allocation(index);
            viewports[s.viewport] += 1;
            directions_by_jet[s.jet][usize::from(s.upward)] += 1;
            masses[s.mass] += 1;
            grabs += usize::from(s.grab);
        }
        assert_eq!(viewports, [200; 10]);
        assert_eq!(directions_by_jet, [[125; 2]; 8]);
        assert_eq!(masses, [500; 4]);
        assert_eq!(grabs, 500);
        assert_eq!(PER_FAMILY * crate::suite::STANDARD.len(), 12_000);
    }
}
