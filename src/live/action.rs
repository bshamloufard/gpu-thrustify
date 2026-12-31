//! What people can do to the button.
use crate::{
    ball::Ball,
    physics::{half_viewport, Grab, Load, Vec2},
};

/// Codes shared with the page and with all recordings.
pub mod kind {
    pub const POWER: u32 = 0;
    pub const GRAVITY: u32 = 1;
    pub const BREAK_JETS: u32 = 2;
    pub const LOAD: u32 = 3;
    pub const GRAB: u32 = 4;
    pub const RELEASE: u32 = 5;
    pub const RESIZE: u32 = 6;
    pub const LEGACY_SHOT: u32 = 7;
    pub const THROW: u32 = 8;
    pub const SHOT: u32 = 9;
    pub const FLING: u32 = 10;
}

pub enum Action {
    TogglePower,
    ReverseGravity,
    BreakJets(u8),
    Load(Load),
    Grab(Grab),
    Release,
    Resize { half_viewport: Vec2 },
    Shoot(Ball),
    Throw { velocity: Vec2 },
    Fling { hand_velocity: Vec2 },
}

impl Action {
    pub fn decode(kind: u32, x: f32, y: f32, z: f32, w: f32) -> Option<Self> {
        let xy = Vec2::new(x, y);
        let zw = Vec2::new(z, w);
        let action = match kind {
            kind::POWER => Self::TogglePower,
            kind::GRAVITY => Self::ReverseGravity,
            kind::BREAK_JETS => Self::BreakJets(x as u8),
            kind::LOAD => Self::Load(Load {
                mass: z,
                position: xy,
            }),
            kind::GRAB => Self::Grab(Grab { hand: xy, grip: zw }),
            kind::RELEASE => Self::Release,
            kind::RESIZE => Self::Resize {
                half_viewport: half_viewport([x, y]),
            },
            kind::LEGACY_SHOT => Self::Shoot(Ball::light(xy, zw)),
            kind::THROW => Self::Throw { velocity: xy },
            kind::SHOT => Self::Shoot(Ball::heavy(xy, zw)),
            kind::FLING => Self::Fling { hand_velocity: xy },
            _ => return None,
        };
        Some(action)
    }
}
