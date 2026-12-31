use thrustify::{
    ball::{Ball, Hit, HEAVY_MASS, LIFETIME_TICKS, LIGHT_MASS, MAX_SPEED, RADIUS},
    physics::{Body, Command, Load, Vec2, BUTTON_WIDTH_PX, DT, GRAVITY, HALF_HEIGHT, HALF_WIDTH},
};

const RESTITUTION: f32 = 0.65;
const TOP_RIGHT: Vec2 = Vec2::new(HALF_WIDTH, HALF_HEIGHT);

fn floating_body() -> Body {
    Body {
        gravity: 0.,
        ..Body::default()
    }
}

fn step(ball: &mut Ball, body: &mut Body) -> Option<Hit> {
    let before = body.pose();
    body.step(Command::default(), None);
    ball.step(before, body)
}

fn assert_near(actual: f32, expected: f32) {
    assert!((actual - expected).abs() < 3e-5, "{actual} vs {expected}");
}

#[test]
fn a_centered_hit_conserves_momentum_and_ends_the_shot() {
    let position = Vec2::new(-HALF_WIDTH - RADIUS - 0.025, 0.);
    let too_fast = Vec2::new(100., 0.);
    for (mut ball, mass) in [
        (Ball::light(position, too_fast), LIGHT_MASS),
        (Ball::heavy(position, too_fast), HEAVY_MASS),
    ] {
        assert_eq!(ball.velocity.x, MAX_SPEED);
        let mut body = floating_body();
        let hit = step(&mut ball, &mut body).unwrap();
        assert_near(hit.tick_fraction, 0.5);
        assert_near(hit.point.x, -HALF_WIDTH);
        assert_near(hit.point.y, 0.);
        assert_near(hit.impulse.x, body.velocity.x);
        assert_near(body.spin, 0.);
        assert_near(body.velocity.x + mass * ball.velocity.x, mass * MAX_SPEED);
        assert_near(body.velocity.x - ball.velocity.x, RESTITUTION * MAX_SPEED);

        assert!(!ball.active);
        let after = body;
        assert!(ball.step(body.pose(), &mut body).is_none());
        assert_eq!(body, after);
    }
}

#[test]
fn a_hit_acts_on_the_loaded_center_of_mass_and_repeats_exactly_from_json() {
    let mut start = floating_body();
    start.set_load(Load {
        mass: 0.25,
        position: Vec2::new(0.5, 0.),
    });
    for x in [0.1, 0.48] {
        let above = Vec2::new(x, HALF_HEIGHT + RADIUS + 0.01);
        let launch = Ball::light(above, Vec2::new(0., -6.));
        let (mut ball, mut body) = (launch, start);
        let hit = step(&mut ball, &mut body).unwrap();
        let lever = x - 0.1;
        let inverse_mass = 1. / LIGHT_MASS + 0.8 + lever * lever / body.inertia;
        assert_near(hit.impulse.y, -(1. + RESTITUTION) * 6. / inverse_mass);
        assert_near(body.spin, lever * hit.impulse.y / body.inertia);

        let json = serde_json::to_vec(&(launch, start)).unwrap();
        let (mut ball, mut repeated): (Ball, Body) = serde_json::from_slice(&json).unwrap();
        assert_eq!(step(&mut ball, &mut repeated), Some(hit));
        assert_eq!(repeated, body);
    }
}

#[test]
fn a_fast_ball_cannot_skip_a_corner_between_two_ticks() {
    let normal = Vec2::new(1., 1.) * 0.5_f32.sqrt();
    let tangent = normal.perpendicular();
    let pass_corner_at = |clearance| {
        let nearest = TOP_RIGHT + normal * (RADIUS + clearance);
        Ball::light(nearest - tangent * 0.025, tangent * MAX_SPEED)
    };
    let mut body = floating_body();
    let untouched = body;
    assert!(step(&mut pass_corner_at(0.001), &mut body).is_none());
    assert_eq!(body, untouched);

    let mut ball = pass_corner_at(-0.001);
    let mut end = ball;
    end.position += end.velocity * DT;
    assert!(!ball.overlaps(body.pose()) && !end.overlaps(body.pose()));
    let hit = step(&mut ball, &mut body).unwrap();
    assert!(hit.tick_fraction < 0.5);
    assert_near(hit.point.x, TOP_RIGHT.x);
    assert_near(hit.point.y, TOP_RIGHT.y);
    assert!(body.spin.abs() > 0.01);
}

