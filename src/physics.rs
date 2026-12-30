//! Rigid button in width units. The origin is the target, with positive y up.
mod contacts;

use serde::{Deserialize, Serialize};
use std::ops::{Add, AddAssign, Mul, Neg, Sub};

pub const HZ: usize = 240;
pub const DT: f32 = 1.0 / HZ as f32;
pub const PX: f32 = 144.0;
pub const FOOT: f32 = 5.0 / PX;
pub const HALF_WIDTH: f32 = 0.5;
pub const HALF_HEIGHT: f32 = 1.0 / 6.0;
const BASE_INERTIA: f32 = 5.0 / 54.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

impl Vec2 {
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }

    pub fn dot(self, other: Self) -> f32 {
        self.x * other.x + self.y * other.y
    }

    pub fn cross(self, other: Self) -> f32 {
        self.x * other.y - self.y * other.x
    }

    pub fn perp(self) -> Self {
        Self::new(-self.y, self.x)
    }

    pub fn length(self) -> f32 {
        self.dot(self).sqrt()
    }

    pub fn rotate(self, angle: f32) -> Self {
        let (s, c) = angle.sin_cos();
        Self::new(c * self.x - s * self.y, s * self.x + c * self.y)
    }
}

impl Add for Vec2 {
    type Output = Self;
    fn add(self, rhs: Self) -> Self {
        Self::new(self.x + rhs.x, self.y + rhs.y)
    }
}
impl AddAssign for Vec2 {
    fn add_assign(&mut self, rhs: Self) {
        *self = *self + rhs
    }
}
impl Sub for Vec2 {
    type Output = Self;
    fn sub(self, rhs: Self) -> Self {
        Self::new(self.x - rhs.x, self.y - rhs.y)
    }
}
impl Mul<f32> for Vec2 {
    type Output = Self;
    fn mul(self, rhs: f32) -> Self {
        Self::new(self.x * rhs, self.y * rhs)
    }
}
impl Neg for Vec2 {
    type Output = Self;
    fn neg(self) -> Self {
        Self::new(-self.x, -self.y)
    }
}

pub type Command = [f32; 8];

pub(crate) fn valid_command(command: &Command) -> bool {
    command.iter().all(|value| (0.0..=1.0).contains(value))
}

const BL: Vec2 = Vec2::new(-HALF_WIDTH, -HALF_HEIGHT);
const BR: Vec2 = Vec2::new(HALF_WIDTH, -HALF_HEIGHT);
const TL: Vec2 = Vec2::new(-HALF_WIDTH, HALF_HEIGHT);
const TR: Vec2 = Vec2::new(HALF_WIDTH, HALF_HEIGHT);
const SIDE_X: f32 = 6.928_203; // 8 cos(30°)
pub const JETS: [(Vec2, Vec2); 8] = [
    (BL, Vec2::new(0., 8.)),
    (BR, Vec2::new(0., 8.)),
    (TL, Vec2::new(0., -8.)),
    (TR, Vec2::new(0., -8.)),
    (BL, Vec2::new(SIDE_X, -4.)),
    (BR, Vec2::new(-SIDE_X, -4.)),
    (TL, Vec2::new(SIDE_X, 4.)),
    (TR, Vec2::new(-SIDE_X, 4.)),
];

/// Pose and velocity of the visible rectangle's geometric center.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pose {
    pub p: Vec2,
    pub v: Vec2,
    pub angle: f32,
    pub spin: f32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Load {
    pub mass: f32,
    pub at: Vec2,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Grab {
    pub at: Vec2,
    pub target: Vec2,
}

/// Position c and velocity v are at the loaded center of mass.
/// q points there from the visible center in body coordinates.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Body {
    pub c: Vec2,
    pub v: Vec2,
    pub angle: f32,
    pub spin: f32,
    pub q: Vec2,
    pub mass: f32,
    pub inertia: f32,
    pub gravity: f32,
    pub broken: u8,
    pub half: Vec2,
}

impl Default for Body {
    fn default() -> Self {
        Self::new(Vec2::new(4., 3.), Pose::default())
    }
}

impl Body {
    pub fn new(half: Vec2, pose: Pose) -> Self {
        Self {
            c: pose.p,
            v: pose.v,
            angle: pose.angle,
            spin: pose.spin,
            q: Vec2::default(),
            mass: 1.,
            inertia: BASE_INERTIA,
            gravity: -5.,
            broken: 0,
            half,
        }
    }

    pub fn pose(&self) -> Pose {
        let offset = self.q.rotate(self.angle);
        Pose {
            p: self.c - offset,
            v: self.v - offset.perp() * self.spin,
            angle: self.angle,
            spin: self.spin,
        }
    }

    pub fn set_pose(&mut self, pose: Pose) {
        let offset = self.q.rotate(pose.angle);
        self.c = pose.p + offset;
        self.v = pose.v + offset.perp() * pose.spin;
        self.angle = pose.angle;
        self.spin = pose.spin;
    }

    pub fn set_load(&mut self, load: Load) {
        self.set_loads(&[load]);
    }

    /// Point masses are exchanged at the velocity of their attachment points.
    pub fn set_loads(&mut self, loads: &[Load]) {
        let pose = self.pose();
        self.mass = 1.;
        self.q = Vec2::default();
        self.inertia = BASE_INERTIA;
        for load in loads {
            self.mass += load.mass;
            self.q += load.at * load.mass;
            self.inertia += load.mass * load.at.dot(load.at);
        }
        self.q = self.q * (1. / self.mass);
        self.inertia -= self.mass * self.q.dot(self.q);
        self.set_pose(pose);
    }

    pub fn wrench(&self, i: usize) -> [f32; 3] {
        let (at, force) = JETS[i];
        [force.x, force.y, (at - self.q).cross(force)]
    }

    pub fn impulse(&mut self, at: Vec2, impulse: Vec2) {
        self.v += impulse * (1. / self.mass);
        self.spin += (at - self.c).cross(impulse) / self.inertia;
    }

    pub(crate) fn velocity_at(&self, arm: Vec2) -> Vec2 {
        self.v + arm.perp() * self.spin
    }

    fn drag(&self, grab: Grab) -> (Vec2, f32) {
        const STIFFNESS: f32 = 400.;
        const DAMPING: f32 = 32.;
        const MAX_FORCE: f32 = 80.;
        let arm = (grab.at - self.q).rotate(self.angle);
        let displacement = grab.target - (self.c + arm);
        let force = displacement * STIFFNESS - self.velocity_at(arm) * DAMPING;
        let force = force * (MAX_FORCE / force.length().max(MAX_FORCE));
        (force, arm.cross(force))
    }

    /// Integrate force for one tick, then sweep the updated velocity against the walls.
    pub fn step(&mut self, commands: Command, grab: Option<Grab>) -> bool {
        let mut force = Vec2::default();
        let mut torque = 0.;
        for (i, command) in commands.into_iter().enumerate() {
            if self.broken & (1 << i) == 0 {
                let (at, direction) = JETS[i];
                let applied = direction * command.clamp(0., 1.);
                force += applied;
                torque += (at - self.q).cross(applied);
            }
        }
        force = force.rotate(self.angle);
        if let Some(grab) = grab {
            let (pull, twist) = self.drag(grab);
            force += pull;
            torque += twist;
        }
        self.v += (force * (1. / self.mass) + Vec2::new(0., self.gravity)) * DT;
        self.spin += torque / self.inertia * DT;
        self.sweep()
    }
}
