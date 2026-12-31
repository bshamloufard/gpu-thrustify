//! Prints undisturbed throws, which tests/gpu.py compares with the same throws on the GPU.
use std::{
    env,
    error::Error,
    fs,
    io::{self, BufWriter, Write},
};
use thrustify::{
    physics::{half_viewport, Body},
    pilot::Pilot,
    score::{Score, DEADLINE_TICKS},
    state::FlightState,
    suite::{cases, Family, Split},
};

fn main() -> Result<(), Box<dyn Error>> {
    let path = env::args().nth(1).ok_or("expected a pilot path")?;
    let pilot = Pilot::parse(&fs::read(path)?)?;
    let mut output = BufWriter::new(io::stdout().lock());
    for case in cases(Split::Dev) {
        if case.family != Family::Throw || !case.events.is_empty() {
            continue;
        }
        let mut body = Body::new(half_viewport(case.viewport_px), case.start);
        body.gravity = case.gravity;
        let mut state = FlightState::new(body, &pilot);
        let mut score = Score::new(body.pose(), body.touching());
        for _ in 0..DEADLINE_TICKS {
            let contact = state.step(&pilot, true, None);
            score.step(state.body.pose(), contact, state.command);
        }
        let outcome = score.finish();
        let throw = [
            case.start.position.x,
            case.start.position.y,
            case.start.velocity.x,
            case.start.velocity.y,
            case.start.angle,
            case.start.spin,
            case.viewport_px[0],
            case.viewport_px[1],
            case.gravity,
            outcome.settled_tick.unwrap_or(0) as f32,
            case.index as f32,
            outcome.blocked_steps as f32,
        ];
        for float in throw.into_iter().chain(state.memory) {
            output.write_all(&float.to_le_bytes())?;
        }
    }
    Ok(output.flush()?)
}
