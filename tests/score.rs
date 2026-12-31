use std::f32::consts::TAU;
use thrustify::{
    physics::{Command, Pose, Vec2, BUTTON_WIDTH_PX},
    score::{Outcome, Score, DEADLINE_TICKS, HOLD_TICKS},
};

const OFF: Command = [0.; 8];
const REST: Pose = Pose {
    position: Vec2::new(0., 0.),
    velocity: Vec2::new(0., 0.),
    angle: 0.,
    spin: 0.,
};

/// Score a flight that `sample` describes by its pose and whether it is blocked, tick by tick.
fn score(ticks: u32, sample: impl Fn(u32) -> (Pose, bool)) -> Outcome {
    let (release, blocked) = sample(0);
    let mut score = Score::new(release, blocked);
    for tick in 1..=ticks {
        let (pose, blocked) = sample(tick);
        score.step(pose, blocked, OFF);
    }
    score.finish()
}

fn score_constant(ticks: u32, pose: Pose) -> Outcome {
    score(ticks, |_| (pose, false))
}

#[test]
fn a_hold_takes_one_second() {
    assert!(!score_constant(HOLD_TICKS - 1, REST).success);
    assert_eq!(score_constant(HOLD_TICKS, REST).settled_tick, Some(240));
    assert_eq!(score_constant(DEADLINE_TICKS, REST).settled_tick, Some(240));
}

#[test]
fn a_hold_has_to_end_by_the_deadline() {
    let blocked_until = |start| score(DEADLINE_TICKS + 1, |tick| (REST, tick < start));
    let last_start = DEADLINE_TICKS - HOLD_TICKS;
    assert_eq!(blocked_until(last_start).settled_tick, Some(DEADLINE_TICKS));
    let too_late = blocked_until(last_start + 1);
    assert_eq!(too_late.longest_hold, HOLD_TICKS - 1);
    assert!(!too_late.success);
}

#[test]
fn a_blocked_tick_restarts_the_hold() {
    for blocked_tick in [0, 1, 119, 239, 240] {
        let sample = |tick| (REST, tick == blocked_tick);
        let interrupted = score(HOLD_TICKS, sample);
        assert!(!interrupted.success && !interrupted.invalid);
        let settled = blocked_tick + 1 + HOLD_TICKS;
        assert_eq!(score(500, sample).settled_tick, Some(settled));
    }
    let always_blocked = score(DEADLINE_TICKS, |_| (REST, true));
    assert_eq!(always_blocked.longest_hold, 0);
}

#[test]
fn the_limits_themselves_and_full_turns_count_as_rest() {
    let at_limits = Pose {
        position: Vec2::new(-1. / BUTTON_WIDTH_PX, 0.),
        velocity: Vec2::new(0., 2. / BUTTON_WIDTH_PX),
        angle: -1_f32.to_radians(),
        spin: 2_f32.to_radians(),
    };
    let turned = Pose {
        angle: -TAU + 0.01,
        ..at_limits
    };
    assert_eq!(
        score_constant(HOLD_TICKS, at_limits).settled_tick,
        Some(240)
    );
    assert!(score_constant(HOLD_TICKS, turned).success);
}

#[test]
fn one_sample_beyond_any_limit_restarts_the_hold() {
    let diagonal = |px: f32| Vec2::new(px / BUTTON_WIDTH_PX, px / BUTTON_WIDTH_PX);
    let too_far = Pose {
        position: diagonal(0.8),
        ..REST
    };
    let too_fast = Pose {
        velocity: diagonal(1.5),
        ..REST
    };
    let too_tilted = Pose {
        angle: 1_f32.to_radians().next_up(),
        ..REST
    };
    let too_much_spin = Pose {
        spin: -2_f32.to_radians().next_up(),
        ..REST
    };
    for violation in [too_far, too_fast, too_tilted, too_much_spin] {
        let at_start = |tick| (if tick == 0 { violation } else { REST }, false);
        assert_eq!(score(HOLD_TICKS, at_start).longest_hold, HOLD_TICKS - 1);
        assert_eq!(score(HOLD_TICKS + 1, at_start).settled_tick, Some(241));
        let every_second = |tick| at_start(tick % HOLD_TICKS);
        assert!(!score(DEADLINE_TICKS, every_second).success);
    }
}

#[test]
fn a_pose_that_is_not_finite_disqualifies_even_after_a_hold() {
    for value in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        let faults = [
            Pose {
                position: Vec2::new(value, 0.),
                ..REST
            },
            Pose {
                velocity: Vec2::new(0., value),
                ..REST
            },
            Pose {
                angle: value,
                ..REST
            },
            Pose {
                spin: value,
                ..REST
            },
        ];
        for fault in faults {
            for fault_tick in [0, 300, DEADLINE_TICKS] {
                let sample = |tick| (if tick == fault_tick { fault } else { REST }, false);
                let outcome = score(DEADLINE_TICKS, sample);
                assert!(outcome.invalid && !outcome.success && outcome.settled_tick.is_none());
                let json = serde_json::to_string(&outcome).unwrap();
                assert_eq!(serde_json::from_str::<Outcome>(&json).unwrap(), outcome);
            }
        }
    }
}

#[test]
fn an_invalid_command_disqualifies_even_after_a_hold() {
    for throttle in [f32::NAN, f32::INFINITY, -0.001, 1.001] {
        let mut score = Score::new(REST, false);
        for _ in 0..HOLD_TICKS {
            score.step(REST, false, OFF);
        }
        assert!(score.settled());
        let mut command = OFF;
        command[7] = throttle;
        score.step(REST, false, command);
        assert!(!score.settled());
        let outcome = score.finish();
        assert!(outcome.invalid && !outcome.success);
    }
}

#[test]
fn a_miss_is_measured_in_px_and_seconds_too() {
    let mut pose = REST;
    pose.position.x = 1.;
    let mut score = Score::new(pose, false);
    for tick in 1..=DEADLINE_TICKS {
        pose.position.x = if tick < 960 { -0.5 } else { 0.25 };
        pose.position.y = if tick == 960 { 1. } else { 0. };
        let command = if tick < 600 { OFF } else { [1.; 8] };
        score.step(pose, false, command);
    }
    let outcome = score.finish();
    assert!(!outcome.success && !outcome.invalid);
    assert_eq!(outcome.overshoot_px, 72.);
    assert_eq!(outcome.error_px, 36.);
    assert_eq!(outcome.drift_px, BUTTON_WIDTH_PX * 1.0625_f32.sqrt());
    assert_eq!(outcome.chatter, 0.2);
}

#[test]
fn an_angle_that_only_looks_upright_after_rounding_is_not_rest() {
    let pose = Pose {
        angle: TAU * 1_048_576.,
        ..REST
    };
    assert_eq!(pose.angle % TAU, 0.);
    assert!(pose.angle.sin().abs() > 0.1);
    assert!(!score_constant(HOLD_TICKS, pose).success);
}
