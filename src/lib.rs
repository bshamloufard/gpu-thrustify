//! A neural pilot for a button with eight jets, with its physics, its judge and its test cases.
pub mod balance;
pub mod ball;
#[cfg(not(target_arch = "wasm32"))]
pub mod batch;
#[cfg(feature = "bench")]
pub mod benchmark;
#[cfg(target_arch = "wasm32")]
mod browser;
pub mod controller;
pub mod flight;
pub mod live;
pub mod physics;
pub mod pilot;
pub mod recovery;
pub mod reference;
pub mod score;
pub mod state;
pub mod suite;
