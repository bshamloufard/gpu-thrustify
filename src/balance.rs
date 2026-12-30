//! Independent static balance and one-second momentum tests. Neither is a pilot.
use crate::physics::{Body, JETS, PX};
use serde::Serialize;

type Wrench = [f64; 3];

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Margins {
    /// Largest pure changes to Fx, Fy and torque from the level hover wrench.
    pub negative: Wrench,
    pub positive: Wrench,
}

fn dot(a: Wrench, b: Wrench) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: Wrench, b: Wrench) -> Wrench {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// The achievable wrench set is a sum of eight line segments. Each facet is
/// parallel to a pair of segments. Include zero-capacity coordinate axes so the
/// same half-space test also handles a plane, a line or a single point.
pub fn equilibrium(body: &Body) -> Option<Margins> {
    let mut generators = [[0.; 3]; 11];
    for (i, (p, f)) in JETS.into_iter().enumerate() {
        if body.broken & (1 << i) == 0 {
            let x = p.x as f64 - body.q.x as f64;
            let y = p.y as f64 - body.q.y as f64;
            generators[i] = [f.x as f64, f.y as f64, x * f.y as f64 - y * f.x as f64];
        }
    }
    generators[8..].copy_from_slice(&[[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]);
    let target = [0., -(body.gravity as f64) * body.mass as f64, 0.];
    let mut margins = Margins {
        negative: [f64::INFINITY; 3],
        positive: [f64::INFINITY; 3],
    };
    for (i, &a) in generators.iter().enumerate() {
        for &b in &generators[..i] {
            let n = cross(a, b);
            let length = dot(n, n).sqrt();
            if length < 1e-12 {
                continue;
            }
            let unit = n.map(|v| v / length);
            for normal in [unit, unit.map(|v| -v)] {
                let support: f64 = generators[..8]
                    .iter()
                    .map(|&g| dot(normal, g).max(0.))
                    .sum();
                let slack = support - dot(normal, target);
                if slack < -1e-9 {
                    return None;
                }
                for (axis, projection) in normal.into_iter().enumerate() {
                    if projection.abs() < 1e-12 {
                        continue;
                    }
                    let limit = slack.max(0.) / projection.abs();
                    let bounds = if projection > 0. {
                        &mut margins.positive
                    } else {
                        &mut margins.negative
                    };
                    bounds[axis] = bounds[axis].min(limit);
                }
            }
        }
    }
    Some(margins)
}

/// Certificate for a fixed load, gravity and mask, with no support or contact.
/// A failed static equilibrium test by itself says nothing about a timed hold.
pub fn no_lift(body: &Body) -> bool {
    use crate::score::{MAX_COS, MAX_SIN};
    let mass = body.mass as f64;
    let offset = (body.q.x as f64).hypot(body.q.y as f64);
    if !(1.0..=2.0).contains(&mass) || !(0.0..=0.5).contains(&offset) || body.gravity.abs() != 5. {
        return false;
    }

    // Relax the angle independently for every jet. Ignore adverse vertical
    // contributions entirely, retaining even their most favorable horizontal tilt.
    let mut upper = 0.;
    for (i, (_, force)) in JETS.into_iter().enumerate() {
        if body.broken & (1 << i) == 0 {
            let lift = -body.gravity.signum() * force.y;
            upper += force.x.abs() as f64 * MAX_SIN as f64 + lift.max(0.) as f64 * MAX_COS as f64;
        }
    }

    // Score bounds the same f32 sin/cos used in physics. The rotated offset
    // has norm <1.0002 |q|. Allow 0.1% on spin and 1e-5 on the velocity tests.
    let speed = 2. / PX as f64 + 1.001 * 2f64.to_radians() * offset + 1e-5;

    // Each product/add in the sum of eight jets and rotation is below 128
    // in magnitude (roundoff <1e-5), hence <0.001 acceleration error including
    // reciprocal mass and dt. Each scored velocity is below 0.04, with <1e-7
    // rounding per update. Over 240 steps at mass <=2 the impulse error is
    // <= 2*(0.001 + 240*1e-7) < 0.01, rounded outwards.
    5. * mass - upper > 2. * mass * speed + 0.01
}
