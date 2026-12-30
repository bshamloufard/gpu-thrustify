use thrustify::balance::{equilibrium, no_lift};
use thrustify::physics::{Body, Load, Vec2, HALF_HEIGHT, HZ};
use thrustify::score::Score;

#[test]
fn check_all_masks_at_load_extremes() {
    for x in [-0.5, 0.5] {
        for y in [-HALF_HEIGHT, 0., HALF_HEIGHT] {
            for gravity in [-5., 5.] {
                let mut body = Body {
                    gravity,
                    ..Body::default()
                };
                body.set_load(Load {
                    at: Vec2::new(x, y),
                    mass: 0.25,
                });
                for broken in 0..=255 {
                    body.broken = broken;
                    if let Some(margins) = equilibrium(&body) {
                        assert!(!no_lift(&body));
                        for bound in margins.negative.into_iter().chain(margins.positive) {
                            assert!(bound.is_finite() && bound >= 0.);
                        }
                    } else {
                        assert!(broken.count_ones() >= 2);
                    }
                    if broken == 255 {
                        assert!(no_lift(&body));
                    }
                }
            }
        }
    }
}

#[test]
fn vertical_pair_has_no_horizontal_margin() {
    let body = Body {
        broken: 0b1111_1100,
        ..Body::default()
    };
    let margin = equilibrium(&body).unwrap();
    assert_eq!(margin.negative, [0., 5., 2.5]);
    assert_eq!(margin.positive, [0., 11., 2.5]);
    let one = Body {
        broken: 0b1111_1110,
        ..body
    };
    assert!(equilibrium(&one).is_none());
    assert!(!no_lift(&one));
    let wrong_way = Body { gravity: 5., ..one };
    assert!(no_lift(&wrong_way));
}

#[test]
fn static_infeasibility_can_still_allow_a_one_second_hold() {
    // Two upper diagonals deliver eight vertical units. The small deficit
    // decelerates a legal upward velocity into a legal downward velocity.
    let mut body = Body {
        broken: 0b0011_1111,
        v: Vec2::new(0., 0.0063),
        ..Body::default()
    };
    body.set_load(Load {
        mass: 0.604,
        at: Vec2::default(),
    });
    assert!(equilibrium(&body).is_none());
    assert!(!no_lift(&body));
    let mut score = Score::new(body.pose(), false);
    let throttle = [0., 0., 0., 0., 0., 0., 1., 1.];
    for _ in 0..HZ {
        let hit = body.step(throttle, None);
        score.step(body.pose(), hit, throttle);
    }
    assert!(score.finish().success);
}

#[test]
fn certificate_is_withheld_outside_its_numeric_domain() {
    let mut body = Body {
        broken: 255,
        ..Body::default()
    };
    assert!(no_lift(&body));
    body.gravity = 0.;
    assert!(!no_lift(&body));
    body.gravity = -5.;
    body.mass = 2.1;
    assert!(!no_lift(&body));
    body.mass = f32::NAN;
    assert!(!no_lift(&body));
}
