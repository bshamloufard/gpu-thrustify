//! Bounded, open-loop opponent. Train only a move distribution. Never update
//! the target or consult development, validation, or release cases.
use serde::Serialize;
use std::{env, process, time::Instant};
use thrustify::{
    live::{challenge, event, State},
    physics::{Command, Load, Vec2, HALF_HEIGHT},
    pilot::Pilot,
    score::{Outcome, DEADLINE},
    suite::half,
};

const VIEWPORT: [f32; 2] = [1152., 864.];
const SEED: u64 = 0x523b_498b_235d;
const GENERATIONS: usize = 6;
const POPULATION: usize = 128;
const ELITES: usize = 24;
const PAIRS: usize = 256;
const TRAIN_OFFSET: u32 = 0;
const TEST_OFFSET: u32 = 4;
const ATTACK_TICKS: u32 = 480;
const DECISION_LIMIT: u32 = 2_000_000;
// Permutation, one time per slot, nozzle, payload, impulse.
const BINS: [usize; 7] = [24, 20, 20, 20, 8, 12, 16];
type Choice = [usize; BINS.len()];
type Events = [[f32; 6]; 3];

#[derive(Clone, Copy)]
struct Random(u64);
impl Random {
    fn draw(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        let bits = self.0.wrapping_mul(0x2545_f491_4f6c_dd1d);
        (bits >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Serialize)]
struct Policy([Vec<f64>; BINS.len()]);

impl Policy {
    fn uniform() -> Self {
        Self(BINS.map(|n| vec![1. / n as f64; n]))
    }

    fn sample(&self, rng: &mut Random) -> Choice {
        self.0.each_ref().map(|probabilities| {
            let mut u = rng.draw();
            for (bin, p) in probabilities.iter().enumerate() {
                u -= p;
                if u < 0. {
                    return bin;
                }
            }
            probabilities.len() - 1
        })
    }

