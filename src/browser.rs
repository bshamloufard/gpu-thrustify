//! What the page can call. Results are addresses in the memory of this module.
#[cfg(feature = "bench")]
mod benchmark;

use crate::{
    ball::Ball,
    live::{Action, LiveFlight},
    physics::{half_viewport, Body, Placement, Pose, Vec2, JET_COUNT},
    pilot::{Pilot, INPUTS, MEMORY_CELLS},
    recovery::Trial,
    state::FlightState,
};
use std::{cell::RefCell, iter, ptr};

const PILOT_SIZE: usize = Pilot::FLOAT_COUNT * size_of::<f32>();
const MAX_COPIES: usize = if cfg!(feature = "bench") { 4096 } else { 511 };
const RACE_PUSH_POINT: Vec2 = Vec2::new(0.1, 0.14);

const FIELDS: usize = 16;
/// The fields of `encode`, the command and the memory. The page knows this layout.
type Packet = [f32; FIELDS + JET_COUNT + MEMORY_CELLS];

struct Session {
    pilot: Pilot,
    live: LiveFlight,
    packet: Packet,
    prediction: Vec<f32>,
    replay: Vec<Placement>,
    copies: Vec<FlightState>,
    frames: Vec<[Placement; 2]>,
    #[cfg(feature = "bench")]
    benchmark: crate::benchmark::Benchmark,
}

