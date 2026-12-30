//! Withheld interaction. The ball coasts independently of the pilot and gravity.
use crate::physics::{Body, Pose, Vec2, DT, HALF_HEIGHT, HALF_WIDTH, HZ, PX};
use serde::{Deserialize, Serialize};

pub const RADIUS: f32 = 9.0 / PX;
pub const SPEED_CAP: f32 = 12.0;
/// Original projectile for the frozen impact benchmark and old replays.
pub const MASS: f32 = 0.18;
pub const SLING_MASS: f32 = 1.5;
pub const LIFETIME: u32 = 2 * HZ as u32;
const BANK_RESTITUTION: f32 = 0.9;
const HIT_RESTITUTION: f32 = 0.65;
const CONTACT_EPS: f32 = 1e-6;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ball {
    pub p: Vec2,
    pub v: Vec2,
    pub age: u32,
    pub banked: bool,
    pub active: bool,
    #[serde(default, skip_serializing_if = "is_light")]
    heavy: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hit {
    /// Time within this physics tick in [0, 1].
    pub fraction: f32,
    pub point: Vec2,
    pub impulse: Vec2,
}

fn is_light(heavy: &bool) -> bool {
    !heavy
}

fn closest(local: Vec2) -> Vec2 {
    Vec2::new(
        local.x.clamp(-HALF_WIDTH, HALF_WIDTH),
        local.y.clamp(-HALF_HEIGHT, HALF_HEIGHT),
    )
}

fn wall_time(p: f32, v: f32, half: f32) -> f32 {
    if v == 0.0 {
        return f32::INFINITY;
    }
    ((half - RADIUS - p * v.signum()) / (v.abs() * DT)).max(0.0)
}

impl Ball {
    /// Fit a new shot just inside the walls and clear of the visible rectangle.
    /// A moving button can temporarily cover the chosen launch point.
    pub fn placement(point: Vec2, body: &Body) -> Option<Vec2> {
        let edge = body.half - Vec2::new(RADIUS, RADIUS);
        if edge.x <= 0. || edge.y <= 0. {
            return None;
        }
        let mut p = Vec2::new(
            point.x.clamp(-edge.x, edge.x),
            point.y.clamp(-edge.y, edge.y),
        );
        let pose = body.pose();
        let local = (p - pose.p).rotate(-pose.angle);
        let separation = local - closest(local);
        let distance = separation.length();
        if distance == 0. {
            return None;
        }
        if distance <= RADIUS {
            let clearance = RADIUS + 0.01 / PX;
            p += separation.rotate(pose.angle) * ((clearance - distance) / distance);
        }
        (p.x.abs() <= edge.x && p.y.abs() <= edge.y).then_some(p)
    }

    pub fn launch(p: Vec2, velocity: Vec2) -> Self {
        let speed = velocity.length();
        let active = p.x.is_finite() && p.y.is_finite() && speed.is_finite() && speed > 0.0;
        Self {
            p,
            v: velocity * (SPEED_CAP / speed.max(SPEED_CAP)),
            age: 0,
            banked: false,
            active,
            heavy: false,
        }
    }

    pub fn sling(p: Vec2, velocity: Vec2) -> Self {
        Self {
            heavy: true,
            ..Self::launch(p, velocity)
        }
    }

    fn mass(&self) -> f32 {
        if self.heavy {
            SLING_MASS
        } else {
            MASS
        }
    }

    pub fn overlaps(&self, pose: Pose) -> bool {
        let local = (self.p - pose.p).rotate(-pose.angle);
        (local - closest(local)).length() <= RADIUS
    }

    /// Sweep from the body's pre-step pose to its completed pose. Apply the
    /// collision to the completed velocity and spin before the next observation.
    pub fn step(&mut self, before: Pose, body: &mut Body) -> Option<Hit> {
        self.step_many(std::slice::from_ref(&before), std::slice::from_mut(body))
            .map(|(_, hit)| hit)
    }

    /// All bodies share one viewport. A tie favors the frontmost (first) body
    /// and a button impact takes precedence over a simultaneous wall impact.
    pub fn step_many(&mut self, before: &[Pose], bodies: &mut [Body]) -> Option<(usize, Hit)> {
        assert_eq!(before.len(), bodies.len());
        let half = bodies.first()?.half;
        if !self.active {
            return None;
        }
        self.age += 1;
        let mut time = 0.0;
        while time < 1.0 {
            let x = wall_time(self.p.x, self.v.x, half.x);
            let y = wall_time(self.p.y, self.v.y, half.y);
            let end = (time + x.min(y)).min(1.0);
            let first = bodies
                .iter()
                .enumerate()
                .filter_map(|(index, body)| {
                    let (hit, arm) = self.sweep(before[index], body, time, end)?;
                    Some((index, hit, arm))
                })
                .min_by(|a, b| a.1.fraction.total_cmp(&b.1.fraction));
            if let Some((index, hit, arm)) = first {
                let body = &mut bodies[index];
                body.impulse(body.c + arm, hit.impulse);
                self.p += self.v * ((hit.fraction - time) * DT);
                self.v = self.v - hit.impulse * (1.0 / self.mass());
                self.active = false;
                return Some((index, hit));
            }
            self.p += self.v * ((end - time) * DT);
            if x.min(y) > 1.0 - time {
                break;
            }
            if self.banked {
                self.active = false;
                break;
            }
            self.banked = true;
            if x <= y + CONTACT_EPS {
                self.v.x *= -BANK_RESTITUTION;
            }
            if y <= x + CONTACT_EPS {
                self.v.y *= -BANK_RESTITUTION;
            }
            time = end;
        }
        self.active &= self.age < LIFETIME;
        None
    }

    fn sweep(&self, before: Pose, body: &Body, start: f32, end: f32) -> Option<(Hit, Vec2)> {
        let c0 = before.p + body.q.rotate(before.angle);
        let travel = body.c - c0;
        let turn = body.angle - before.angle;
        let relative = self.v * DT - travel;
        let speed = relative.length();
        let mut time = start;
        for _ in 0..64 {
            let angle = before.angle + turn * time;
            let center = c0 + travel * time;
            let ball = self.p + self.v * ((time - start) * DT);
            let local = (ball - center).rotate(-angle) + body.q;
            let nearest = closest(local);
            let separation = nearest - local;
            let distance = separation.length();
            if distance == 0.0 {
                return None;
            }
            let normal = separation.rotate(angle) * distance.recip();
            let gap = distance - RADIUS;
            if gap <= CONTACT_EPS {
                let arm = (nearest - body.q).rotate(angle);
                let closing = (self.v - body.v - arm.perp() * body.spin).dot(normal);
                if closing <= 0.0 {
                    return None;
                }
                let inverse_mass =
                    1.0 / self.mass() + 1.0 / body.mass + arm.cross(normal).powi(2) / body.inertia;
                let impulse = normal * ((1.0 + HIT_RESTITUTION) * closing / inverse_mass);
                let hit = Hit {
                    fraction: time,
                    point: center + arm,
                    impulse,
                };
                return Some((hit, arm));
            }

            // In the rotating frame the box is stationary. Bound the ball's
            // acceleration (Coriolis plus centripetal) through the rest of the
            // segment to advance safely along the current separating axis.
            let remaining = end - time;
            let offset = ball - center;
            let closing = (relative - offset.perp() * turn).dot(normal);
            let acceleration =
                2.0 * turn.abs() * speed + turn * turn * (offset.length() + remaining * speed);
            let bound = closing + 0.5 * acceleration * remaining;
            if bound <= 0.0 || gap > bound * remaining + CONTACT_EPS {
                break;
            }
            time = (time + gap / bound).min(end);
        }
        None
    }
}
