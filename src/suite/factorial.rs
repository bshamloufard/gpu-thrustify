//! Diagnostic split with every combination of jet, load, reversal, resize and timing once.
use super::{
    public_seed, random::Random, Case, Family, Mixture, Split, LOAD_HEIGHTS, LOAD_MASSES,
    LOAD_SIDES, MAX_THROW_SPEED, VIEWPORTS_PX,
};
use crate::physics::{half_viewport, Load, Vec2, JET_COUNT};

const LOADS: usize = LOAD_MASSES.len() * LOAD_HEIGHTS.len() * LOAD_SIDES.len();
const REVERSALS: usize = 2;
const RESIZES: usize = 2;
const TIMINGS: usize = 2;
pub const COUNT: usize = JET_COUNT * LOADS * REVERSALS * RESIZES * TIMINGS;

pub fn draw(split_number: usize, index: usize) -> Case {
    let family = Family::Mixed;
    let seed = public_seed(split_number, family, index);
    let mut random = Random(seed);
    let viewport = random.below(VIEWPORTS_PX.len());
    let viewport_px = VIEWPORTS_PX[viewport];
    let mut case = Case::new(Split::Factorial, family, index, seed, viewport_px);
    case.start = random.throw(half_viewport(viewport_px), MAX_THROW_SPEED, None);

    // The index counts through all combinations, one digit per property.
    let mut rest = index;
    let mut digit = |base| {
        let digit = rest % base;
        rest /= base;
        digit
    };
    let broken_jets = 1 << digit(JET_COUNT);
    let mass = LOAD_MASSES[digit(LOAD_MASSES.len())];
    let height = LOAD_HEIGHTS[digit(LOAD_HEIGHTS.len())];
    let side = LOAD_SIDES[digit(LOAD_SIDES.len())];
    let reverse = digit(REVERSALS) == 1;
    let resizes = digit(RESIZES) == 1;
    let timing = digit(TIMINGS);

    let last_tick = (24 + 80 * timing + random.below(78)) as u32;
    let mixture = Mixture {
        load: Load {
            mass,
            position: Vec2::new(side, height),
        },
        reverse,
        resize: resizes.then(|| random.other_viewport_px(viewport)),
        broken_jets,
    };
    case.add_mixture(last_tick, mixture);
    case
}
