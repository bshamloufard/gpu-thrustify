//! What the working jets can do at all. Independent of every pilot.
use crate::{
    physics::{Body, BUTTON_WIDTH_PX, GRAVITY, JETS, JET_COUNT},
    score::{MAX_COS, MAX_SIN},
};
use serde::Serialize;
use std::array;

/// Horizontal force, vertical force and torque.
type Wrench = [f64; 3];

/// How far each component alone can change before a level hover is lost.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Margins {
    pub negative: Wrench,
    pub positive: Wrench,
}

pub fn hover_margins(body: &Body) -> Option<Margins> {
    let jets = jet_wrenches(body);
    let hover = [0., -(body.gravity as f64) * body.mass as f64, 0.];
    let mut margins = Margins {
        negative: [f64::INFINITY; 3],
        positive: [f64::INFINITY; 3],
    };
    for normal in facet_normals(&jets) {
        let reach: f64 = jets.iter().map(|&jet| dot(normal, jet).max(0.)).sum();
        let slack = reach - dot(normal, hover);
        if slack < -1e-9 {
            return None;
        }
        margins.limit(normal, slack.max(0.));
    }
    Some(margins)
}

impl Margins {
    fn limit(&mut self, normal: Wrench, slack: f64) {
        for (axis, projection) in normal.into_iter().enumerate() {
            if projection.abs() < 1e-12 {
                continue;
            }
            let side = if projection > 0. {
                &mut self.positive
            } else {
                &mut self.negative
            };
            side[axis] = side[axis].min(slack / projection.abs());
        }
    }
}

fn jet_wrenches(body: &Body) -> [Wrench; JET_COUNT] {
    array::from_fn(|i| {
        if body.is_broken(i) {
            return [0.; 3];
        }
        let jet = JETS[i];
        let arm_x = jet.position.x as f64 - body.mass_offset.x as f64;
        let arm_y = jet.position.y as f64 - body.mass_offset.y as f64;
        let (force_x, force_y) = (jet.full_force.x as f64, jet.full_force.y as f64);
        [force_x, force_y, arm_x * force_y - arm_y * force_x]
    })
}

/// Every facet of the reachable wrenches is parallel to two jets, or to axes if few are left.
fn facet_normals(jets: &[Wrench]) -> Vec<Wrench> {
    const AXES: [Wrench; 3] = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    let edges = [jets, &AXES].concat();
    let mut normals = vec![];
    for (i, &a) in edges.iter().enumerate() {
        for &b in &edges[..i] {
            let normal = cross(a, b);
            let length = dot(normal, normal).sqrt();
            if length < 1e-12 {
                continue;
            }
            let unit = normal.map(|component| component / length);
            normals.extend([unit, unit.map(|component| -component)]);
        }
    }
    normals
}

/// Whether a hold is provably impossible. Being unable to hover is no proof, as momentum may help.
pub fn no_lift(body: &Body) -> bool {
    let mass = body.mass as f64;
    let offset = (body.mass_offset.x as f64).hypot(body.mass_offset.y as f64);
    let proof_applies =
        (1.0..=2.0).contains(&mass) && offset <= 0.5 && body.gravity.abs() == GRAVITY;
    if !proof_applies {
        return false;
    }

    // As if every jet could tilt in its own favor and none had to push the wrong way.
    let mut most_lift = 0.;
    for (i, jet) in JETS.into_iter().enumerate() {
        if body.is_broken(i) {
            continue;
        }
        let upright = (-body.gravity.signum() * jet.full_force.y).max(0.) as f64;
        let sideways = jet.full_force.x.abs() as f64;
        most_lift += sideways * MAX_SIN as f64 + upright * MAX_COS as f64;
    }

    // Over the one second of a hold, momentum has to make up for missing lift. Rounded up for f32.
    let most_speed = 2. / BUTTON_WIDTH_PX as f64 + 1.001 * 2f64.to_radians() * offset + 1e-5;
    let most_momentum_change = 2. * mass * most_speed + 0.01;
    GRAVITY as f64 * mass - most_lift > most_momentum_change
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
