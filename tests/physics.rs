use std::f32::consts::FRAC_PI_2;
use thrustify::physics::{Body, Grab, Load, Pose, Vec2, DT, FOOT, HALF_HEIGHT, HALF_WIDTH, PX};

fn near(actual: f32, expected: f32) {
    assert!(
        (actual - expected).abs() <= 1e-5,
        "actual {actual} expected {expected}"
    );
}

fn close(actual: Vec2, expected: Vec2) {
    near(actual.x, expected.x);
    near(actual.y, expected.y);
}

#[test]
fn semi_implicit_fall_and_reversal() {
    let mut body = Body::default();
    for step in 1..=120 {
        assert!(!body.step([0.; 8], None));
        let n = step as f32;
        near(body.c.y, -5. * DT * DT * (n + 1.) * n / 2.);
        near(body.v.y, -5. * DT * n);
        assert_eq!(body.angle, 0.);
    }
    body.gravity = 5.;
    for _ in 0..120 {
        body.step([0.; 8], None);
    }
    near(body.v.y, 0.);
    near(body.c.y, -1.25);
}

#[test]
fn ceiling_is_flat_and_foot_tips_at_floor() {
    for gravity in [-5., 5.] {
        let mut body = Body {
            gravity,
            ..Body::default()
        };
        for _ in 0..2400 {
            body.step([0.; 8], None);
        }
        assert!(body.touching());
        if gravity > 0. {
            assert!(body.angle.abs() < 0.0001);
            assert!((body.c.y - body.half.y + HALF_HEIGHT).abs() * PX < 0.01);
        } else {
            assert!((body.angle + FOOT.atan()).abs() < 0.0001);
            near(
                body.c.y,
                -body.half.y + HALF_HEIGHT * body.angle.cos() - HALF_WIDTH * body.angle.sin(),
            );
        }
    }
}

#[test]
fn pure_torque_and_rotated_force() {
    let mut body = Body::default();
    body.step([1., 0., 0., 1., 0., 0., 0., 0.], None);
    near(body.spin, -8. * DT * 54. / 5.);
    near(body.angle, body.spin * DT);
    close(body.v, Vec2::new(0., -5. * DT));
    let mut turned = Body {
        angle: FRAC_PI_2,
        ..Body::default()
    };
    turned.step([1., 1., 0., 0., 0., 0., 0., 0.], None);
    close(turned.v, Vec2::new(-16., -5.) * DT);
    near(turned.spin, 0.);
}

#[test]
fn all_masks_gate_forces_and_torques() {
    let side = 8. * 30f32.to_radians().cos();
    let t = side / 6. + 2.;
    let expected = [
        (0., 8., -4.),
        (0., 8., 4.),
        (0., -8., 4.),
        (0., -8., -4.),
        (side, -4., t),
        (-side, -4., -t),
        (side, 4., -t),
        (-side, 4., t),
    ];
    for broken in 0..=255 {
        let mut body = Body {
            broken,
            ..Body::default()
        };
        let mut force = Vec2::new(0., -5.);
        let mut torque = 0.;
        for (i, (x, y, moment)) in expected.iter().copied().enumerate() {
            if broken & (1 << i) == 0 {
                force += Vec2::new(x, y);
                torque += moment;
            }
        }
        body.step([1.; 8], None);
        close(body.v, force * DT);
        near(body.spin, torque * DT * 54. / 5.);
    }
}

#[test]
fn a_load_changes_inertia_and_com_without_kicking_the_visible_rectangle() {
    let pose = Pose {
        p: Vec2::new(1., 0.),
        v: Vec2::new(2., 3.),
        angle: FRAC_PI_2,
        spin: 4.,
    };
    let mut body = Body::new(Vec2::new(3., 4.), pose);
    let load = Load {
        at: Vec2::new(0.5, 0.),
        mass: 0.25,
    };
    body.set_load(load);
    near(body.mass, 1.25);
    near(body.inertia, 5. / 54. + 0.1 * 0.1 + 0.25 * 0.4 * 0.4);
    close(body.q, Vec2::new(0.1, 0.));
    close(body.c, Vec2::new(1., 0.1));
    close(body.v, Vec2::new(1.6, 3.));
    close(body.pose().p, pose.p);
    close(body.pose().v, pose.v);
    body.set_loads(&[
        load,
        Load {
            at: -load.at,
            ..load
        },
    ]);
    near(body.inertia, 5. / 54. + 0.5 * 0.5 * 0.5);
    close(body.q, Vec2::default());
    body.set_loads(&[]);
    close(body.c, pose.p);
    close(body.v, pose.v);
    near(body.spin, pose.spin);
}

