use std::f32::consts::FRAC_PI_2;
use thrustify::physics::{
    Body, Command, Grab, Load, Pose, Vec2, BUTTON_WIDTH_PX, DT, FOOT_HEIGHT, GRAVITY, HALF_HEIGHT,
    HALF_WIDTH, TICKS_PER_SECOND,
};

const BUTTON_INERTIA: f32 = 5. / 54.;
const OFF: Command = [0.; 8];
/// The heaviest load of any test case.
const LOAD_MASS: f32 = 0.25;
const LOADED_MASS: f32 = 1. + LOAD_MASS;

fn loaded(mut body: Body, x: f32, y: f32) -> Body {
    body.set_load(Load {
        mass: LOAD_MASS,
        position: Vec2::new(x, y),
    });
    body
}

fn assert_near(actual: f32, expected: f32) {
    assert!((actual - expected).abs() <= 1e-5, "{actual} vs {expected}");
}

fn assert_close(actual: Vec2, expected: Vec2) {
    assert_near(actual.x, expected.x);
    assert_near(actual.y, expected.y);
}

#[test]
fn a_fall_integrates_the_velocity_before_the_position() {
    let mut body = Body::default();
    for tick in 1..=120 {
        assert!(!body.step(OFF, None));
        let ticks = tick as f32;
        let height = -GRAVITY * DT * DT * (ticks + 1.) * ticks / 2.;
        assert_near(body.center_of_mass.y, height);
        assert_near(body.velocity.y, -GRAVITY * DT * ticks);
        assert_eq!(body.angle, 0.);
    }
    body.gravity = GRAVITY;
    for _ in 0..120 {
        body.step(OFF, None);
    }
    assert_near(body.velocity.y, 0.);
    assert_near(body.center_of_mass.y, -1.25);
}

fn at_rest_under(gravity: f32) -> Body {
    let mut body = Body {
        gravity,
        ..Body::default()
    };
    for _ in 0..10 * TICKS_PER_SECOND {
        body.step(OFF, None);
    }
    assert!(body.touching());
    body
}

#[test]
fn the_button_lies_flat_under_the_ceiling() {
    let body = at_rest_under(GRAVITY);
    let gap = body.half_viewport.y - HALF_HEIGHT - body.center_of_mass.y;
    assert!(body.angle.abs() < 0.0001);
    assert!(gap.abs() * BUTTON_WIDTH_PX < 0.01);
}

#[test]
fn the_button_leans_on_its_foot_on_the_floor() {
    let body = at_rest_under(-GRAVITY);
    let (sin, cos) = body.angle.sin_cos();
    let height = HALF_HEIGHT * cos - HALF_WIDTH * sin;
    assert!((body.angle + FOOT_HEIGHT.atan()).abs() < 0.0001);
    assert_near(body.center_of_mass.y, height - body.half_viewport.y);
}

#[test]
fn a_pair_of_jets_can_turn_without_pushing() {
    let mut body = Body::default();
    body.step([1., 0., 0., 1., 0., 0., 0., 0.], None);
    assert_near(body.spin, -8. * DT / BUTTON_INERTIA);
    assert_near(body.angle, body.spin * DT);
    assert_close(body.velocity, Vec2::new(0., -GRAVITY * DT));
}

#[test]
fn thrust_turns_with_the_button() {
    let mut body = Body {
        angle: FRAC_PI_2,
        ..Body::default()
    };
    body.step([1., 1., 0., 0., 0., 0., 0., 0.], None);
    assert_close(body.velocity, Vec2::new(-16., -GRAVITY) * DT);
    assert_near(body.spin, 0.);
}

#[test]
fn every_broken_jet_loses_its_force_and_torque() {
    let side = 8. * 30_f32.to_radians().cos();
    let diagonal_torque = side / 6. + 2.;
    let jets = [
        (Vec2::new(0., 8.), -4.),
        (Vec2::new(0., 8.), 4.),
        (Vec2::new(0., -8.), 4.),
        (Vec2::new(0., -8.), -4.),
        (Vec2::new(side, -4.), diagonal_torque),
        (Vec2::new(-side, -4.), -diagonal_torque),
        (Vec2::new(side, 4.), -diagonal_torque),
        (Vec2::new(-side, 4.), diagonal_torque),
    ];
    for broken_jets in 0..=255 {
        let mut body = Body {
            broken_jets,
            ..Body::default()
        };
        let mut force = Vec2::new(0., -GRAVITY);
        let mut torque = 0.;
        for (jet, (jet_force, jet_torque)) in jets.into_iter().enumerate() {
            if !body.is_broken(jet) {
                force += jet_force;
                torque += jet_torque;
            }
        }
        body.step([1.; 8], None);
        assert_close(body.velocity, force * DT);
        assert_near(body.spin, torque * DT / BUTTON_INERTIA);
    }
}

