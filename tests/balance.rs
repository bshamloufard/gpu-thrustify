use thrustify::{
    balance::{hover_margins, no_lift},
    physics::{Body, Load, Vec2, GRAVITY, HALF_HEIGHT, HALF_WIDTH, TICKS_PER_SECOND},
    score::Score,
};

const ALL_JETS: u8 = 0b1111_1111;

/// The heaviest load at every extreme position under both gravities.
fn loaded_bodies() -> Vec<Body> {
    let mut bodies = vec![];
    for x in [-HALF_WIDTH, HALF_WIDTH] {
        for y in [-HALF_HEIGHT, 0., HALF_HEIGHT] {
            for gravity in [-GRAVITY, GRAVITY] {
                let mut body = Body {
                    gravity,
                    ..Body::default()
                };
                body.set_load(Load {
                    mass: 0.25,
                    position: Vec2::new(x, y),
                });
                bodies.push(body);
            }
        }
    }
    bodies
}

#[test]
fn no_single_loss_prevents_a_hover() {
    for mut body in loaded_bodies() {
        for jet in 0..8 {
            body.broken_jets = 1 << jet;
            assert!(hover_margins(&body).is_some());
        }
    }
}

#[test]
fn a_possible_hover_has_finite_margins_and_excludes_no_lift() {
    for mut body in loaded_bodies() {
        for broken_jets in 0..=ALL_JETS {
            body.broken_jets = broken_jets;
            if let Some(margins) = hover_margins(&body) {
                assert!(!no_lift(&body));
                for margin in margins.negative.into_iter().chain(margins.positive) {
                    assert!(margin.is_finite() && margin >= 0.);
                }
            }
        }
    }
}

#[test]
fn no_jets_give_no_lift() {
    for mut body in loaded_bodies() {
        body.broken_jets = ALL_JETS;
        assert!(no_lift(&body));
    }
}

#[test]
fn the_two_lifts_alone_have_no_horizontal_margin() {
    let body = Body {
        broken_jets: 0b1111_1100,
        ..Body::default()
    };
    let margins = hover_margins(&body).unwrap();
    assert_eq!(margins.negative, [0., 5., 2.5]);
    assert_eq!(margins.positive, [0., 11., 2.5]);
}

#[test]
fn a_single_lift_has_no_equilibrium_but_only_the_wrong_gravity_excludes_a_hold() {
    let body = Body {
        broken_jets: 0b1111_1110,
        ..Body::default()
    };
    assert!(hover_margins(&body).is_none());
    assert!(!no_lift(&body));
    let reversed = Body {
        gravity: GRAVITY,
        ..body
    };
    assert!(no_lift(&reversed));
}

#[test]
fn a_hold_can_succeed_without_equilibrium() {
    // The two upper diagonals almost carry the load. In one second the allowed upward speed at the
    // start turns into the allowed downward speed.
    let mut body = Body {
        broken_jets: 0b0011_1111,
        velocity: Vec2::new(0., 0.0063),
        ..Body::default()
    };
    body.set_load(Load {
        mass: 0.604,
        position: Vec2::default(),
    });
    assert!(hover_margins(&body).is_none());
    assert!(!no_lift(&body));

    let mut score = Score::new(body.pose(), false);
    let command = [0., 0., 0., 0., 0., 0., 1., 1.];
    for _ in 0..TICKS_PER_SECOND {
        let contact = body.step(command, None);
        score.step(body.pose(), contact, command);
    }
    assert!(score.finish().success);
}

#[test]
fn no_lift_is_only_claimed_where_the_proof_holds() {
    let body = Body {
        broken_jets: ALL_JETS,
        ..Body::default()
    };
    assert!(no_lift(&body));
    assert!(!no_lift(&Body {
        gravity: 0.,
        ..body
    }));
    for mass in [2.1, f32::NAN] {
        assert!(!no_lift(&Body { mass, ..body }));
    }
}
