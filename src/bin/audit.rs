//! Post-selection audits. Run on a frozen export only. Every fork starts from
//! a copied physical state, including the command still held between decisions.
use serde::Serialize;
use std::{
    env,
    io::{self, Write},
};
use thrustify::{
    balance::{equilibrium, no_lift, Margins},
    ball::{Ball, Hit},
    live::{Recovery, State},
    physics::{Body, Command, Load, Pose, Vec2},
    pilot::{observe, Memory, Observation, Pilot},
    suite::{self, Case, Change, Split},
};

const SCENARIOS: usize = 32;

#[derive(Serialize)]
struct Comparison {
    release: State,
    pilot: Recovery,
    reference: Recovery,
}

fn compare(release: State, pilot: &Pilot) -> Comparison {
    let learned = release.fly(pilot, |_| {});
    let (reference, _) = release.rescue(pilot, |_| {});
    Comparison {
        release,
        pilot: learned,
        reference,
    }
}

#[derive(Serialize)]
struct Destruction {
    case: Case,
    no_lift: bool,
    margins: Option<Margins>,
    #[serde(flatten)]
    runs: Comparison,
}

fn destruction(case: Case, pilot: &Pilot) -> Destruction {
    let [attach, damage] = case.events.as_slice() else {
        unreachable!()
    };
    let (Change::Attach(load), Change::Break(mask)) = (&attach.change, &damage.change) else {
        unreachable!()
    };
    assert_eq!(attach.tick, 0);
    let mut body = Body::new(suite::half(case.size), case.start);
    body.gravity = case.gravity;
    body.set_load(*load);
    let mut state = State::from_body(body, pilot);
    while state.tick < damage.tick {
        state.step(pilot, true, None);
    }
    state.body.broken = *mask;
    let runs = compare(state, pilot);
    let no_lift = no_lift(&state.body);
    assert!(!no_lift || !(runs.pilot.outcome.success || runs.reference.outcome.success));
    Destruction {
        case,
        no_lift,
        margins: equilibrium(&state.body),
        runs,
    }
}