thread_local! {
    static PILOT_BYTES: RefCell<[u8; PILOT_SIZE]> = const { RefCell::new([0; PILOT_SIZE]) };
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

fn with_session<Output>(run: impl FnOnce(&mut Session) -> Output) -> Output {
    SESSION.with_borrow_mut(|session| run(session.as_mut().unwrap()))
}

/// The page writes the pilot here before it calls `init`.
#[no_mangle]
pub fn weights() -> *mut u8 {
    PILOT_BYTES.with_borrow_mut(|bytes| bytes.as_mut_ptr())
}

#[no_mangle]
pub fn init(width_px: f32, height_px: f32) {
    let pilot = PILOT_BYTES.with_borrow(|bytes| Pilot::parse(bytes).unwrap());
    let body = Body::new(half_viewport([width_px, height_px]), Pose::default());
    let live = LiveFlight::new(FlightState::new(body, &pilot));
    SESSION.set(Some(Session {
        pilot,
        live,
        packet: [0.; _],
        prediction: vec![],
        replay: vec![],
        copies: vec![],
        frames: vec![],
        #[cfg(feature = "bench")]
        benchmark: Default::default(),
    }));
}

#[no_mangle]
pub fn event(kind: u32, x: f32, y: f32, z: f32, w: f32) {
    if let Some(action) = Action::decode(kind, x, y, z, w) {
        with_session(|session| session.live.apply(action));
    }
}

#[no_mangle]
pub fn step(ticks: u32) {
    with_session(|session| {
        for _ in 0..ticks {
            session.live.step(&session.pilot);
        }
    })
}

#[no_mangle]
pub fn packet() -> *mut f32 {
    with_session(|session| session.packet.as_mut_ptr())
}

#[no_mangle]
pub fn read() -> *mut f32 {
    with_session(|session| {
        session.packet = encode(&session.live);
        session.packet.as_mut_ptr()
    })
}

fn encode(live: &LiveFlight) -> Packet {
    let state = &live.state;
    let pose = state.body.pose();
    let ball = live.ball.map(|ball| ball.position);
    let fields: [f32; FIELDS] = [
        pose.position.x,
        pose.position.y,
        pose.angle,
        pose.velocity.x,
        pose.velocity.y,
        pose.spin,
        f32::from(live.powered),
        f32::from(live.settled),
        f32::from(live.contact),
        state.body.gravity,
        f32::from(state.body.broken_jets),
        state.tick as f32,
        f32::from(ball.is_some()),
        ball.unwrap_or_default().x,
        ball.unwrap_or_default().y,
        live.release.tick as f32,
    ];
    let mut packet = [0.; _];
    packet[..FIELDS].copy_from_slice(&fields);
    packet[FIELDS..FIELDS + JET_COUNT].copy_from_slice(&state.command);
    packet[FIELDS + JET_COUNT..].copy_from_slice(&state.memory);
    packet
}

/// Returns the number of points, whether the shot hits, and the points. Null if there is no room.
#[no_mangle]
pub fn aim(x: f32, y: f32, velocity_x: f32, velocity_y: f32) -> *const f32 {
    with_session(|session| {
        let live = &session.live;
        let Some(start) = Ball::nearest_free_position(Vec2::new(x, y), &live.state.body) else {
            return ptr::null();
        };
        let ball = Ball::heavy(start, Vec2::new(velocity_x, velocity_y));
        let shot = live.predict_shot(&session.pilot, ball);
        let prediction = &mut session.prediction;
        prediction.clear();
        prediction.extend([shot.path.len() as f32, f32::from(shot.hits)]);
        prediction.extend(shot.path.iter().flat_map(|point| [point.x, point.y]));
        prediction.as_ptr()
    })
}

#[no_mangle]
pub fn trial(broken_jets: u8) -> u32 {
    with_session(|session| {
        let mut release = session.live.release;
        release.body.broken_jets = broken_jets;
        let trial = Trial::run(release, &session.pilot);
        session.replay.clear();
        for recovery in iter::once(&trial.flight).chain(&trial.rescue) {
            let placements = recovery.path.iter().map(Pose::placement);
            session.replay.extend(placements);
        }
        trial.verdict as u32
    })
}

#[no_mangle]
pub fn replay() -> *const f32 {
    with_session(|session| session.replay.as_ptr().cast())
}

#[no_mangle]
pub fn crowd(count: usize) {
    with_session(|session| {
        let count = count.min(MAX_COPIES);
        session.copies.clear();
        session.copies.resize(count, session.live.state);
        session.frames.resize(count, Default::default());
    })
}

#[no_mangle]
pub fn scatter(copy: usize) {
    with_session(|session| {
        let [x, y, velocity_x, velocity_y, angle, spin, ..] = session.packet;
        session.copies[copy].body.set_pose(Pose {
            position: Vec2::new(x, y),
            velocity: Vec2::new(velocity_x, velocity_y),
            angle,
            spin,
        });
    })
}

#[no_mangle]
pub fn crowd_step(ticks: u32) -> *const f32 {
    with_session(|session| {
        for (copy, frame) in session.copies.iter_mut().zip(&mut session.frames) {
            copy.step_frame(&session.pilot, ticks, frame);
        }
        session.frames.as_ptr().cast()
    })
}

#[no_mangle]
pub fn race_start(x: f32, y: f32, velocity_x: f32, velocity_y: f32) {
    with_session(|session| {
        let position = Vec2::new(x, y);
        let pose = Pose {
            position,
            ..Pose::default()
        };
        let mut body = Body::new(session.live.state.body.half_viewport, pose);
        body.apply_impulse(
            position + RACE_PUSH_POINT,
            Vec2::new(velocity_x, velocity_y),
        );
        session.live = LiveFlight::new(FlightState::new(body, &session.pilot));
    })
}

#[no_mangle]
pub fn fork() {
    with_session(|session| {
        session.live = LiveFlight::new(session.live.release);
        session.live.begin_recovery();
    })
}

#[no_mangle]
pub fn compare_step() {
    with_session(|session| {
        let command = *session.packet.first_chunk().unwrap();
        session.live.step_with(command);
    })
}

#[no_mangle]
pub fn parity() {
    with_session(|session| {
        let (observation, rest) = session.packet.split_first_chunk::<INPUTS>().unwrap();
        let mut memory = *rest.first_chunk().unwrap();
        let command = session.pilot.decide(observation, &mut memory);
        let (head, rest) = session.packet.split_at_mut(JET_COUNT);
        head.copy_from_slice(&command);
        rest[..MEMORY_CELLS].copy_from_slice(&memory);
    })
}
