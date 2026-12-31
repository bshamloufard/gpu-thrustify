use std::f32::consts::TAU;
use thrustify::{
    ball::{Ball, LIFETIME_TICKS, RADIUS},
    live::{Action, LiveFlight},
    physics::{Body, Grab, Load, Vec2, HALF_WIDTH},
    pilot::Pilot,
    state::FlightState,
};

const MAX_SPEED: f32 = 6.;

fn pilot() -> Pilot {
    Pilot::parse(include_bytes!("../models/pilot.bin")).unwrap()
}

/// A flight in which somebody holds the button at the grip.
fn held(body: Body, grip: Vec2) -> LiveFlight {
    let mut live = LiveFlight::new(FlightState::new(body, &pilot()));
    live.grab = Some(Grab { grip, hand: grip });
    live
}

fn fling(body: Body, grip: Vec2, hand_velocity: Vec2) -> Body {
    let mut live = held(body, grip);
    live.apply(Action::Fling { hand_velocity });
    assert!(live.grab.is_none());
    live.state.body
}

#[test]
fn a_fling_only_adds_what_the_hand_is_faster() {
    let body = Body {
        velocity: Vec2::new(2., 1.),
        ..Body::default()
    };
    let flung = fling(body, Vec2::default(), Vec2::new(5., 0.));
    assert_eq!(flung.velocity, Vec2::new(5., 1.));
    assert_eq!(flung.spin, 0.);
}

#[test]
fn a_second_fling_without_a_new_grab_does_nothing() {
    let mut live = held(Body::default(), Vec2::default());
    live.apply(Action::Fling {
        hand_velocity: Vec2::new(5., 0.),
    });
    let flung = live.state.body;
    live.apply(Action::Fling {
        hand_velocity: Vec2::new(-5., 0.),
    });
    assert_eq!(live.state.body, flung);
}

#[test]
fn a_fling_has_to_move_the_load_with_the_grip() {
    let mut body = Body::default();
    body.set_load(Load {
        mass: 0.25,
        position: Vec2::new(0.5, 0.),
    });
    let flung = fling(body, Vec2::new(0.5, 0.), Vec2::new(0., 4.));
    let impulse = 4. / (1. / 1.25 + 0.4 * 0.4 / body.inertia);
    assert!((1.25 * flung.velocity.y - impulse).abs() < 1e-5);
    assert!((flung.spin * flung.inertia - 0.4 * impulse).abs() < 1e-5);
    assert!((flung.velocity.y + 0.4 * flung.spin - 4.).abs() < 1e-5);
}

#[test]
fn a_hand_that_is_slow_overtaken_or_invalid_neither_pushes_nor_brakes() {
    let body = Body {
        velocity: Vec2::new(2., 0.),
        ..Body::default()
    };
    for hand_speed in [0., 0.3, 1.5, 99., f32::NAN] {
        let flung = fling(body, Vec2::default(), Vec2::new(hand_speed, 0.));
        assert_eq!(flung, body);
    }
}

#[test]
fn a_fling_cannot_change_the_speed_by_more_than_the_limit() {
    let body = Body {
        velocity: Vec2::new(-4., 0.),
        ..Body::default()
    };
    let flung = fling(body, Vec2::default(), Vec2::new(MAX_SPEED, 0.));
    assert_eq!(flung.velocity.x, 2.);
}

#[test]
fn a_fling_never_exceeds_the_limits_of_speed_and_spin() {
    for spin in [0., 12.] {
        let body = Body {
            velocity: Vec2::new(0., -5.9),
            spin,
            ..Body::default()
        };
        let flung = fling(body, Vec2::new(HALF_WIDTH, 0.), Vec2::new(0., MAX_SPEED));
        assert!(flung.spin <= 2. * TAU);
        assert!(flung.pose().velocity.length() <= MAX_SPEED);
    }
}

/// Predict a heavy shot from the left, then shoot it. Returns whether it banks and hits.
fn predict_and_shoot(velocity: Vec2, powered: bool) -> (bool, bool) {
    let pilot = pilot();
    let mut live = LiveFlight::new(FlightState::new(Body::default(), &pilot));
    for _ in 0..17 {
        live.step(&pilot);
    }
    live.powered = powered;
    let before = live.state;
    let ball = Ball::heavy(Vec2::new(-2., 0.), velocity);
    let shot = live.predict_shot(&pilot, ball);
    assert_eq!(live.state, before);
    assert!(live.ball.is_none());

    live.ball = Some(ball);
    let mut banked = false;
    let (end, flying) = shot.path.split_last().unwrap();
    for &predicted in flying {
        let ball = live.ball.unwrap();
        assert_eq!(ball.position, predicted);
        banked |= ball.banked;
        live.step(&pilot);
    }
    assert!(live.ball.is_none());
    if shot.hits {
        let pose = live.state.body.pose();
        let local = (*end - pose.position).rotate(-pose.angle);
        assert!((local.x.abs() - HALF_WIDTH - RADIUS).abs() < 0.005);
    } else {
        assert_eq!(flying.len(), LIFETIME_TICKS as usize);
    }
    (banked, shot.hits)
}

#[test]
fn a_prediction_equals_the_shot_and_leaves_the_flight_unchanged() {
    let direct = predict_and_shoot(Vec2::new(6., 0.), true);
    assert_eq!(direct, (false, true));
    let banked = predict_and_shoot(Vec2::new(-8., 0.), true);
    assert_eq!(banked, (true, true));
    let expired = predict_and_shoot(Vec2::new(0., 0.75), true);
    assert_eq!(expired, (false, false));
    let at_falling_button = predict_and_shoot(Vec2::new(9., -0.5), false);
    assert_eq!(at_falling_button, (false, true));
}
