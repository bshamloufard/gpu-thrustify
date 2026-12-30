//! Emit native free-release trajectories for the browser parity check.
use std::{
    env, fs,
    io::{self, Write},
};
use thrustify::{
    live::State,
    pilot::Pilot,
    score::{Score, DEADLINE},
    suite::{cases, half, Family, Split},
};

fn main() -> io::Result<()> {
    let pilot = Pilot::parse(&fs::read(env::args().nth(1).unwrap())?).unwrap();
    let mut output = io::BufWriter::new(io::stdout().lock());
    for case in cases(Split::Dev) {
        if case.family != Family::Throw || !case.events.is_empty() {
            continue;
        }
        let mut state = State::new(&pilot, half(case.size));
        state.body.set_pose(case.start);
        state.body.gravity = case.gravity;
        let mut score = Score::new(state.body.pose(), state.body.touching());
        for _ in 0..DEADLINE {
            let hit = state.step(&pilot, true, None);
            score.step(state.body.pose(), hit, state.requested);
        }
        let outcome = score.finish();
        let p = case.start;
        let row = [
            p.p.x,
            p.p.y,
            p.v.x,
            p.v.y,
            p.angle,
            p.spin,
            case.size[0],
            case.size[1],
            case.gravity,
            outcome.settled.unwrap_or(0) as f32,
            case.index as f32,
            outcome.blocked_steps as f32,
        ];
        for value in row.into_iter().chain(state.hidden) {
            output.write_all(&value.to_le_bytes())?;
        }
    }
    output.flush()
}
