//! A ball that the pilot never sees. It feels no gravity, banks off one wall and hits at most once.
use crate::physics::{
    Body, Pose, Vec2, BUTTON_WIDTH_PX, DT, HALF_HEIGHT, HALF_WIDTH, TICKS_PER_SECOND,
};
use serde::{Deserialize, Serialize};
use std::ops::Not;

pub const RADIUS: f32 = 9. / BUTTON_WIDTH_PX;
pub const MAX_SPEED: f32 = 12.;
pub const LIGHT_MASS: f32 = 0.18;
pub const HEAVY_MASS: f32 = 1.5;
pub const LIFETIME_TICKS: u32 = 2 * TICKS_PER_SECOND;
const LAUNCH_CLEARANCE: f32 = 0.01 / BUTTON_WIDTH_PX;
const WALL_RESTITUTION: f32 = 0.9;
const BUTTON_RESTITUTION: f32 = 0.65;
const TOLERANCE: f32 = 1e-6;
const MAX_SWEEP_STEPS: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ball {
    #[serde(rename = "p")]
    pub position: Vec2,
    #[serde(rename = "v")]
    pub velocity: Vec2,
    #[serde(rename = "age")]
    age_ticks: u32,
    pub banked: bool,
    pub active: bool,
    #[serde(default, skip_serializing_if = "Not::not")]
    heavy: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Hit {
    #[serde(rename = "fraction")]
    pub tick_fraction: f32,
    pub point: Vec2,
    pub impulse: Vec2,
}

impl Ball {
    pub fn light(position: Vec2, velocity: Vec2) -> Self {
        let speed = velocity.length();
        let finite = position.x.is_finite() && position.y.is_finite() && speed.is_finite();
        Self {
            position,
            velocity: velocity * (MAX_SPEED / speed.max(MAX_SPEED)),
            age_ticks: 0,
            banked: false,
            active: finite && speed > 0.,
            heavy: false,
        }
    }

    pub fn heavy(position: Vec2, velocity: Vec2) -> Self {
        Self {
            heavy: true,
            ..Self::light(position, velocity)
        }
    }

    pub fn nearest_free_position(point: Vec2, body: &Body) -> Option<Vec2> {
        let limit = body.half_viewport - Vec2::new(RADIUS, RADIUS);
        if limit.x <= 0. || limit.y <= 0. {
            return None;
        }
        let mut position = Vec2::new(
            point.x.clamp(-limit.x, limit.x),
            point.y.clamp(-limit.y, limit.y),
        );
        let pose = body.pose();
        let from_button = offset_from_button(position, pose);
        let distance = from_button.length();
        if distance == 0. {
            return None;
        }
        if distance <= RADIUS {
            let missing = RADIUS + LAUNCH_CLEARANCE - distance;
            position += from_button.rotate(pose.angle) * (missing / distance);
        }
        let inside_walls = position.x.abs() <= limit.x && position.y.abs() <= limit.y;
        inside_walls.then_some(position)
    }

    pub fn overlaps(&self, pose: Pose) -> bool {
        offset_from_button(self.position, pose).length() <= RADIUS
    }

    /// The body has already completed this tick. `before` is its pose from before the tick.
    pub fn step(&mut self, before: Pose, body: &mut Body) -> Option<Hit> {
        if !self.active {
            return None;
        }
        self.age_ticks += 1;
        let mut time = 0.;
        while time < 1. {
            let to_wall_x = ticks_to_wall(self.position.x, self.velocity.x, body.half_viewport.x);
            let to_wall_y = ticks_to_wall(self.position.y, self.velocity.y, body.half_viewport.y);
            let to_wall = to_wall_x.min(to_wall_y);
            let end = (time + to_wall).min(1.);
            if let Some((hit, arm)) = self.sweep(before, body, time, end) {
                body.apply_impulse(body.center_of_mass + arm, hit.impulse);
                self.position += self.velocity * ((hit.tick_fraction - time) * DT);
                self.velocity = self.velocity - hit.impulse * (1. / self.mass());
                self.active = false;
                return Some(hit);
            }
            self.position += self.velocity * ((end - time) * DT);
            if to_wall > 1. - time {
                break;
            }
            if self.banked {
                self.active = false;
                break;
            }
            self.bank(to_wall_x, to_wall_y);
            time = end;
        }
        self.active &= self.age_ticks < LIFETIME_TICKS;
        None
    }

    fn mass(&self) -> f32 {
        if self.heavy {
            HEAVY_MASS
        } else {
            LIGHT_MASS
        }
    }

    fn bank(&mut self, to_wall_x: f32, to_wall_y: f32) {
        self.banked = true;
        if to_wall_x <= to_wall_y + TOLERANCE {
            self.velocity.x *= -WALL_RESTITUTION;
        }
        if to_wall_y <= to_wall_x + TOLERANCE {
            self.velocity.y *= -WALL_RESTITUTION;
        }
    }

    fn sweep(&self, before: Pose, body: &Body, start: f32, end: f32) -> Option<(Hit, Vec2)> {
        let start_center = before.position + body.mass_offset.rotate(before.angle);
        let travel = body.center_of_mass - start_center;
        let turn = body.angle - before.angle;
        let approach = self.velocity * DT - travel;
        let mut time = start;
        for _ in 0..MAX_SWEEP_STEPS {
            let angle = before.angle + turn * time;
            let center = start_center + travel * time;
            let offset = self.position + self.velocity * ((time - start) * DT) - center;
            let local = offset.rotate(-angle) + body.mass_offset;
            let nearest = nearest_button_point(local);
            let to_button = nearest - local;
            let distance = to_button.length();
            if distance == 0. {
                return None;
            }
            let normal = to_button.rotate(angle) * distance.recip();
            let gap = distance - RADIUS;
            if gap <= TOLERANCE {
                let arm = (nearest - body.mass_offset).rotate(angle);
                let hit = Hit {
                    tick_fraction: time,
                    point: center + arm,
                    impulse: self.impulse(body, arm, normal)?,
                };
                return Some((hit, arm));
            }
            // Skip only as much time as the gap needs to close at the highest possible speed.
            let remaining = end - time;
            let closing = max_closing_speed(approach, offset, turn, normal, remaining);
            if closing <= 0. || gap > closing * remaining + TOLERANCE {
                return None;
            }
            time = (time + gap / closing).min(end);
        }
        None
    }

    fn impulse(&self, body: &Body, arm: Vec2, normal: Vec2) -> Option<Vec2> {
        let relative = self.velocity - body.velocity - arm.perpendicular() * body.spin;
        let closing = relative.dot(normal);
        if closing <= 0. {
            return None;
        }
        let lever = arm.cross(normal);
        let inverse_mass = 1. / self.mass() + 1. / body.mass + lever.powi(2) / body.inertia;
        Some(normal * ((1. + BUTTON_RESTITUTION) * closing / inverse_mass))
    }
}

fn offset_from_button(position: Vec2, pose: Pose) -> Vec2 {
    let local = (position - pose.position).rotate(-pose.angle);
    local - nearest_button_point(local)
}

fn nearest_button_point(local: Vec2) -> Vec2 {
    Vec2::new(
        local.x.clamp(-HALF_WIDTH, HALF_WIDTH),
        local.y.clamp(-HALF_HEIGHT, HALF_HEIGHT),
    )
}

fn ticks_to_wall(position: f32, velocity: f32, half_viewport: f32) -> f32 {
    if velocity == 0. {
        return f32::INFINITY;
    }
    let distance = half_viewport - RADIUS - position * velocity.signum();
    (distance / (velocity.abs() * DT)).max(0.)
}

/// Seen from the turning button, per tick and on average over the remaining time.
fn max_closing_speed(approach: Vec2, offset: Vec2, turn: f32, normal: Vec2, remaining: f32) -> f32 {
    let speed = approach.length();
    let closing = (approach - offset.perpendicular() * turn).dot(normal);
    let coriolis = 2. * turn.abs() * speed;
    let centripetal = turn * turn * (offset.length() + remaining * speed);
    closing + 0.5 * (coriolis + centripetal) * remaining
}
