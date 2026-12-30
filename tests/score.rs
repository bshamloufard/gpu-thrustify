use std::f32::consts::TAU;
use thrustify::physics::{Pose, Vec2};
use thrustify::score::{Outcome, Score};

const ZERO: [f32; 8] = [0.0; 8];

fn trace(intervals: u32, sample: impl Fn(u32) -> (Pose, bool)) -> Outcome {
    let (initial, blocked) = sample(0);
    let mut score = Score::new(initial, blocked);
    for tick in 1..=intervals {
        let (pose, blocked) = sample(tick);
        score.step(pose, blocked, ZERO);
    }
    score.finish()
}

#[test]
fn one_second_requires_241_samples() {
    let centered = |_| (Pose::default(), false);
    assert!(!trace(239, centered).success);
    assert_eq!(trace(240, centered).settled, Some(240));
    assert_eq!(trace(1200, centered).settled, Some(240));
    let late = |first| trace(1201, |tick| (Pose::default(), tick < first));
    assert_eq!(late(960).settled, Some(1200));
    assert_eq!(late(961).longest_hold, 239);
    assert!(!late(961).success);
}

#[test]
fn interruptions_break_both_adjacent_intervals() {
    for interrupted in [0, 1, 119, 239, 240] {
        let blocked = |tick| (Pose::default(), tick == interrupted);
        let result = trace(240, blocked);
        assert!(!result.success);
        assert!(!result.invalid);
        assert_eq!(trace(500, blocked).settled, Some(interrupted + 241));
    }
    // Bent or resting against a wall cannot earn a hold.
    assert_eq!(trace(1200, |_| (Pose::default(), true)).longest_hold, 0);
}

#[test]
fn exact_limits_count_and_wrapped_angles_are_upright() {
    let edge = Pose {
        p: Vec2::new(-1.0 / 144.0, 0.0),
        v: Vec2::new(0.0, 2.0 / 144.0),
        angle: -1.0_f32.to_radians(),
        spin: 2.0_f32.to_radians(),
    };
    assert_eq!(trace(240, |_| (edge, false)).settled, Some(240));
    let wrapped = Pose {
        angle: -TAU + 0.01,
        ..edge
    };
    assert!(trace(240, |_| (wrapped, false)).success);
}

#[test]
fn no_corner_cutting_or_fast_crossings() {
    let rest = Pose::default();
    for violation in [
        Pose {
            p: Vec2::new(0.8 / 144.0, 0.8 / 144.0),
            ..rest
        },
        Pose {
            v: Vec2::new(1.5 / 144.0, 1.5 / 144.0),
            ..rest
        },
        Pose {
            angle: 1.0_f32.to_radians().next_up(),
            ..rest
        },
        Pose {
            spin: -2.0_f32.to_radians().next_up(),
            ..rest
        },
    ] {
        let bad_sample = |tick| (if tick == 0 { violation } else { rest }, false);
        assert_eq!(trace(240, bad_sample).longest_hold, 239);
        assert_eq!(trace(241, bad_sample).settled, Some(241));
        let repeating = |tick| (if tick % 240 == 0 { violation } else { rest }, false);
        assert!(!trace(1200, repeating).success);
    }
}

#[test]
fn any_nonfinite_state_or_invalid_request_disqualifies_even_an_earlier_hold() {
    let rest = Pose::default();
    for value in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        for broken in [
            Pose {
                p: Vec2::new(value, 0.0),
                ..rest
            },
            Pose {
                v: Vec2::new(0.0, value),
                ..rest
            },
            Pose {
                angle: value,
                ..rest
            },
            Pose {
                spin: value,
                ..rest
            },
        ] {
            for fault in [0, 300, 1200] {
                let out = trace(1200, |tick| {
                    (if tick == fault { broken } else { rest }, false)
                });
                assert!(out.invalid && !out.success && out.settled.is_none());
                let json = serde_json::to_string(&out).unwrap();
                assert_eq!(serde_json::from_str::<Outcome>(&json).unwrap(), out);
            }
        }
    }
    for value in [f32::NAN, f32::INFINITY, -0.001, 1.001] {
        let mut score = Score::new(rest, false);
        for _ in 0..240 {
            score.step(rest, false, ZERO);
        }
        let mut commands = ZERO;
        commands[7] = value;
        score.step(rest, false, commands);
        let result = score.finish();
        assert!(result.invalid && !result.success);
    }
}

#[test]
fn telemetry_includes_failures_and_uses_physical_time() {
    let mut pose = Pose::default();
    pose.p.x = 1.0;
    let mut score = Score::new(pose, false);
    for tick in 1..=1200 {
        pose.p.x = if tick < 960 { -0.5 } else { 0.25 };
        pose.p.y = if tick == 960 { 1.0 } else { 0.0 };
        let commands = if tick < 600 { ZERO } else { [1.0; 8] };
        score.step(pose, false, commands);
    }
    let result = score.finish();
    assert!(!result.success && !result.invalid);
    assert_eq!(result.overshoot_px, 72.0);
    assert_eq!(result.error_px, 36.0);
    assert_eq!(result.drift_px, 144.0 * 1.0625_f32.sqrt());
    assert_eq!(result.chatter, 0.2);
}

#[test]
fn huge_angle_must_also_be_upright_in_the_force_rotation() {
    let pose = Pose {
        angle: TAU * 1_048_576.,
        ..Pose::default()
    };
    assert_eq!(pose.angle % TAU, 0.);
    assert!(pose.angle.sin().abs() > 0.1);
    assert!(!trace(240, |_| (pose, false)).success);
}
