//! The button as a rigid body. Lengths in button widths, y up, the target at the origin.
mod contacts;
mod vector;

pub use vector::Vec2;

use serde::{Deserialize, Serialize};

pub const TICKS_PER_SECOND: u32 = 240;
pub const DT: f32 = 1. / TICKS_PER_SECOND as f32;
pub const BUTTON_WIDTH_PX: f32 = 144.;
pub const HALF_WIDTH: f32 = 0.5;
pub const HALF_HEIGHT: f32 = 1. / 6.;
pub const FOOT_HEIGHT: f32 = 5. / BUTTON_WIDTH_PX;
pub const GRAVITY: f32 = 5.;

const BUTTON_INERTIA: f32 = 5. / 54.;
const GRAB_STIFFNESS: f32 = 400.;
const GRAB_DAMPING: f32 = 32.;
const MAX_GRAB_FORCE: f32 = 80.;

const BOTTOM_LEFT: Vec2 = Vec2::new(-HALF_WIDTH, -HALF_HEIGHT);
const BOTTOM_RIGHT: Vec2 = Vec2::new(HALF_WIDTH, -HALF_HEIGHT);
const TOP_LEFT: Vec2 = Vec2::new(-HALF_WIDTH, HALF_HEIGHT);
const TOP_RIGHT: Vec2 = Vec2::new(HALF_WIDTH, HALF_HEIGHT);

#[derive(Clone, Copy)]
pub struct Jet {
    pub position: Vec2,
    pub full_force: Vec2,
}

impl Jet {
    const fn new(position: Vec2, force_x: f32, force_y: f32) -> Self {
        Self {
            position,
            full_force: Vec2::new(force_x, force_y),
        }
    }
}

const SIDE_FORCE: f32 = 6.928_203; // 8 cos(30°)
pub const JET_COUNT: usize = 8;
pub const JETS: [Jet; JET_COUNT] = [
    Jet::new(BOTTOM_LEFT, 0., 8.),
    Jet::new(BOTTOM_RIGHT, 0., 8.),
    Jet::new(TOP_LEFT, 0., -8.),
    Jet::new(TOP_RIGHT, 0., -8.),
    Jet::new(BOTTOM_LEFT, SIDE_FORCE, -4.),
    Jet::new(BOTTOM_RIGHT, -SIDE_FORCE, -4.),
    Jet::new(TOP_LEFT, SIDE_FORCE, 4.),
    Jet::new(TOP_RIGHT, -SIDE_FORCE, 4.),
];

pub type Command = [f32; JET_COUNT];

pub(crate) fn is_valid_command(command: &Command) -> bool {
    command
        .iter()
        .all(|throttle| (0.0..=1.0).contains(throttle))
}

pub fn half_viewport([width_px, height_px]: [f32; 2]) -> Vec2 {
    Vec2::new(
        width_px / (2. * BUTTON_WIDTH_PX),
        height_px / (2. * BUTTON_WIDTH_PX),
    )
}

/// Motion of the visible center, which a load separates from the center of mass.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[repr(C)]
pub struct Pose {
    #[serde(rename = "p")]
    pub position: Vec2,
    #[serde(rename = "v")]
    pub velocity: Vec2,
    pub angle: f32,
    pub spin: f32,
}

/// x, y and angle.
pub type Placement = [f32; 3];