    fn fit(&mut self, elite: &[Choice]) {
        for (i, probs) in self.0.iter_mut().enumerate() {
            for (bin, p) in probs.iter_mut().enumerate() {
                let count = elite.iter().filter(|sample| sample[i] == bin).count();
                *p = 0.25 * *p + 0.15 / BINS[i] as f64 + 0.60 * count as f64 / elite.len() as f64;
            }
        }
    }
}

#[derive(Clone, Copy)]
enum Move {
    Reverse,
    Disable,
    Attach,
    Impulse,
}

/// The exported events have the browser's [tick, kind, x, y, z, w] layout.
fn attack(model: &Pilot, choice: Choice, offset: u32) -> (State, Events) {
    let mut state = State::new(model, half(VIEWPORT));
    let [mut order, first, second, third, nozzle, load, impulse] = choice;
    let slots = [first, second, third];
    let mut moves = vec![Move::Reverse, Move::Disable, Move::Attach, Move::Impulse];
    let events = std::array::from_fn(|i| {
        let tick = ATTACK_TICKS / 3 * i as u32 + 8 * slots[i] as u32 + offset;
        while state.tick < tick {
            state.step(model, true, None);
        }
        // Decode one of 4 × 3 × 2 orderings without repeating a move.
        let remaining = moves.len();
        let action = moves.remove(order % remaining);
        order /= remaining;
        let body = &mut state.body;
        let t = tick as f32;
        match action {
            Move::Reverse => {
                body.gravity = -body.gravity;
                [t, event::GRAVITY as f32, 0., 0., 0., 0.]
            }
            Move::Disable => {
                body.broken = 1 << nozzle;
                [t, event::MASK as f32, body.broken as f32, 0., 0., 0.]
            }
            Move::Attach => {
                let mass = [0.1, 0.25][load / 6];
                let at = Vec2::new(
                    [-0.5, 0.5][load % 2],
                    [-HALF_HEIGHT, 0., HALF_HEIGHT][load / 2 % 3],
                );
                body.set_load(Load { mass, at });
                [t, event::LOAD as f32, at.x, at.y, mass, 0.]
            }
            Move::Impulse => {
                let speed = [2_f32, 4.][impulse / 8].min((6. - body.pose().v.length()).max(0.));
                let dv =
                    Vec2::new(speed, 0.).rotate((impulse % 8) as f32 * std::f32::consts::FRAC_PI_4);
                body.impulse(body.c, dv * body.mass);
                [t, event::THROW as f32, dv.x, dv.y, 0., 0.]
            }
        }
    });
    (state, events)
}

#[derive(Serialize)]
struct Trial {
    #[serde(skip)]
    choice: Choice,
    delay_ticks: u32,
    pilot: Outcome,
    reference: Outcome,
    release: State,
    events: Events,
    commands: Vec<Command>,
}

impl Trial {
    fn verify(&self, model: &Pilot) -> u32 {
        let check = challenge(self.release, model, self.release.body.broken);
        assert_eq!(check.recovered, self.pilot.success);
        assert!(check.recovered || check.rescue);
        let flights = if check.recovered { 1 } else { 2 };
        flights * DEADLINE / model.period()
    }
}

fn evaluate(model: &Pilot, sample: Choice, offset: u32) -> Trial {
    let (release, events) = attack(model, sample, offset);
    assert!(release.decision_due(model));
    let pilot = release.fly(model, |_| {}).outcome;
    let (rescue, commands) = release.rescue(model, |_| {});
    let reference = rescue.outcome;
    assert!(!pilot.invalid && !reference.invalid);
    let delay_ticks = reference.settled.map_or(0, |held| {
        pilot.settled.unwrap_or(DEADLINE).saturating_sub(held)
    });
    Trial {
        choice: sample,
        delay_ticks,
        pilot,
        reference,
        release,
        events,
        commands,
    }
}

#[derive(Serialize)]
struct Episode {
    choice: Choice,
    pilot: Option<u32>,
    reference: Option<u32>,
}

#[derive(Default, Serialize)]
struct Summary {
    episodes: Vec<Episode>,
    assigned: u32,
    pilot_holds: u32,
    verified_reference_holds: u32,
    witnessed_misses: u32,
    unresolved: u32,
    total_delay_ticks: u32,
    pilot_decisions: u32,
    reference_decisions: u32,
}

impl Summary {
    fn record(&mut self, trial: &Trial, period: u32) {
        self.episodes.push(Episode {
            choice: trial.choice,
            pilot: trial.pilot.settled,
            reference: trial.reference.settled,
        });
        self.assigned += 1;
        self.pilot_holds += trial.pilot.success as u32;
        self.verified_reference_holds += trial.reference.success as u32;
        self.witnessed_misses += (!trial.pilot.success && trial.reference.success) as u32;
        self.unresolved += (!trial.pilot.success && !trial.reference.success) as u32;
        self.total_delay_ticks += trial.delay_ticks;
        self.pilot_decisions += (trial.release.tick + DEADLINE) / period;
        self.reference_decisions += DEADLINE / period;
    }
}

fn sha256(path: &str) -> Result<String, Box<dyn std::error::Error>> {
    let output = process::Command::new("sha256sum")
        .args(["--", path])
        .output()?;
    if !output.status.success() {
        return Err("failed to hash input".into());
    }
    Ok(String::from_utf8(output.stdout)?[..64].to_owned())
}

fn train(model: &Pilot, rng: &mut Random) -> (Policy, Vec<Summary>) {
    let mut policy = Policy::uniform();
    let period = model.period();
    let mut log = Vec::new();
    for _ in 0..GENERATIONS {
        let mut generation = Summary::default();
        let mut population = Vec::new();
        for _ in 0..POPULATION {
            let sample = policy.sample(rng);
            let trial = evaluate(model, sample, TRAIN_OFFSET);
            generation.record(&trial, period);
            population.push((trial.delay_ticks, sample));
        }
        population.sort_by_key(|(delay, _)| std::cmp::Reverse(*delay));
        let elite: Vec<_> = population
            .into_iter()
            .take(ELITES)
            .filter(|(d, _)| *d > 0)
            .map(|(_, s)| s)
            .collect();
        if !elite.is_empty() {
            policy.fit(&elite);
        }
        log.push(generation);
    }

    (policy, log)
}

#[derive(Default, Serialize)]
struct Comparison {
    timing_offset: u32,
    uniform: Summary,
    learned: Summary,
    paired_delays: Vec<[u32; 2]>,
}

fn compare(model: &Pilot, policy: &Policy, rng: &mut Random) -> (Comparison, Option<Trial>) {
    let uniform = Policy::uniform();
    let period = model.period();
    // Freeze before the second timing stratum. The random and learned policies
    // use identical random quantiles for all seven categorical choices.
    let mut comparison = Comparison {
        timing_offset: TEST_OFFSET,
        ..Comparison::default()
    };
    let mut best: Option<Trial> = None;
    let rank = |trial: &Trial| (!trial.pilot.success, trial.delay_ticks);
    for _ in 0..PAIRS {
        let mut paired = *rng;
        let baseline = evaluate(model, uniform.sample(&mut paired), TEST_OFFSET);
        let candidate = evaluate(model, policy.sample(rng), TEST_OFFSET);
        comparison.uniform.record(&baseline, period);
        comparison.learned.record(&candidate, period);
        comparison
            .paired_delays
            .push([baseline.delay_ticks, candidate.delay_ticks]);
        if candidate.reference.success && best.as_ref().is_none_or(|t| rank(t) < rank(&candidate)) {
            best = Some(candidate);
        }
    }

    (comparison, best)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let start = Instant::now();
    let path = env::args().nth(1).ok_or("expected frozen pilot path")?;
    let hash = sha256(&path)?;
    let model = Pilot::parse(&std::fs::read(&path)?)?;
    let period = model.period();
    let mut rng = Random(SEED);
    let max_calls = (GENERATIONS * POPULATION + 2 * PAIRS) as u32 * (2 * DEADLINE + ATTACK_TICKS)
        / period
        + 2 * DEADLINE / period;
    assert!(max_calls <= DECISION_LIMIT);
    let (policy, log) = train(&model, &mut rng);
    let (test, best) = compare(&model, &policy, &mut rng);
    let verification_calls = best.as_ref().map_or(0, |trial| trial.verify(&model));
    let decisions = log
        .iter()
        .chain([&test.learned, &test.uniform])
        .map(|s| s.pilot_decisions + s.reference_decisions)
        .sum::<u32>()
        + verification_calls;
    assert_eq!(hash, sha256(&path)?, "target changed during the run");
    assert!(decisions <= DECISION_LIMIT);
    let report = serde_json::json!({
        "version": 1,
        "seed": SEED,
        "viewport": VIEWPORT,
        "hz": model.hz,
        "model_sha256": hash,
        "opponent_sha256": sha256(file!())?,
        "workers": 1,
        "seconds": start.elapsed().as_secs_f64(),
        "total_decisions": decisions,
        "limits": {
            "decisions": DECISION_LIMIT, "moves": 3, "ticks": ATTACK_TICKS,
            "delta_v": 4, "payload": 0.25, "jet_losses": 1
        },
        "reward": "Positive delay beyond a verified rescue in physics ticks, censored at 1200. Zero without a rescue.",
        "episode_units": "First completed hold in physics ticks after move three. Null means timeout.",
        "choice_order": ["permutation", "slot0", "slot1", "slot2", "nozzle", "payload", "kick"],
        "training": {
            "timing_offset": TRAIN_OFFSET,
            "population": POPULATION,
            "elites": ELITES,
            "generations": log,
            "probabilities": policy
        },
        "fresh": test,
        "best_verified_challenge": best
    });
    serde_json::to_writer(std::io::stdout().lock(), &report)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn fitting_retains_exploration_and_full_probability() {
        let mut policy = Policy::uniform();
        policy.fit(&[[0; 7]; 4]);
        for probabilities in policy.0 {
            assert!((probabilities.iter().sum::<f64>() - 1.).abs() < 1e-12);
            assert!(probabilities[0] > 0.6);
            assert!(probabilities.iter().all(|p| *p > 0.));
        }
    }

    #[test]
    fn schedules_are_bounded_distinct_and_use_unseen_timing() {
        let mut bytes = vec![0; 4 * thrustify::pilot::FLOATS];
        bytes[..4].copy_from_slice(&60f32.to_le_bytes());
        let model = Pilot::parse(&bytes).unwrap();
        let mut permutations = HashSet::new();
        for order in 0..24 {
            let choice = [order, 19, 19, 19, 7, 11, 15];
            let (_, events) = attack(&model, choice, 4);
            let kinds = events.map(|e| e[1] as u8);
            assert_eq!(HashSet::from(kinds).len(), 3);
            assert!(permutations.insert(kinds));
            for [tick, kind, x, y, z, _] in events {
                assert!(tick < 480. && tick % 8. == 4.);
                match kind as u8 {
                    1 => (),
                    2 => assert_eq!((x as u8).count_ones(), 1),
                    3 => assert!(x.abs() <= 0.5 && y.abs() <= HALF_HEIGHT && z <= 0.25),
                    8 => assert!(Vec2::new(x, y).length() <= 4.),
                    _ => unreachable!(),
                }
            }
        }
    }
}