#[test]
fn a_turning_button_can_run_into_a_slow_ball() {
    let mut body = Body {
        spin: 12.,
        velocity: Vec2::new(0., 1.),
        ..floating_body()
    };
    let above = Vec2::new(0.45, HALF_HEIGHT + RADIUS + 0.01);
    let hit = step(&mut Ball::light(above, Vec2::new(0., 0.5)), &mut body).unwrap();
    assert!(hit.tick_fraction > 0. && hit.tick_fraction < 1.);
    assert!(hit.impulse.y < 0. && body.spin < 12.);
}

#[test]
fn a_slow_ball_can_hit_next_to_the_spin_axis() {
    let mut body = Body {
        spin: 6.,
        ..floating_body()
    };
    let above = Vec2::new(0.008, HALF_HEIGHT + RADIUS + 0.0001);
    let mut ball = Ball::light(above, Vec2::new(0., -0.002));
    assert!(!ball.overlaps(body.pose()));
    let hit = step(&mut ball, &mut body).unwrap();
    assert!(hit.tick_fraction > 0. && hit.tick_fraction < 1.);
}

#[test]
fn a_ball_can_bank_and_hit_in_the_same_tick() {
    let mut body = floating_body();
    let wall_x = body.half_viewport.x - RADIUS;
    body.center_of_mass.x = wall_x - RADIUS - HALF_WIDTH - 0.02;
    let mut ball = Ball::light(Vec2::new(wall_x - 0.01, 0.), Vec2::new(12., 0.));
    let hit = step(&mut ball, &mut body).unwrap();
    assert!(ball.banked && !ball.active);
    assert_near(hit.tick_fraction, 0.01 / 0.05 + 0.02 / 0.045);
    assert!(hit.impulse.x < 0.);
}

#[test]
fn a_corner_counts_as_one_bank_and_the_next_wall_ends_the_shot() {
    let mut body = Body::default();
    let corner = body.half_viewport - Vec2::new(RADIUS, RADIUS);
    let start = corner - Vec2::new(0.015625, 0.015625);
    let mut ball = Ball::light(start, Vec2::new(8., 8.));
    assert!(step(&mut ball, &mut body).is_none());
    assert!(ball.active && ball.banked);
    assert_near(ball.velocity.x, -7.2);
    assert_near(ball.velocity.y, -7.2);

    ball.position = Vec2::new(0.01 - corner.x, 1.);
    assert!(step(&mut ball, &mut body).is_none());
    assert!(!ball.active);
}

#[test]
fn a_miss_never_touches_the_button_and_expires() {
    for gravity in [-GRAVITY, GRAVITY] {
        let mut body = Body {
            gravity,
            ..Body::default()
        };
        let mut undisturbed = body;
        let mut ball = Ball::light(Vec2::new(-3., 1.), Vec2::new(0.5, 0.));
        for tick in 1..=LIFETIME_TICKS {
            assert!(step(&mut ball, &mut body).is_none());
            undisturbed.step(Command::default(), None);
            assert_eq!(body, undisturbed);
            assert_eq!(ball.active, tick < LIFETIME_TICKS);
            assert_eq!(ball.position.y, 1.);
        }
    }
}

#[test]
fn a_ball_that_moves_away_does_not_pull_the_button() {
    let mut body = Body::default();
    let beside = Vec2::new(HALF_WIDTH + RADIUS, 0.);
    let mut ball = Ball::light(beside, Vec2::new(2., 0.));
    assert!(ball.overlaps(body.pose()));
    assert!(ball.step(body.pose(), &mut body).is_none());
    assert_eq!(body, Body::default());
}

#[test]
fn a_launch_position_is_inside_the_walls_and_clear_of_the_button() {
    let body = Body {
        angle: 0.4,
        ..Body::default()
    };
    let corner = Ball::nearest_free_position(body.half_viewport, &body).unwrap();
    assert_eq!(corner, body.half_viewport - Vec2::new(RADIUS, RADIUS));

    let edge = Vec2::new(HALF_WIDTH + 0.001, 0.).rotate(body.angle);
    let beside = Ball::nearest_free_position(edge, &body).unwrap();
    assert!(!Ball::light(beside, Vec2::new(1., 0.)).overlaps(body.pose()));
    let clearance = 0.01 / BUTTON_WIDTH_PX;
    assert_near(beside.length(), HALF_WIDTH + RADIUS + clearance);

    assert!(Ball::nearest_free_position(body.center_of_mass, &body).is_none());
}
