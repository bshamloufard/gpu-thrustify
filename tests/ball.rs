use thrustify::{
    ball::{Ball, Hit, LIFETIME, MASS, RADIUS, SLING_MASS, SPEED_CAP},
    physics::{Body, Load, Pose, Vec2, DT, HALF_HEIGHT, HALF_WIDTH},
};

fn near(actual: f32, expected: f32) {
    assert!((actual - expected).abs() < 3e-5, "{actual} vs {expected}");
}

fn step(ball: &mut Ball, body: &mut Body) -> Option<Hit> {
    let before = body.pose();
    body.step([0.0; 8], None);
    ball.step(before, body)
}

#[test]
fn centered_hit_is_frictionless_conserves_momentum_and_ends_the_shot() {
    let p = Vec2::new(-HALF_WIDTH - RADIUS - 0.025, 0.);
    let v = Vec2::new(100., 0.);
    for (mut ball, mass) in [(Ball::launch(p, v), MASS), (Ball::sling(p, v), SLING_MASS)] {
        let mut body = Body {
            gravity: 0.0,
            ..Body::default()
        };

        assert_eq!(ball.v.x, SPEED_CAP);
        let hit = step(&mut ball, &mut body).unwrap();
        near(hit.fraction, 0.5);
        near(hit.point.x, -HALF_WIDTH);
        near(hit.point.y, 0.0);
        near(hit.impulse.x, body.v.x);
        near(body.spin, 0.0);
        near(body.v.x + mass * ball.v.x, mass * SPEED_CAP);
        near(body.v.x - ball.v.x, 0.65 * SPEED_CAP);
        assert!(!ball.active);
        let saved = body;
        assert!(ball.step(body.pose(), &mut body).is_none());
        assert_eq!(body, saved);
    }
}

#[test]
fn shifted_load_changes_the_lever_arm_and_replay_is_exact() {
    let mut initial = Body {
        gravity: 0.0,
        ..Body::default()
    };
    initial.set_load(Load {
        mass: 0.25,
        at: Vec2::new(0.5, 0.0),
    });
    for x in [0.1, 0.48] {
        let shot = Ball::launch(
            Vec2::new(x, HALF_HEIGHT + RADIUS + 0.01),
            Vec2::new(0.0, -6.0),
        );
        let replay = |mut ball, mut body| {
            let hit = step(&mut ball, &mut body).unwrap();
            (hit, body)
        };
        let (hit, body) = replay(shot, initial);
        let recording = serde_json::to_vec(&(shot, initial)).unwrap();
        let (copy, start) = serde_json::from_slice(&recording).unwrap();
        assert_eq!(replay(copy, start), (hit, body));
        let arm = x - 0.1;
        near(
            hit.impulse.y,
            -1.65 * 6.0 / (1.0 / MASS + 0.8 + arm * arm / body.inertia),
        );
        near(body.spin, arm * hit.impulse.y / body.inertia);
    }
}

#[test]
fn sweep_finds_a_corner_crossing_with_both_endpoints_outside() {
    let normal = Vec2::new(1.0, 1.0) * (0.5_f32).sqrt();
    let tangent = normal.perp();
    let mut body = Body {
        gravity: 0.0,
        ..Body::default()
    };
    let shoot = |offset| {
        let center = Vec2::new(HALF_WIDTH, HALF_HEIGHT) + normal * (RADIUS + offset);
        Ball::launch(center - tangent * 0.025, tangent * SPEED_CAP)
    };
    let mut hit = shoot(-0.001);
    let mut end = hit;
    end.p += end.v * DT;
    assert!(!hit.overlaps(body.pose()) && !end.overlaps(body.pose()));
    let mut miss = shoot(0.001);
    let baseline = body;
    assert!(step(&mut miss, &mut body).is_none());
    assert_eq!(body, baseline);
    let impact = step(&mut hit, &mut body).unwrap();
    assert!(impact.fraction < 0.5);
    near(impact.point.x, HALF_WIDTH);
    near(impact.point.y, HALF_HEIGHT);
    assert!(body.spin.abs() > 0.01);
}

#[test]
fn moving_and_rotating_body_can_hit_a_slow_shot() {
    let mut body = Body {
        gravity: 0.0,
        spin: 12.0,
        v: Vec2::new(0.0, 1.0),
        ..Body::default()
    };
    let mut ball = Ball::launch(
        Vec2::new(0.45, HALF_HEIGHT + RADIUS + 0.01),
        Vec2::new(0.0, 0.5),
    );
    let hit = step(&mut ball, &mut body).unwrap();
    assert!(hit.fraction > 0.0 && hit.fraction < 1.0);
    assert!(hit.impulse.y < 0.0 && body.spin < 12.0);
}

#[test]
fn wall_precedes_later_hit_inside_the_same_tick() {
    let mut body = Body {
        gravity: 0.0,
        ..Body::default()
    };
    let wall_x = body.half.x - RADIUS;
    body.c.x = wall_x - RADIUS - HALF_WIDTH - 0.02;
    let mut ball = Ball::launch(Vec2::new(wall_x - 0.01, 0.0), Vec2::new(12.0, 0.0));
    let hit = step(&mut ball, &mut body).unwrap();
    assert!(ball.banked && !ball.active);
    near(hit.fraction, 0.01 / 0.05 + 0.02 / 0.045);
    assert!(hit.impulse.x < 0.0);
}

#[test]
fn corner_is_one_bank_and_second_wall_ends_the_shot() {
    let mut body = Body::default();
    let p = body.half - Vec2::new(RADIUS + 0.015625, RADIUS + 0.015625);
    let mut ball = Ball::launch(p, Vec2::new(8.0, 8.0));
    assert!(step(&mut ball, &mut body).is_none());
    assert!(ball.active && ball.banked);
    near(ball.v.x, -7.2);
    near(ball.v.y, -7.2);
    ball.p = Vec2::new(-body.half.x + RADIUS + 0.01, 1.0);
    assert!(step(&mut ball, &mut body).is_none());
    assert!(!ball.active);
}