#[test]
fn hover_after_any_single_loss_with_extreme_payloads() {
    for i in 0..8 {
        for x in [-0.5, 0.5] {
            for y in [-HALF_HEIGHT, 0., HALF_HEIGHT] {
                for gravity in [-5., 5.] {
                    let mut body = Body {
                        gravity,
                        broken: 1 << i,
                        ..Body::default()
                    };
                    body.set_load(Load {
                        at: Vec2::new(x, y),
                        mass: 0.25,
                    });
                    let left = if gravity < 0. { 0 } else { 2 };
                    let right = left + 1;
                    let mut throttle = [0.; 8];
                    if i == left || i == right {
                        let (remaining, arm) = if i == left {
                            (right, 0.5)
                        } else {
                            (left, -0.5)
                        };
                        throttle[remaining] = 6.25 / 8.;
                        let needed = (arm - x / 5.) * gravity * 1.25;
                        let pair = if needed > 0. { [4, 7] } else { [5, 6] };
                        for nozzle in pair {
                            throttle[nozzle] =
                                needed.abs() / (16. * (0.25 + 30f32.to_radians().cos() / 6.));
                        }
                    } else {
                        throttle[left] = 6.25 * (0.5 - x / 5.) / 8.;
                        throttle[right] = 6.25 * (0.5 + x / 5.) / 8.;
                    }
                    assert!(throttle.iter().all(|u| (0.0..=1.0).contains(u)));
                    for _ in 0..240 {
                        assert!(!body.step(throttle, None));
                    }
                    assert!(body.pose().p.length() * PX < 0.01);
                    assert!(body.angle.abs() < 0.0001);
                }
            }
        }
    }
}

#[test]
fn both_lower_lifts_can_fail_and_still_allow_level_hover() {
    let mut body = Body {
        broken: 3,
        ..Body::default()
    };
    body.set_load(Load {
        at: Vec2::new(0.5, 0.),
        mass: 0.25,
    });
    body.step([0., 0., 1.25 / 8., 0., 0., 0., 7.5 / 8., 7.5 / 8.], None);
    close(body.v, Vec2::default());
    near(body.spin, 0.);
}

#[test]
fn resize_preserves_top_left_until_forced_inward() {
    let mut body = Body {
        v: Vec2::new(1., -2.),
        ..Body::default()
    };
    assert!(!body.resize(Vec2::new(5., 4.)));
    close(body.c, Vec2::new(-1., 1.));
    assert!(body.resize(Vec2::new(1., 1.)));
    close(body.c, Vec2::new(0.5, -1. + HALF_HEIGHT + FOOT));
    assert!(body.touching());
    close(body.v, Vec2::new(1., -2.));
}

#[test]
fn spring_force_is_capped_and_release_keeps_momentum() {
    let mut body = Body::default();
    let grab = Grab {
        at: Vec2::new(0.5, 0.),
        target: Vec2::new(0.5, 1.),
    };
    body.step([0.; 8], Some(grab));
    near(body.v.y, 75. * DT);
    near(body.spin, 40. * DT / body.inertia);
    let released = body;
    body.step([0.; 8], None);
    near(body.v.y, released.v.y - 5. * DT);
    near(body.spin, released.spin);
}

#[test]
fn fast_corner_throw_is_contained() {
    let mut body = Body {
        c: Vec2::new(3.45, 2.8),
        v: Vec2::new(40., 30.),
        spin: 12.,
        ..Body::default()
    };
    assert!(body.step([0.; 8], None));
    for _ in 0..240 {
        for point in [
            Vec2::new(0.5, HALF_HEIGHT),
            Vec2::new(-0.5, HALF_HEIGHT),
            Vec2::new(0.5, -HALF_HEIGHT),
            Vec2::new(-0.5, -HALF_HEIGHT - FOOT),
        ] {
            let p = body.c + point.rotate(body.angle);
            assert!(p.x.abs() <= body.half.x + 1e-5 && p.y.abs() <= body.half.y + 1e-5);
        }
        body.step([0.; 8], None);
    }
}
