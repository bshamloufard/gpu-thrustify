//! Moves the button in steps so short that it cannot skip a wall.
use super::{
    Body, Vec2, BOTTOM_LEFT, BOTTOM_RIGHT, DT, FOOT_HEIGHT, HALF_HEIGHT, HALF_WIDTH, TOP_LEFT,
    TOP_RIGHT,
};

const FOOT: Vec2 = Vec2::new(-HALF_WIDTH, -HALF_HEIGHT - FOOT_HEIGHT);
const FOOT_DISTANCE: f32 = 0.54; // Rounded up.
const CONTACT_POINTS: [Vec2; 5] = [BOTTOM_LEFT, BOTTOM_RIGHT, TOP_LEFT, TOP_RIGHT, FOOT];
const WALL_NORMALS: [Vec2; 4] = [
    Vec2::new(1., 0.),
    Vec2::new(-1., 0.),
    Vec2::new(0., 1.),
    Vec2::new(0., -1.),
];
const TOLERANCE: f32 = 2e-6;
const MAX_TRAVEL: f32 = 0.025;
const MAX_SUBSTEPS: usize = 64;
const SOLVER_PASSES: usize = 8;
const FRICTION: f32 = 0.4;
const RESTITUTION: f32 = 0.12;
const MIN_BOUNCE_SPEED: f32 = 0.25;

type Arms = [Vec2; CONTACT_POINTS.len()];

impl Body {
    pub fn touching(&self) -> bool {
        if self.clears_walls_by(self.reach()) {
            return false;
        }
        self.contact_arms().into_iter().any(|arm| {
            let point = self.center_of_mass + arm;
            point.x.abs() >= self.half_viewport.x - TOLERANCE
                || point.y.abs() >= self.half_viewport.y - TOLERANCE
        })
    }

    /// Keeps the distance to the top left corner, as the page does, unless a wall is in the way.
    pub fn resize(&mut self, half_viewport: Vec2) {
        let old = self.half_viewport;
        self.center_of_mass += Vec2::new(old.x - half_viewport.x, half_viewport.y - old.y);
        self.half_viewport = half_viewport;
        let arms = self.contact_arms();
        for normal in WALL_NORMALS {
            for arm in arms {
                let depth = -self.wall_distance(normal) - arm.dot(normal);
                if depth > 0. {
                    self.center_of_mass += normal * depth;
                }
            }
        }
    }

    pub(super) fn move_between_walls(&mut self) -> bool {
        let reach = self.reach();
        let travel = (self.velocity.length() + reach * self.spin.abs()) * DT;
        if self.clears_walls_by(reach + travel) {
            self.coast(DT);
            return false;
        }
        let substeps = ((travel / MAX_TRAVEL).ceil() as usize).clamp(1, MAX_SUBSTEPS);
        let mut touched = false;
        for _ in 0..substeps {
            self.coast(DT / substeps as f32);
            let arms = self.contact_arms();
            for normal in WALL_NORMALS {
                touched |= self.bounce_off_wall(normal, arms);
            }
        }
        touched
    }

    fn coast(&mut self, dt: f32) {
        self.center_of_mass += self.velocity * dt;
        self.angle += self.spin * dt;
    }

    fn reach(&self) -> f32 {
        FOOT_DISTANCE + self.mass_offset.length()
    }

    fn clears_walls_by(&self, distance: f32) -> bool {
        self.center_of_mass.x.abs() + distance < self.half_viewport.x
            && self.center_of_mass.y.abs() + distance < self.half_viewport.y
    }

    fn wall_distance(&self, normal: Vec2) -> f32 {
        self.center_of_mass.dot(normal) + self.half_viewport.dot(normal).abs()
    }

    fn contact_arms(&self) -> Arms {
        let (sin, cos) = self.angle.sin_cos();
        let axis = Vec2::new(cos, sin);
        CONTACT_POINTS.map(|point| {
            let local = point - self.mass_offset;
            axis * local.x + axis.perpendicular() * local.y
        })
    }

    fn bounce_off_wall(&mut self, normal: Vec2, arms: Arms) -> bool {
        let wall_distance = self.wall_distance(normal);
        let mut depth = 0f32;
        let mut contacts = [None; CONTACT_POINTS.len()];
        for (contact, arm) in contacts.iter_mut().zip(arms) {
            let distance = wall_distance + arm.dot(normal);
            if distance > TOLERANCE {
                continue;
            }
            depth = depth.max(-distance);
            *contact = Some(Contact::new(self, arm, normal));
        }
        if contacts.iter().all(Option::is_none) {
            return false;
        }
        self.center_of_mass += normal * depth.min(MAX_TRAVEL);
        for _ in 0..SOLVER_PASSES {
            for contact in contacts.iter_mut().flatten() {
                contact.solve(self, normal);
            }
        }
        true
    }
}

#[derive(Clone, Copy)]
struct Contact {
    arm: Vec2,
    bounce_speed: f32,
    normal_impulse: f32,
    friction_impulse: f32,
}

impl Contact {
    fn new(body: &Body, arm: Vec2, normal: Vec2) -> Self {
        let speed = body.velocity_at(arm).dot(normal);
        let bounces = speed < -MIN_BOUNCE_SPEED;
        Self {
            arm,
            bounce_speed: if bounces { -RESTITUTION * speed } else { 0. },
            normal_impulse: 0.,
            friction_impulse: 0.,
        }
    }

    fn solve(&mut self, body: &mut Body, normal: Vec2) {
        let missing_speed = self.bounce_speed - body.velocity_at(self.arm).dot(normal);
        let impulse = self.normal_impulse + missing_speed * self.effective_mass(body, normal);
        let impulse = impulse.max(0.);
        self.push(body, normal * (impulse - self.normal_impulse));
        self.normal_impulse = impulse;

        let tangent = normal.perpendicular();
        let max_friction = self.normal_impulse * FRICTION;
        let slip = body.velocity_at(self.arm).dot(tangent);
        let impulse = self.friction_impulse - slip * self.effective_mass(body, tangent);
        let impulse = impulse.clamp(-max_friction, max_friction);
        self.push(body, tangent * (impulse - self.friction_impulse));
        self.friction_impulse = impulse;
    }

    fn effective_mass(&self, body: &Body, axis: Vec2) -> f32 {
        let lever = self.arm.cross(axis);
        1. / (1. / body.mass + lever * lever / body.inertia)
    }

    fn push(&self, body: &mut Body, impulse: Vec2) {
        body.apply_impulse(body.center_of_mass + self.arm, impulse);
    }
}
