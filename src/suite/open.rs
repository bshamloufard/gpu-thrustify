//! Development, validation and stress cases. Each split has its own seeds and event times.
use super::{
    public_seed, random::Random, Case, Change, Family, Mixture, Split, LOAD_HEIGHTS, LOAD_MASSES,
    LOAD_SIDES, MAX_THROW_SPEED, VIEWPORTS_PX,
};
use crate::physics::{half_viewport, Load, Pose, Vec2, GRAVITY};

const MAX_DESTRUCTION_SPEED: f32 = 10.;

pub fn draw(split: Split, split_number: usize, family: Family, index: usize) -> Case {
    let seed = public_seed(split_number, family, index);
    let mut random = Random(seed);
    let viewport_px = VIEWPORTS_PX[index % VIEWPORTS_PX.len()];
    let mut case = Case::new(split, family, index, seed, viewport_px);
    let tick = (24 + 80 * split_number + 6 * (index / 10 % 13) + random.below(6)) as u32;
    let load = Load {
        mass: LOAD_MASSES[(index / 4 + index / 8) % 4],
        position: Vec2::new(
            LOAD_SIDES[index / 8 % 2],
            LOAD_HEIGHTS[(index / 16 + split_number) % 3],
        ),
    };
    case.gravity = initial_gravity(family, index);
    case.start = start_pose(family, half_viewport(viewport_px), &mut random);
    add_events(&mut case, tick, load, &mut random);
    case
}

fn initial_gravity(family: Family, index: usize) -> f32 {
    let upward = match family {
        Family::Gravity | Family::Jet => index % 2 == 1,
        Family::Opening => index >= 20,
        _ => false,
    };
    if upward {
        GRAVITY
    } else {
        -GRAVITY
    }
}

fn start_pose(family: Family, half_viewport: Vec2, random: &mut Random) -> Pose {
    match family {
        Family::Throw | Family::Mixed => random.throw(half_viewport, MAX_THROW_SPEED, None),
        Family::Destruction => random.throw(half_viewport, MAX_DESTRUCTION_SPEED, None),
        Family::Surprise => Pose {
            position: Vec2::new(
                0.45 * random.between_minus_1_and_1(),
                0.45 * random.between_minus_1_and_1(),
            ),
            velocity: Vec2::new(
                random.between_minus_1_and_1(),
                random.between_minus_1_and_1(),
            ),
            angle: 0.35 * random.between_minus_1_and_1(),
            spin: random.between_minus_1_and_1(),
        },
        _ => Pose::default(),
    }
}

fn add_events(case: &mut Case, tick: u32, load: Load, random: &mut Random) {
    let index = case.index;
    let broken_jets = 1 << ((index + index / 8) % 8);
    match case.family {
        Family::Throw => {
            if index.is_multiple_of(4) {
                let hand = random.hand_position(half_viewport(case.viewport_px));
                case.add(0, Change::Grab(hand));
                case.add(12, Change::Release);
            }
        }
        Family::Resize => {
            let viewport_px = random.other_viewport_px(index % VIEWPORTS_PX.len());
            case.add(tick, Change::Resize(viewport_px));
        }
        Family::Gravity => case.add(tick, Change::Reverse),
        Family::Jet => case.add(tick, Change::Break(broken_jets)),
        Family::Load => case.add(tick, Change::Attach(load)),
        Family::Mixed => {
            let viewport_px = VIEWPORTS_PX[(index + 3) % VIEWPORTS_PX.len()];
            let mixture = Mixture {
                load,
                reverse: index.is_multiple_of(2),
                resize: index.is_multiple_of(3).then_some(viewport_px),
                broken_jets,
            };
            case.add_mixture(tick, mixture);
        }
        Family::Surprise => {
            let position = Vec2::new(load.position.x, 0.);
            case.add(0, Change::Attach(Load { position, ..load }));
            case.add(tick, Change::Break(broken_jets));
        }
        Family::Opening => {
            let start_tick = if index < 10 { 60 } else { 720 };
            case.add(0, Change::Power(false));
            case.add(start_tick, Change::Power(true));
        }
        Family::Destruction => {
            case.add(0, Change::Attach(Load { mass: 0.4, ..load }));
            case.add(tick, Change::Break(index as u8));
        }
    }
}
