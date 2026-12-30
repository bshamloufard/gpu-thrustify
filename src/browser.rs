//! Single-threaded Wasm bridge. The host writes only a model and bounded inputs.
use crate::{
    ball::Ball,
    live::{challenge, event as input, Live, State},
    physics::{Command, Grab, Load, Vec2, JETS},
    pilot::{Pilot, FLOATS, HIDDEN, INPUTS},
    suite::half,
};
use std::cell::RefCell;

// Packet ranges mirror the browser's Field enum.
const REQUESTS: usize = 16;
const MEMORY: usize = REQUESTS + JETS.len();
const END: usize = MEMORY + HIDDEN;
const MAX_COPIES: usize = if cfg!(feature = "bench") { 4096 } else { 511 };
const POSE_PAIR: usize = 6;

struct App {
    #[cfg(feature = "bench")]
    benchmark: crate::benchmark::Batch,
    model: Pilot,
    live: Live,
    copies: Vec<State>,
    poses: Vec<f32>,
    prediction: Vec<f32>,
    replay: Vec<f32>,
    packet: [f32; END],
}

const MODEL_BYTES: usize = FLOATS * size_of::<f32>();

thread_local! {
    static APP: RefCell<Option<App>> = const { RefCell::new(None) };
    static WEIGHTS: RefCell<[u8; MODEL_BYTES]> = const { RefCell::new([0; MODEL_BYTES]) };
}

fn with<R>(f: impl FnOnce(&mut App) -> R) -> R {
    APP.with_borrow_mut(|app| f(app.as_mut().unwrap()))
}

#[no_mangle]
pub fn weights() -> *mut u8 {
    WEIGHTS.with_borrow_mut(|b| b.as_mut_ptr())
}

#[no_mangle]
pub fn init(w: f32, h: f32) {
    let model = WEIGHTS.with_borrow(|b| Pilot::parse(b).unwrap());
    let live = Live::new(State::new(&model, half([w, h])));
    APP.set(Some(App {
        #[cfg(feature = "bench")]
        benchmark: Default::default(),
        model,
        live,
        copies: vec![],
        poses: vec![],
        prediction: vec![],
        replay: vec![],
        packet: [0.; END],
    }));
}

#[no_mangle]
pub fn event(kind: u32, x: f32, y: f32, z: f32, w: f32) {
    with(|app| {
        let live = &mut app.live;
        let body = &mut live.state.body;
        let point = Vec2::new(x, y);
        match kind {
            input::POWER => {
                live.powered = !live.powered;
                if !live.powered {
                    live.state.requested = Command::default();
                }
            }
            input::GRAVITY => body.gravity = -body.gravity,
            input::MASK => body.broken = x as u8,
            input::LOAD => body.set_load(Load { mass: z, at: point }),
            input::GRAB => {
                live.grab = Some(Grab {
                    at: Vec2::new(z, w),
                    target: point,
                })
            }
            input::RELEASE => live.grab = None,
            input::RESIZE => {
                body.resize(half([x, y]));
                live.ball = None;
            }
            input::LEGACY_SHOT | input::SHOT => {
                let velocity = Vec2::new(z, w);
                let ball = if kind == input::LEGACY_SHOT {
                    Ball::launch(point, velocity)
                } else {
                    Ball::sling(point, velocity)
                };
                if live.ball.is_none() && ball.active && !ball.overlaps(body.pose()) {
                    live.ball = Some(ball);
                }
                return;
            }
            input::THROW => body.impulse(body.c, point * body.mass),
            input::FLING => live.fling(point),
            _ => return,
        }
        live.disturb();
    })
}

/// [point count, hit, launch x, launch y, ...one position per tick].
#[no_mangle]
pub fn aim(x: f32, y: f32, vx: f32, vy: f32) -> *const f32 {
    with(|app| {
        let Some(p) = Ball::placement(Vec2::new(x, y), &app.live.state.body) else {
            return std::ptr::null();
        };
        let ball = Ball::sling(p, Vec2::new(vx, vy));
        let path = &mut app.prediction;
        path.clear();
        path.extend([0., 0.]);
        let hit = app
            .live
            .predict_shot(&app.model, ball, |p| path.extend([p.x, p.y]));
        path[0] = (path.len() / 2 - 1) as f32;
        path[1] = hit as u8 as f32;
        path.as_ptr()
    })
}

#[no_mangle]
pub fn step(n: u32) {
    with(|app| {
        for _ in 0..n {
            app.live.advance(&app.model)
        }
    })
}

#[no_mangle]
pub fn packet() -> *mut f32 {
    with(|app| app.packet.as_mut_ptr())
}

