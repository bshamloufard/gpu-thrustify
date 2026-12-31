use super::VIEWPORTS_PX;
use crate::physics::{Pose, Vec2};
use std::f32::consts::{PI, TAU};

const WALL_MARGIN: f32 = 0.57;

/// SplitMix64. The order in which a case draws its values is part of the suite.
pub struct Random(pub u64);

impl Random {
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut x = self.0;
        x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
        x ^ (x >> 31)
    }

    pub fn below(&mut self, limit: usize) -> usize {
        (self.next() % limit as u64) as usize
    }

    pub fn one_in(&mut self, count: usize) -> bool {
        self.below(count) == 0
    }

    pub fn between_0_and_1(&mut self) -> f32 {
        (self.next() >> 40) as f32 / 16777216.
    }

    pub fn between_minus_1_and_1(&mut self) -> f32 {
        2. * self.between_0_and_1() - 1.
    }

    pub fn other_viewport_px(&mut self, viewport: usize) -> [f32; 2] {
        let offset = 1 + self.below(VIEWPORTS_PX.len() - 1);
        VIEWPORTS_PX[(viewport + offset) % VIEWPORTS_PX.len()]
    }

    pub fn hand_position(&mut self, half_viewport: Vec2) -> Vec2 {
        Vec2::new(
            self.between_minus_1_and_1() * half_viewport.x,
            self.between_minus_1_and_1() * half_viewport.y,
        )
    }

    pub fn button_position(&mut self, half_viewport: Vec2) -> Vec2 {
        Vec2::new(
            (half_viewport.x - WALL_MARGIN) * self.between_minus_1_and_1(),
            (half_viewport.y - WALL_MARGIN) * self.between_minus_1_and_1(),
        )
    }

    pub fn throw(&mut self, half_viewport: Vec2, max_speed: f32, octant: Option<usize>) -> Pose {
        let position = self.button_position(half_viewport);
        let speed = max_speed * self.between_0_and_1();
        let mut direction = self.between_0_and_1();
        if let Some(octant) = octant {
            direction = (octant as f32 + direction) / 8.;
        }
        Pose {
            position,
            velocity: Vec2::new(speed, 0.).rotate(TAU * direction),
            angle: PI * self.between_minus_1_and_1(),
            spin: 2. * TAU * self.between_minus_1_and_1(),
        }
    }
}