fn initial_body(index: usize) -> Body {
    let side = if index.is_multiple_of(2) { -1. } else { 1. };
    let mut body = Body {
        gravity: if index % 4 < 2 { -5. } else { 5. },
        v: Vec2::new(0.4 * side, (index / 16) as f32 * 0.45 - 0.2),
        ..Body::default()
    };
    body.set_load(Load {
        mass: [0., 0.05, 0.1, 0.25][index / 4 % 4],
        at: Vec2::new(0.5 * side, 0.),
    });
    body
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Shot {
    Direct,
    Glancing,
    Bank,
    Miss,
}

impl Shot {
    fn launch(self, body: &Body) -> Ball {
        let side = body.v.x.signum();
        let x = body.c.x + body.v.x * 0.05;
        match self {
            Self::Direct => Ball::launch(Vec2::new(x, -0.8), Vec2::new(0., 12.)),
            Self::Glancing => Ball::launch(Vec2::new(side * 0.53, -0.8), Vec2::new(0., 12.)),
            Self::Bank => Ball::launch(Vec2::new(x, -2.75), Vec2::new(0., -12.)),
            Self::Miss => Ball::launch(Vec2::new(side * 3.8, 2.86), Vec2::new(8. * side, 8.)),
        }
    }
}

#[derive(Serialize)]
struct BallTrial {
    shot: Shot,
    initial: Body,
    launch: Ball,
    banked: bool,
    end_tick: u32,
    impact: Option<Hit>,
    post_hit: Option<Pose>,
    #[serde(flatten)]
    runs: Option<Comparison>,
}

fn ball(index: usize, shot: Shot, pilot: &Pilot) -> BallTrial {
    let initial = initial_body(index);
    let launch = shot.launch(&initial);
    let mut ball = launch;
    let mut state = State::from_body(initial, pilot);
    let mut impact = None;
    while ball.active {
        let before = state.body.pose();
        state.step(pilot, true, None);
        let undisturbed = state;
        impact = ball.step(before, &mut state.body);
        if impact.is_none() {
            assert_eq!(state, undisturbed);
        }
    }
    let end_tick = state.tick;
    let post_hit = impact.map(|_| state.body.pose());
    let runs = impact.map(|_| {
        // Finish the held command, then fork before either next observation.
        while !state.decision_due(pilot) {
            state.step(pilot, true, None);
        }
        compare(state, pilot)
    });
    BallTrial {
        shot,
        initial,
        launch,
        banked: ball.banked,
        end_tick,
        impact,
        post_hit,
        runs,
    }
}

#[derive(Serialize)]
struct Swap {
    initial: Body,
    history: State,
    release: State,
    input: Observation,
    swapped_memory: Memory,
    own: Recovery,
    sham: Recovery,
    swap: Recovery,
}

fn memory(index: usize, pilot: &Pilot) -> [Swap; 2] {
    let mut initial = initial_body(index);
    initial.c += Vec2::new((index as f32 * 1.7).sin(), 0.3);
    let bodies = [-5., 5.].map(|gravity| Body { gravity, ..initial });
    let histories = bodies.map(|body| {
        let mut state = State::from_body(body, pilot);
        while state.tick < 600 + index as u32 * 12 {
            state.step(pilot, true, None);
        }
        state
    });
    let results = [0, 1].map(|i| {
        let history = histories[i];
        // Controlled intervention: support both upright for 60 ticks with
        // power off and memory frozen. Only the unsupported release is scored.
        let mut release = history;
        release.body.set_pose(Pose::default());
        release.tick += 60;
        release.requested = Command::default();
        assert!(release.decision_due(pilot));
        let input = observe(release.body.pose(), release.requested);
        let fork = |hidden| State { hidden, ..release }.fly(pilot, |_| {});
        let own = release.fly(pilot, |_| {});
        let sham = fork(histories[i].hidden);
        assert_eq!(own, sham);
        let swapped_memory = histories[1 - i].hidden;
        Swap {
            initial: bodies[i],
            history,
            release,
            input,
            swapped_memory,
            own,
            sham,
            swap: fork(swapped_memory),
        }
    });
    assert_eq!(results[0].input, results[1].input);
    results
}

#[derive(Serialize)]
struct Record<T> {
    version: u32,
    kind: &'static str,
    hz: u32,
    index: usize,
    #[serde(flatten)]
    trial: T,
}

fn write_row(
    out: &mut impl Write,
    hz: u32,
    kind: &'static str,
    index: usize,
    trial: impl Serialize,
) -> io::Result<()> {
    let row = Record {
        version: suite::VERSION,
        kind,
        hz,
        index,
        trial,
    };
    serde_json::to_writer(&mut *out, &row)?;
    writeln!(out)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let path = args.next().ok_or("expected frozen pilot path")?;
    let pilot = Pilot::parse(&std::fs::read(path)?)?;
    let group = args.next().unwrap_or_else(|| "all".into());
    if !matches!(group.as_str(), "ball" | "memory" | "destruction" | "all") || args.next().is_some()
    {
        return Err("expected ball, memory, destruction or all".into());
    }
    let mut out = io::BufWriter::new(io::stdout().lock());
    let hz = pilot.hz;
    let selected = |kind: &str| group == "all" || group == kind;
    if selected("memory") {
        for index in 0..SCENARIOS {
            for trial in memory(index, &pilot) {
                write_row(&mut out, hz, "memory", index, trial)?;
            }
        }
    }
    if selected("ball") {
        for shot in [Shot::Direct, Shot::Glancing, Shot::Bank, Shot::Miss] {
            for index in 0..SCENARIOS {
                write_row(&mut out, hz, "ball", index, ball(index, shot, &pilot))?;
            }
        }
    }
    if selected("destruction") {
        for case in suite::cases(Split::Stress) {
            write_row(
                &mut out,
                hz,
                "destruction",
                case.index,
                destruction(case, &pilot),
            )?;
        }
    }
    Ok(out.flush()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use thrustify::reference;

    fn constant_pilot(hz: f32) -> Pilot {
        let mut bytes = vec![0; 4 * thrustify::pilot::FLOATS];
        bytes[..4].copy_from_slice(&hz.to_le_bytes());
        Pilot::parse(&bytes).unwrap()
    }

    #[test]
    fn shots_only_score_after_contact_on_policy_boundaries() {
        for hz in [60., 120.] {
            let pilot = constant_pilot(hz);
            for shot in [Shot::Direct, Shot::Glancing, Shot::Bank] {
                let trial = ball(0, shot, &pilot);
                let hit = trial.impact.unwrap();
                let runs = trial.runs.unwrap();
                assert!(hit.impulse.length() > 0.);
                assert_eq!(trial.banked, matches!(shot, Shot::Bank));
                assert!(runs.release.decision_due(&pilot));
                assert!(
                    (trial.end_tick..trial.end_tick + pilot.period()).contains(&runs.release.tick)
                );
                assert_eq!(runs.reference.first, reference::request(&runs.release.body));
                assert_eq!(runs.pilot.first, [0.5; 8]);
                if matches!(shot, Shot::Glancing) {
                    assert!(runs.release.body.spin.abs() > 1.);
                }
            }
            let trial = ball(0, Shot::Miss, &pilot);
            assert!(trial.impact.is_none() && trial.runs.is_none());
        }
    }

    #[test]
    fn memory_insensitive_controller_has_a_null_swap() {
        let pilot = constant_pilot(120.);
        let pair = memory(13, &pilot);
        assert_eq!(pair[0].input, pair[1].input);
        for trial in pair {
            assert_eq!(trial.release.body.pose(), Pose::default());
            assert_eq!(trial.release.requested, [0.; 8]);
            assert_eq!(trial.swap, trial.own);
        }
    }

    #[test]
    fn memory_swap_exchanges_first_requests_while_sham_does_nothing() {
        // Small synthetic signal path from vertical error to memory to one jet.
        let mut values = [0f32; thrustify::pilot::FLOATS];
        values[0] = 120.;
        values[1 + 64 * 15 + 1] = 1.;
        values[1 + 96 * (15 + 32 + 2)] = 0.01;
        let bytes: Vec<_> = values.into_iter().flat_map(f32::to_le_bytes).collect();
        let pilot = Pilot::parse(&bytes).unwrap();
        let [down, up] = memory(4, &pilot);
        assert_ne!(down.own.first, up.own.first);
        assert_eq!(down.swap.first, up.own.first);
        assert_eq!(up.swap.first, down.own.first);
        assert_eq!(down.sham, down.own);
    }

    #[test]
    fn stress_reproduces_benchmark_even_for_mid_command_damage() {
        let model = constant_pilot(60.);
        let case = suite::cases(Split::Stress)
            .into_iter()
            .find(|c| c.events[1].tick % 4 != 0)
            .unwrap();
        let baseline = thrustify::flight::run(case.clone(), model.hz, |_, _| [0.5; 8], model.prior);
        let audit = destruction(case, &model);
        assert_eq!(baseline.release, audit.runs.release.body.pose());
        assert_eq!(baseline.outcome, audit.runs.pilot.outcome);
    }
}