#[no_mangle]
pub fn read() -> *mut f32 {
    with(|app| {
        let live = &app.live;
        let state = &live.state;
        let pose = state.body.pose();
        let packet = &mut app.packet;
        packet[..REQUESTS].copy_from_slice(&[
            pose.p.x,
            pose.p.y,
            pose.angle,
            pose.v.x,
            pose.v.y,
            pose.spin,
            live.powered as u8 as f32,
            live.held as u8 as f32,
            live.contact as u8 as f32,
            state.body.gravity,
            state.body.broken as f32,
            state.tick as f32,
            live.ball.is_some() as u8 as f32,
            live.ball.map_or(0., |ball| ball.p.x),
            live.ball.map_or(0., |ball| ball.p.y),
            live.release.tick as f32,
        ]);
        packet[REQUESTS..MEMORY].copy_from_slice(&state.requested);
        packet[MEMORY..END].copy_from_slice(&state.hidden);
        packet.as_mut_ptr()
    })
}

#[no_mangle]
pub fn parity() {
    with(|app| {
        let mut h = app.packet[INPUTS..INPUTS + HIDDEN].try_into().unwrap();
        let cmd = app
            .model
            .request(app.packet[..INPUTS].try_into().unwrap(), &mut h);
        app.packet[..cmd.len()].copy_from_slice(&cmd);
        app.packet[cmd.len()..cmd.len() + HIDDEN].copy_from_slice(&h);
    })
}

#[no_mangle]
pub fn crowd(count: usize) {
    with(|app| {
        app.copies.clear();
        app.copies.resize(count.min(MAX_COPIES), app.live.state);
        app.poses.resize(app.copies.len() * POSE_PAIR, 0.);
    })
}

#[no_mangle]
pub fn scatter(i: usize) {
    with(|app| {
        let s = &mut app.copies[i];
        let p = &app.packet;
        let mut pose = s.body.pose();
        pose.p = Vec2::new(p[0], p[1]);
        pose.v = Vec2::new(p[2], p[3]);
        pose.angle = p[4];
        pose.spin = p[5];
        s.body.set_pose(pose);
    })
}

#[no_mangle]
pub fn crowd_step(n: u32) -> *const f32 {
    with(|app| {
        for (copy, out) in app
            .copies
            .iter_mut()
            .zip(app.poses.chunks_exact_mut(POSE_PAIR))
        {
            for t in 0..n {
                if t + 1 == n {
                    let prev = copy.body.pose();
                    out[..3].copy_from_slice(&[prev.p.x, prev.p.y, prev.angle]);
                }
                copy.step(&app.model, true, None);
            }
            let p = copy.body.pose();
            out[3..].copy_from_slice(&[p.p.x, p.p.y, p.angle]);
        }
        app.poses.as_ptr()
    })
}

#[no_mangle]
pub fn trial(mask: u8) -> u32 {
    with(|app| {
        let result = challenge(app.live.release, &app.model, mask);
        app.replay.clear();
        for path in [result.pilot_path, result.rescue_path] {
            for p in path {
                app.replay.extend([p.p.x, p.p.y, p.angle]);
            }
        }
        if result.recovered {
            1
        } else if result.rescue {
            2
        } else if result.impossible {
            3
        } else {
            0
        }
    })
}

#[no_mangle]
pub fn replay() -> *const f32 {
    with(|app| app.replay.as_ptr())
}

/// Both pilots start at the same release with one off-center launch impulse.
#[no_mangle]
pub fn race_start(x: f32, y: f32, vx: f32, vy: f32) {
    with(|app| {
        let mut state = State::new(&app.model, app.live.state.body.half);
        let start = Vec2::new(x, y);
        let grip = Vec2::new(0.1, 0.14);
        state.body.c = start;
        state.body.impulse(start + grip, Vec2::new(vx, vy));
        app.live = Live::new(state);
    })
}

/// Compare an external pilot with identical physics and scoring in a fresh instance.
#[no_mangle]
pub fn compare_step() {
    with(|app| {
        let requested: Command = app.packet[..JETS.len()].try_into().unwrap();
        app.live.external_step(requested)
    })
}

#[no_mangle]
pub fn fork() {
    with(|app| {
        app.live = Live::new(app.live.release);
        app.live.disturb();
    })
}

#[cfg(feature = "bench")]
mod measurements {
    use super::with;

    #[no_mangle]
    pub fn bench_reset(count: usize, masks: bool) {
        with(|app| app.benchmark.reset(&app.model, count, masks));
    }

    #[no_mangle]
    pub fn bench_run(kind: u32, iterations: u32) {
        with(|app| app.benchmark.run(&app.model, kind, iterations));
    }

    #[no_mangle]
    pub fn bench_packets() -> *const f32 {
        with(|app| app.benchmark.packets().as_ptr())
    }

    #[no_mangle]
    pub fn bench_read() -> *const f32 {
        with(|app| app.benchmark.snapshot().as_ptr())
    }

    #[no_mangle]
    pub fn bench_poses() -> *const f32 {
        with(|app| app.benchmark.poses().as_ptr())
    }
}