impl Pose {
    pub fn placement(&self) -> Placement {
        [self.position.x, self.position.y, self.angle]
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[repr(C)]
pub struct Load {
    pub mass: f32,
    #[serde(rename = "at")]
    pub position: Vec2,
}

#[derive(Clone, Copy)]
pub struct Grab {
    pub grip: Vec2,
    pub hand: Vec2,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Body {
    #[serde(rename = "c")]
    pub center_of_mass: Vec2,
    #[serde(rename = "v")]
    pub velocity: Vec2,
    pub angle: f32,
    pub spin: f32,
    #[serde(rename = "q")]
    pub mass_offset: Vec2,
    pub mass: f32,
    pub inertia: f32,
    pub gravity: f32,
    #[serde(rename = "broken")]
    pub broken_jets: u8,
    #[serde(rename = "half")]
    pub half_viewport: Vec2,
}

impl Default for Body {
    fn default() -> Self {
        Self::new(Vec2::new(4., 3.), Pose::default())
    }
}

impl Body {
    pub fn new(half_viewport: Vec2, pose: Pose) -> Self {
        Self {
            center_of_mass: pose.position,
            velocity: pose.velocity,
            angle: pose.angle,
            spin: pose.spin,
            mass_offset: Vec2::default(),
            mass: 1.,
            inertia: BUTTON_INERTIA,
            gravity: -GRAVITY,
            broken_jets: 0,
            half_viewport,
        }
    }

    pub fn pose(&self) -> Pose {
        let offset = self.mass_offset.rotate(self.angle);
        Pose {
            position: self.center_of_mass - offset,
            velocity: self.velocity - offset.perpendicular() * self.spin,
            angle: self.angle,
            spin: self.spin,
        }
    }

    pub fn set_pose(&mut self, pose: Pose) {
        let offset = self.mass_offset.rotate(pose.angle);
        self.center_of_mass = pose.position + offset;
        self.velocity = pose.velocity + offset.perpendicular() * pose.spin;
        self.angle = pose.angle;
        self.spin = pose.spin;
    }

    pub fn set_load(&mut self, load: Load) {
        let pose = self.pose();
        self.mass = 1. + load.mass;
        // Without the addition, a weightless load on the left would leave a negative zero.
        let moment = Vec2::default() + load.position * load.mass;
        self.mass_offset = moment * (1. / self.mass);
        self.inertia = BUTTON_INERTIA + load.mass * load.position.dot(load.position)
            - self.mass * self.mass_offset.dot(self.mass_offset);
        self.set_pose(pose);
    }

    pub fn is_broken(&self, jet: usize) -> bool {
        self.broken_jets & (1 << jet) != 0
    }

    pub fn apply_impulse(&mut self, point: Vec2, impulse: Vec2) {
        self.velocity += impulse * (1. / self.mass);
        self.spin += (point - self.center_of_mass).cross(impulse) / self.inertia;
    }

    pub(crate) fn velocity_at(&self, arm: Vec2) -> Vec2 {
        self.velocity + arm.perpendicular() * self.spin
    }

    /// Returns whether the button touched a wall.
    pub fn step(&mut self, command: Command, grab: Option<Grab>) -> bool {
        let (thrust, mut torque) = self.thrust(command);
        let mut force = thrust.rotate(self.angle);
        if let Some(grab) = grab {
            let (pull, pull_torque) = self.pull(grab);
            force += pull;
            torque += pull_torque;
        }
        self.velocity += (force * (1. / self.mass) + Vec2::new(0., self.gravity)) * DT;
        self.spin += torque / self.inertia * DT;
        self.move_between_walls()
    }

    fn thrust(&self, command: Command) -> (Vec2, f32) {
        let mut force = Vec2::default();
        let mut torque = 0.;
        for (i, jet) in JETS.into_iter().enumerate() {
            if !self.is_broken(i) {
                let jet_force = jet.full_force * command[i].clamp(0., 1.);
                force += jet_force;
                torque += (jet.position - self.mass_offset).cross(jet_force);
            }
        }
        (force, torque)
    }

    fn pull(&self, grab: Grab) -> (Vec2, f32) {
        let arm = (grab.grip - self.mass_offset).rotate(self.angle);
        let stretch = grab.hand - (self.center_of_mass + arm);
        let force = stretch * GRAB_STIFFNESS - self.velocity_at(arm) * GRAB_DAMPING;
        let force = force * (MAX_GRAB_FORCE / force.length().max(MAX_GRAB_FORCE));
        (force, arm.cross(force))
    }
}
