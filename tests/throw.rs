use thrustify::{
    live::{Live, State},
    physics::{Body, Grab, Load, Vec2},
};

fn held(at: Vec2) -> Live {
    let mut live = Live::new(State {
        body: Body::default(),
        hidden: [0.; 32],
        requested: [0.; 8],
        tick: 0,
    });
    live.grab = Some(Grab { at, target: at });
    live
}

#[test]
fn a_fast_release_only_contributes_the_missing_momentum_once() {
    let mut live = held(Vec2::default());
    live.state.body.v = Vec2::new(2., 1.);
    live.fling(Vec2::new(5., 0.));
    assert_eq!(live.state.body.v, Vec2::new(5., 1.));
    assert_eq!(live.state.body.spin, 0.);
    assert!(live.grab.is_none());
    let after = live.state.body;
    live.fling(Vec2::new(-5., 0.));
    assert_eq!(live.state.body, after);
}

#[test]
fn a_shifted_load_changes_the_effective_mass_of_the_grip() {
    let mut live = held(Vec2::new(0.5, 0.));
    live.state.body.set_load(Load {
        mass: 0.25,
        at: Vec2::new(0.5, 0.),
    });
    live.fling(Vec2::new(0., 4.));
    let b = live.state.body;
    let impulse = 4. / (1. / 1.25 + 0.4 * 0.4 / b.inertia);
    assert!((1.25 * b.v.y - impulse).abs() < 1e-5);
    assert!((b.spin * b.inertia - 0.4 * impulse).abs() < 1e-5);
    assert!((b.v.y + 0.4 * b.spin - 4.).abs() < 1e-5);
}

#[test]
fn a_slow_invalid_or_overtaken_hand_does_not_kick_or_brake() {
    for speed in [0., 0.3, 1.5, 99., f32::NAN] {
        let mut live = held(Vec2::default());
        live.state.body.v.x = 2.;
        let before = live.state.body;
        live.fling(Vec2::new(speed, 0.));
        assert_eq!(live.state.body, before);
        assert!(live.grab.is_none());
    }
}

#[test]
fn impulse_respects_remaining_speed_and_spin_budget() {
    let mut reversed = held(Vec2::default());
    reversed.state.body.v.x = -4.;
    reversed.fling(Vec2::new(6., 0.));
    assert_eq!(reversed.state.body.v.x, 2.);

    for spin in [0., 12.] {
        let mut live = held(Vec2::new(0.5, 0.));
        live.state.body.spin = spin;
        live.state.body.v.y = -5.9;
        live.fling(Vec2::new(0., 6.));
        let body = live.state.body;
        assert!(body.spin <= 2. * std::f32::consts::TAU);
        assert!(body.pose().v.length() <= 6.);
    }
}