#[test]
fn a_load_moves_the_center_of_mass_but_not_the_visible_button() {
    let pose = Pose {
        position: Vec2::new(1., 0.),
        velocity: Vec2::new(2., 3.),
        angle: FRAC_PI_2,
        spin: 4.,
    };
    let empty = Body::new(Vec2::new(3., 4.), pose);
    let mut body = loaded(empty, 0.5, 0.);
    assert_near(body.mass, LOADED_MASS);
    assert_near(
        body.inertia,
        BUTTON_INERTIA + 0.1 * 0.1 + LOAD_MASS * 0.4 * 0.4,
    );
    assert_close(body.mass_offset, Vec2::new(0.1, 0.));
    assert_close(body.center_of_mass, Vec2::new(1., 0.1));
    assert_close(body.velocity, Vec2::new(1.6, 3.));
    assert_close(body.pose().position, pose.position);
    assert_close(body.pose().velocity, pose.velocity);

    body.set_load(Load::default());
    assert_near(body.mass, empty.mass);
    assert_near(body.inertia, empty.inertia);
    assert_close(body.mass_offset, Vec2::default());
    assert_close(body.center_of_mass, pose.position);
    assert_close(body.velocity, pose.velocity);
    assert_near(body.spin, pose.spin);
}

/// Throttles that balance gravity and load without the broken jet.
fn hover_command(body: &Body, broken_jet: usize) -> Command {
    let [left, right] = if body.gravity < 0. { [0, 1] } else { [2, 3] };
    let weight = GRAVITY * LOADED_MASS;
    let offset = body.mass_offset.x;
    let mut command = OFF;
    if broken_jet != left && broken_jet != right {
        command[left] = weight * (0.5 - offset) / 8.;
        command[right] = weight * (0.5 + offset) / 8.;
        return command;
    }
    let (remaining, lift_x) = if broken_jet == left {
        (right, 0.5)
    } else {
        (left, -0.5)
    };
    command[remaining] = weight / 8.;
    let torque = (lift_x - offset) * body.gravity * LOADED_MASS;
    let turning_pair = if torque > 0. { [4, 7] } else { [5, 6] };
    for jet in turning_pair {
        command[jet] = torque.abs() / (16. * (0.25 + 30_f32.to_radians().cos() / 6.));
    }
    command
}

#[test]
fn the_button_can_hover_with_any_single_broken_jet_and_an_extreme_load() {
    for broken_jet in 0..8 {
        for gravity in [-GRAVITY, GRAVITY] {
            for x in [-HALF_WIDTH, HALF_WIDTH] {
                for y in [-HALF_HEIGHT, 0., HALF_HEIGHT] {
                    let body = Body {
                        gravity,
                        broken_jets: 1 << broken_jet,
                        ..Body::default()
                    };
                    let mut body = loaded(body, x, y);
                    let command = hover_command(&body, broken_jet);
                    assert!(command
                        .iter()
                        .all(|throttle| (0.0..=1.0).contains(throttle)));
                    for _ in 0..TICKS_PER_SECOND {
                        assert!(!body.step(command, None));
                    }
                    assert!(body.pose().position.length() * BUTTON_WIDTH_PX < 0.01);
                    assert!(body.angle.abs() < 0.0001);
                }
            }
        }
    }
}

#[test]
fn the_button_can_hover_without_both_lifts() {
    let body = Body {
        broken_jets: 0b11,
        ..Body::default()
    };
    let mut body = loaded(body, 0.5, 0.);
    body.step([0., 0., 1.25 / 8., 0., 0., 0., 7.5 / 8., 7.5 / 8.], None);
    assert_close(body.velocity, Vec2::default());
    assert_near(body.spin, 0.);
}

#[test]
fn a_resize_keeps_the_top_left_corner_until_a_wall_pushes() {
    let velocity = Vec2::new(1., -2.);
    let mut body = Body {
        velocity,
        ..Body::default()
    };
    body.resize(Vec2::new(5., 4.));
    assert_close(body.center_of_mass, Vec2::new(-1., 1.));
    assert!(!body.touching());

    body.resize(Vec2::new(1., 1.));
    let above_floor = HALF_HEIGHT + FOOT_HEIGHT - 1.;
    assert_close(body.center_of_mass, Vec2::new(0.5, above_floor));
    assert!(body.touching());
    assert_close(body.velocity, velocity);
}

#[test]
fn a_grab_pulls_with_limited_force_and_leaves_the_momentum() {
    let mut body = Body::default();
    let grab = Grab {
        grip: Vec2::new(0.5, 0.),
        hand: Vec2::new(0.5, 1.),
    };
    body.step(OFF, Some(grab));
    assert_near(body.velocity.y, (80. - GRAVITY) * DT);
    assert_near(body.spin, 40. * DT / body.inertia);

    let released = body;
    body.step(OFF, None);
    assert_near(body.velocity.y, released.velocity.y - GRAVITY * DT);
    assert_near(body.spin, released.spin);
}

#[test]
fn a_fast_throw_into_a_corner_stays_inside() {
    let mut body = Body {
        center_of_mass: Vec2::new(3.45, 2.8),
        velocity: Vec2::new(40., 30.),
        spin: 12.,
        ..Body::default()
    };
    assert!(body.step(OFF, None));
    for _ in 0..TICKS_PER_SECOND {
        for corner in [
            Vec2::new(HALF_WIDTH, HALF_HEIGHT),
            Vec2::new(-HALF_WIDTH, HALF_HEIGHT),
            Vec2::new(HALF_WIDTH, -HALF_HEIGHT),
            Vec2::new(-HALF_WIDTH, -HALF_HEIGHT - FOOT_HEIGHT),
        ] {
            let point = body.center_of_mass + corner.rotate(body.angle);
            assert!(point.x.abs() <= body.half_viewport.x + 1e-5);
            assert!(point.y.abs() <= body.half_viewport.y + 1e-5);
        }
        body.step(OFF, None);
    }
}
