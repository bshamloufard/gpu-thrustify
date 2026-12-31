//! The final split. Nothing in development supplies its key.
use super::{
    random::Random, Case, Change, Family, Split, LOAD_MASSES, LOAD_SIDES, MAX_THROW_SPEED,
    VIEWPORTS_PX,
};
use crate::physics::{half_viewport, Load, Pose, Vec2, GRAVITY, JET_COUNT};
use std::num::NonZeroU64;

pub const PER_FAMILY: usize = 2000;
const FIRST_TICK: u32 = 264;

/// Properties that every family covers in equal shares.
struct Stratum {
    viewport: usize,
    jet: usize,
    mass: usize,
    upward: bool,
    grab: bool,
}

fn stratum(index: usize) -> Stratum {
    let viewport = index % VIEWPORTS_PX.len();
    let block = index / VIEWPORTS_PX.len();
    let jet = block % JET_COUNT;
    let cycle = block / JET_COUNT;
    Stratum {
        viewport,
        jet,
        mass: (cycle + jet + viewport / 2) % LOAD_MASSES.len(),
        upward: (cycle + viewport + jet).is_multiple_of(2),
        grab: (cycle + viewport + jet / 2).is_multiple_of(4),
    }
}

pub fn draw(key: NonZeroU64, family: Family, index: usize) -> Case {
    let stratum = stratum(index);
    let address = (family as usize * PER_FAMILY + index) as u64;
    let seed = Random(key.get() ^ address).next();
    let mut random = Random(seed);
    let viewport_px = VIEWPORTS_PX[stratum.viewport];
    let mut case = Case::new(Split::Final(key), family, index, seed, viewport_px);
    if stratum.upward {
        case.gravity = GRAVITY;
    }
    let disturbance = Disturbance {
        delay_ticks: random.below(96) as u32,
        load: Load {
            mass: LOAD_MASSES[stratum.mass],
            position: Vec2::new(
                LOAD_SIDES[random.below(2)],
                (random.below(3) as f32 - 1.) / 6.,
            ),
        },
        viewport_px: random.other_viewport_px(stratum.viewport),
        broken_jets: 1 << stratum.jet,
        grab: stratum.grab,
    };
    let half_viewport = half_viewport(viewport_px);
    case.start = match family {
        Family::Throw | Family::Mixed => {
            random.throw(half_viewport, MAX_THROW_SPEED, Some(stratum.jet))
        }
        _ => Pose {
            position: random.button_position(half_viewport),
            ..Pose::default()
        },
    };
    add_events(&mut case, disturbance, &mut random);
    case
}

struct Disturbance {
    delay_ticks: u32,
    load: Load,
    viewport_px: [f32; 2],
    broken_jets: u8,
    grab: bool,
}

fn add_events(case: &mut Case, disturbance: Disturbance, random: &mut Random) {
    let tick = FIRST_TICK + disturbance.delay_ticks;
    let load = Change::Attach(disturbance.load);
    let resize = Change::Resize(disturbance.viewport_px);
    let jet_loss = Change::Break(disturbance.broken_jets);
    match case.family {
        Family::Throw => {
            if disturbance.grab {
                let hand = random.hand_position(half_viewport(case.viewport_px));
                case.add(tick - 12, Change::Grab(hand));
                case.add(tick, Change::Release);
            }
        }
        Family::Resize => case.add(tick, resize),
        Family::Gravity => case.add(tick, Change::Reverse),
        Family::Jet => case.add(tick, jet_loss),
        Family::Load => case.add(tick, load),
        Family::Mixed => {
            let tick = FIRST_TICK + disturbance.delay_ticks % 32;
            case.add(tick, jet_loss);
            if random.one_in(2) {
                case.add(tick + 16, Change::Reverse);
            }
            if random.one_in(3) {
                case.add(tick + 32, resize);
            }
            case.add(tick + 64, load);
        }
        _ => unreachable!("only standard families have sealed cases"),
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
            let stratum = stratum(index);
            viewports[stratum.viewport] += 1;
            directions_by_jet[stratum.jet][usize::from(stratum.upward)] += 1;
            masses[stratum.mass] += 1;
            grabs += usize::from(stratum.grab);
        }
        assert_eq!(viewports, [200; 10]);
        assert_eq!(directions_by_jet, [[125; 2]; 8]);
        assert_eq!(masses, [500; 4]);
        assert_eq!(grabs, 500);
        assert_eq!(PER_FAMILY * crate::suite::STANDARD.len(), 12_000);
    }
}