#[test]
fn miss_leaves_body_untouched_and_expires_on_fixed_clock() {
    for gravity in [-5.0, 5.0] {
        let mut body = Body {
            gravity,
            ..Body::default()
        };
        let mut control = body;
        let mut ball = Ball::launch(Vec2::new(-3.0, 1.0), Vec2::new(0.5, 0.0));
        for tick in 1..=480 {
            assert!(step(&mut ball, &mut body).is_none());
            control.step([0.0; 8], None);
            assert_eq!(body, control);
            assert_eq!(ball.active, tick < LIFETIME);
            assert_eq!(ball.p.y, 1.0);
        }
        assert!(!ball.active);
    }
}

#[test]
fn simultaneous_hits_choose_only_the_frontmost_body() {
    let mut copies = [Body::default(); 2];
    let mut ball = Ball::launch(Vec2::new(-0.58, 0.0), Vec2::new(8.0, 0.0));
    let (index, _) = ball.step_many(&[Pose::default(); 2], &mut copies).unwrap();
    assert_eq!(index, 0);
    assert!(copies[0].v.x > 0.0);
    assert_eq!(copies[1], Body::default());
}

#[test]
fn slow_rotation_contact_near_the_spin_axis() {
    let mut body = Body {
        gravity: 0.0,
        spin: 6.0,
        ..Body::default()
    };
    let mut ball = Ball::launch(
        Vec2::new(0.008, HALF_HEIGHT + RADIUS + 0.0001),
        Vec2::new(0.0, -0.002),
    );
    assert!(!ball.overlaps(body.pose()));
    let impact = step(&mut ball, &mut body).unwrap();
    assert!(impact.fraction > 0.0 && impact.fraction < 1.0);
}

#[test]
fn touching_while_separating_cannot_pull_the_body() {
    let mut body = Body::default();
    let mut ball = Ball::launch(Vec2::new(HALF_WIDTH + RADIUS, 0.0), Vec2::new(2.0, 0.0));
    assert!(ball.overlaps(body.pose()));
    assert!(ball.step(body.pose(), &mut body).is_none());
    assert_eq!(body, Body::default());
}

#[test]
fn earlier_contact_wins_over_draw_order() {
    let mut bodies = [Body::default(); 2];
    bodies[1].c.x = -0.01;
    let before = bodies.map(|body| body.pose());
    let mut ball = Ball::launch(Vec2::new(-0.58, 0.0), Vec2::new(8.0, 0.0));
    let (index, _) = ball.step_many(&before, &mut bodies).unwrap();
    assert_eq!(index, 1);
    assert_eq!(bodies[0], Body::default());
    assert!(bodies[1].v.x > 0.0);
}

#[test]
fn pressing_near_a_wall_or_rotated_button_leaves_room_for_the_ball() {
    let body = Body {
        angle: 0.4,
        ..Body::default()
    };
    let p = Ball::placement(body.half, &body).unwrap();
    assert_eq!(p, body.half - Vec2::new(RADIUS, RADIUS));
    let edge = Vec2::new(HALF_WIDTH + 0.001, 0.).rotate(body.angle);
    let clear = Ball::placement(edge, &body).unwrap();
    assert!(!Ball::launch(clear, Vec2::new(1., 0.)).overlaps(body.pose()));
    near(clear.length(), HALF_WIDTH + RADIUS + 0.01 / 144.);
    assert!(Ball::placement(body.c, &body).is_none());
}

#[test]
fn prediction_matches_live_shots_tick_for_tick_without_changing_the_pilot() {
    use thrustify::live::{Live, State};
    use thrustify::pilot::Pilot;

    let pilot = Pilot::parse(include_bytes!("../models/pilot.bin")).unwrap();
    // Direct, banked, timeout and a shot at a falling button.
    for (velocity, powered, expect_bank, expect_hit) in [
        (Vec2::new(6., 0.), true, false, true),
        (Vec2::new(-8., 0.), true, true, true),
        (Vec2::new(0., 0.75), true, false, false),
        (Vec2::new(9., -0.5), false, false, true),
    ] {
        let mut live = Live::new(State::new(&pilot, Vec2::new(4., 3.)));
        for _ in 0..17 {
            live.advance(&pilot);
        }
        live.powered = powered;
        let initial = live.state;
        let ball = Ball::sling(Vec2::new(-2., 0.), velocity);
        let mut positions = Vec::new();
        let hit = live.predict_shot(&pilot, ball, |p| positions.push(p));
        assert_eq!(hit, expect_hit);
        assert_eq!(live.state.body, initial.body);
        assert_eq!(live.state.hidden, initial.hidden);
        assert_eq!(live.state.requested, initial.requested);
        assert_eq!(live.state.tick, initial.tick);
        assert!(live.ball.is_none());

        live.ball = Some(ball);
        let mut banked = false;
        for &p in &positions[..positions.len() - 1] {
            let actual = live.ball.unwrap();
            assert_eq!(p, actual.p);
            banked |= actual.banked;
            live.advance(&pilot);
        }
        assert_eq!(banked, expect_bank);
        assert!(live.ball.is_none());
        if hit {
            let endpoint = *positions.last().unwrap();
            let pose = live.state.body.pose();
            let local = (endpoint - pose.p).rotate(-pose.angle);
            assert!((local.x.abs() - HALF_WIDTH - RADIUS).abs() < 0.005);
        } else {
            assert_eq!(positions.len(), LIFETIME as usize + 1);
        }
    }
}
