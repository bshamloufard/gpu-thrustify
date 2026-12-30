//! Wall sweep and contact impulses in a fixed point and wall order.
use super::{Body, Vec2, BL, BR, DT, FOOT, HALF_HEIGHT, HALF_WIDTH, TL, TR};

const CONTACT_POINTS: [Vec2; 5] = [BL, BR, TL, TR, Vec2::new(-HALF_WIDTH, -HALF_HEIGHT - FOOT)];
const NORMALS: [Vec2; 4] = [
    Vec2::new(1., 0.),
    Vec2::new(-1., 0.),
    Vec2::new(0., 1.),
    Vec2::new(0., -1.),
];
const CONTACT_EPS: f32 = 2e-6;
const MAX_TRAVEL: f32 = 0.025;
const FRICTION: f32 = 0.4;
const RESTITUTION: f32 = 0.12;
const BOUNCE_THRESHOLD: f32 = 0.25;
const SOLVER_PASSES: usize = 8;
const MAX_SUBSTEPS: usize = 64;
const BODY_RADIUS: f32 = 0.54; // Includes the landing foot.

impl Body {
    pub(super) fn sweep(&mut self) -> bool {
        let radius = self.radius();
        let travel = (self.v.length() + radius * self.spin.abs()) * DT;
        if self.inside(radius + travel) {
            self.advance(DT);
            return false;
        }
        // Bound translation and rotation together so fast motion cannot skip a wall.
        let parts = ((travel / MAX_TRAVEL).ceil() as usize).clamp(1, MAX_SUBSTEPS);
        let mut touched = false;
        for _ in 0..parts {
            self.advance(DT / parts as f32);
            touched |= self.resolve_contacts();
        }
        touched
    }

    fn advance(&mut self, dt: f32) {
        self.c += self.v * dt;
        self.angle += self.spin * dt;
    }

    fn radius(&self) -> f32 {
        BODY_RADIUS + self.q.length()
    }

    fn inside(&self, radius: f32) -> bool {
        self.c.x.abs() + radius < self.half.x && self.c.y.abs() + radius < self.half.y
    }

    fn arms(&self) -> [Vec2; CONTACT_POINTS.len()] {
        let (s, c) = self.angle.sin_cos();
        let axis = Vec2::new(c, s);
        CONTACT_POINTS.map(|point| {
            let r = point - self.q;
            axis * r.x + axis.perp() * r.y
        })
    }

    pub fn touching(&self) -> bool {
        if self.inside(self.radius()) {
            return false;
        }
        self.arms().into_iter().any(|arm| {
            let p = self.c + arm;
            p.x.abs() >= self.half.x - CONTACT_EPS || p.y.abs() >= self.half.y - CONTACT_EPS
        })
    }

    /// Preserve screen coordinates relative to top left. Report forced displacement.
    pub fn resize(&mut self, half: Vec2) -> bool {
        self.c += Vec2::new(self.half.x - half.x, half.y - self.half.y);
        self.half = half;
        let arms = self.arms();
        let mut corrected = false;
        for n in NORMALS {
            for &arm in &arms {
                let depth = -self.gap(n) - arm.dot(n);
                if depth > 0. {
                    self.c += n * depth;
                    corrected = true;
                }
            }
        }
        corrected
    }

    fn gap(&self, n: Vec2) -> f32 {
        self.c.dot(n) + self.half.dot(n).abs()
    }

    fn resolve_contacts(&mut self) -> bool {
        let arms = self.arms();
        let mut touched = false;
        for n in NORMALS {
            let gap = self.gap(n);
            let mut depth = 0f32;
            let mut points = [Contact::default(); CONTACT_POINTS.len()];
            let mut count = 0;
            for arm in arms {
                let distance = gap + arm.dot(n);
                if distance > CONTACT_EPS {
                    continue;
                }
                depth = depth.max(-distance);
                points[count] = Contact::new(self, arm, n);
                count += 1;
            }
            if count == 0 {
                continue;
            }
            touched = true;
            self.c += n * depth.min(MAX_TRAVEL);
            for _ in 0..SOLVER_PASSES {
                for point in &mut points[..count] {
                    point.solve(self, n);
                }
            }
        }
        touched
    }
}

/// Accumulated impulses for a single wall contact during this substep.
#[derive(Clone, Copy, Default)]
struct Contact {
    arm: Vec2,
    bounce: f32,
    normal: f32,
    friction: f32,
}

impl Contact {
    fn new(body: &Body, arm: Vec2, n: Vec2) -> Self {
        let speed = body.velocity_at(arm).dot(n);
        let bounce = if speed < -BOUNCE_THRESHOLD {
            -RESTITUTION * speed
        } else {
            0.
        };
        Self {
            arm,
            bounce,
            ..Self::default()
        }
    }

    fn solve(&mut self, body: &mut Body, n: Vec2) {
        let effective_mass = |axis: Vec2| {
            let lever = self.arm.cross(axis);
            1. / (1. / body.mass + lever * lever / body.inertia)
        };
        let normal_mass = effective_mass(n);
        let tangent = n.perp();
        let tangent_mass = effective_mass(tangent);
        let normal =
            (self.normal + (self.bounce - body.velocity_at(self.arm).dot(n)) * normal_mass).max(0.);
        body.impulse(body.c + self.arm, n * (normal - self.normal));
        self.normal = normal;

        let limit = normal * FRICTION;
        let friction = (self.friction - body.velocity_at(self.arm).dot(tangent) * tangent_mass)
            .clamp(-limit, limit);
        body.impulse(body.c + self.arm, tangent * (friction - self.friction));
        self.friction = friction;
    }
}
