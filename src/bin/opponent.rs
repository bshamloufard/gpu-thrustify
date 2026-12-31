//! Learns which three timed moves delay the pilot most. It never changes the pilot or uses a suite.
use serde::Serialize;
use serde_json::json;
use std::{
    cmp::Reverse, env, error::Error, f32::consts::FRAC_PI_4, fs, io, process, time::Instant,
};
use thrustify::{
    live::{kind, Action, LiveFlight},
    physics::{half_viewport, Body, Command, Pose, Vec2, HALF_HEIGHT, HALF_WIDTH, JET_COUNT},
    pilot::Pilot,
    recovery::{Trial, Verdict},
    score::{Outcome, DEADLINE_TICKS},
    state::FlightState,
};

const SEED: u64 = 0x523b_498b_235d;
const GENERATIONS: usize = 6;
const POPULATION: usize = 128;
const ELITES: usize = 24;
const PAIRS: usize = 256;
const MAX_DECISIONS: u32 = 2_000_000;

const VIEWPORT_PX: [f32; 2] = [1152., 864.];
const ATTACK_TICKS: u32 = 480;
const TICKS_PER_MOVE_TIME: u32 = 8;
const TRAINING_OFFSET_TICKS: u32 = 0;
const TEST_OFFSET_TICKS: u32 = 4;
const LOAD_MASSES: [f32; 2] = [0.1, 0.25];
const LOAD_HEIGHTS: [f32; 3] = [-HALF_HEIGHT, 0., HALF_HEIGHT];
const LOAD_SIDES: [f32; 2] = [-HALF_WIDTH, HALF_WIDTH];
const KICK_SPEEDS: [f32; 2] = [2., 4.];
const KICK_DIRECTIONS: usize = 8;
const MAX_SPEED: f32 = 6.;

const MOVE_ORDERS: usize = 4 * 3 * 2;
const MOVE_TIMES: usize = 20;
const LOADS: usize = LOAD_MASSES.len() * LOAD_HEIGHTS.len() * LOAD_SIDES.len();
const KICKS: usize = KICK_SPEEDS.len() * KICK_DIRECTIONS;
const OPTIONS: [usize; 7] = [
    MOVE_ORDERS,
    MOVE_TIMES,
    MOVE_TIMES,
    MOVE_TIMES,
    JET_COUNT,
    LOADS,
    KICKS,
];
type Choice = [usize; OPTIONS.len()];

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> Result<()> {
    let start = Instant::now();
    let path = env::args().nth(1).ok_or("expected frozen pilot path")?;
    let pilot_hash = sha256(&path)?;
    let pilot = Pilot::parse(&fs::read(&path)?)?;
    let mut random = Random(SEED);
    let (policy, generations) = train(&pilot, &mut random);
    let (comparison, best) = compare(&pilot, &policy, &mut random);

    let mut decisions = best.as_ref().map_or(0, |attack| attack.verify(&pilot));
    for summary in generations
        .iter()
        .chain([&comparison.uniform, &comparison.learned])
    {
        decisions += summary.pilot_decisions + summary.reference_decisions;
    }
    assert!(decisions <= MAX_DECISIONS);
    assert_eq!(pilot_hash, sha256(&path)?, "target changed during the run");

    let report = json!({
        "version": 1,
        "seed": SEED,
        "viewport": VIEWPORT_PX,
        "hz": pilot.decisions_per_second,
        "model_sha256": pilot_hash,
        "opponent_sha256": sha256(file!())?,
        "workers": 1,
        "seconds": start.elapsed().as_secs_f64(),
        "total_decisions": decisions,
        "limits": {
            "decisions": MAX_DECISIONS, "moves": 3, "ticks": ATTACK_TICKS,
            "delta_v": 4, "payload": 0.25, "jet_losses": 1
        },
        "reward": "Positive delay beyond a verified rescue in physics ticks, censored at 1200. Zero without a rescue.",
        "episode_units": "First completed hold in physics ticks after move three. Null means timeout.",
        "choice_order": ["permutation", "slot0", "slot1", "slot2", "nozzle", "payload", "kick"],
        "training": {
            "timing_offset": TRAINING_OFFSET_TICKS,
            "population": POPULATION,
            "elites": ELITES,
            "generations": generations,
            "probabilities": policy
        },
        "fresh": comparison,
        "best_verified_challenge": best
    });
    serde_json::to_writer(io::stdout().lock(), &report)?;
    Ok(())
}

fn sha256(path: &str) -> Result<String> {
    let output = process::Command::new("sha256sum")
        .args(["--", path])
        .output()?;
    if !output.status.success() {
        return Err("failed to hash input".into());
    }
    Ok(String::from_utf8(output.stdout)?[..64].to_owned())
}

fn train(pilot: &Pilot, random: &mut Random) -> (Policy, Vec<Summary>) {
    let mut policy = Policy::uniform();
    let mut generations = vec![];
    for _ in 0..GENERATIONS {
        let mut summary = Summary::default();
        let mut attacks = vec![];
        for _ in 0..POPULATION {
            let attack = Attack::new(pilot, policy.sample(random), TRAINING_OFFSET_TICKS);
            summary.record(&attack, pilot);
            attacks.push(attack);
        }
        generations.push(summary);

        attacks.sort_by_key(|attack| Reverse(attack.delay_ticks));
        attacks.truncate(ELITES);
        attacks.retain(|attack| attack.delay_ticks > 0);
        if !attacks.is_empty() {
            let elite: Vec<Choice> = attacks.iter().map(|attack| attack.choice).collect();
            policy.fit(&elite);
        }
    }
    (policy, generations)
}

#[derive(Default, Serialize)]
struct Comparison {
    timing_offset: u32,
    uniform: Summary,
    learned: Summary,
    paired_delays: Vec<[u32; 2]>,
}

fn compare(pilot: &Pilot, policy: &Policy, random: &mut Random) -> (Comparison, Option<Attack>) {
    let uniform_policy = Policy::uniform();
    let mut comparison = Comparison {
        timing_offset: TEST_OFFSET_TICKS,
        ..Comparison::default()
    };
    let mut best: Option<Attack> = None;
    for _ in 0..PAIRS {
        // Both policies get the same random numbers.
        let uniform_choice = uniform_policy.sample(&mut random.clone());
        let uniform = Attack::new(pilot, uniform_choice, TEST_OFFSET_TICKS);
        let learned = Attack::new(pilot, policy.sample(random), TEST_OFFSET_TICKS);
        comparison.uniform.record(&uniform, pilot);
        comparison.learned.record(&learned, pilot);
        comparison
            .paired_delays
            .push([uniform.delay_ticks, learned.delay_ticks]);
        let better = best
            .as_ref()
            .is_none_or(|best| best.rank() < learned.rank());
        if learned.reference.success && better {
            best = Some(learned);
        }
    }
    (comparison, best)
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

#[derive(Serialize)]
struct Episode {
    choice: Choice,
    pilot: Option<u32>,
    reference: Option<u32>,
}

impl Summary {
    fn record(&mut self, attack: &Attack, pilot: &Pilot) {
        let (flight, rescue) = (&attack.pilot, &attack.reference);
        self.episodes.push(Episode {
            choice: attack.choice,
            pilot: flight.settled_tick,
            reference: rescue.settled_tick,
        });
        self.assigned += 1;
        self.pilot_holds += u32::from(flight.success);
        self.verified_reference_holds += u32::from(rescue.success);
        self.witnessed_misses += u32::from(!flight.success && rescue.success);
        self.unresolved += u32::from(!flight.success && !rescue.success);
        self.total_delay_ticks += attack.delay_ticks;
        self.pilot_decisions += (attack.release.tick + DEADLINE_TICKS) / pilot.ticks_per_decision();
        self.reference_decisions += DEADLINE_TICKS / pilot.ticks_per_decision();
    }
}

#[derive(Serialize)]
struct Attack {
    #[serde(skip)]
    choice: Choice,
    delay_ticks: u32,
    pilot: Outcome,
    reference: Outcome,
    release: FlightState,
    events: [Event; 3],
    commands: Vec<Command>,
}

impl Attack {
    fn new(pilot: &Pilot, choice: Choice, offset_ticks: u32) -> Self {
        let (release, events) = make_moves(pilot, choice, offset_ticks);
        let flight = release.fly(pilot).outcome;
        let rescue = release.rescue(pilot);
        let reference = rescue.outcome;
        assert!(!flight.invalid && !reference.invalid);
        let delay_ticks = match reference.settled_tick {
            Some(tick) => flight
                .settled_tick
                .unwrap_or(DEADLINE_TICKS)
                .saturating_sub(tick),
            None => 0,
        };
        Self {
            choice,
            delay_ticks,
            pilot: flight,
            reference,
            release,
            events,
            commands: rescue.commands,
        }
    }

    fn rank(&self) -> (bool, u32) {
        (!self.pilot.success, self.delay_ticks)
    }

    /// Returns the number of decisions that this took.
    fn verify(&self, pilot: &Pilot) -> u32 {
        let verdict = Trial::run(self.release, pilot).verdict;
        let flights = if self.pilot.success {
            assert_eq!(verdict, Verdict::Recovered);
            1
        } else {
            assert_eq!(verdict, Verdict::Possible);
            2
        };
        flights * DEADLINE_TICKS / pilot.ticks_per_decision()
    }
}

/// Tick, kind, x, y, z and w, as in the recordings of the page.
type Event = [f32; 6];

fn make_moves(pilot: &Pilot, choice: Choice, offset_ticks: u32) -> (FlightState, [Event; 3]) {
    let [order, first_time, second_time, third_time, jet, load, kick] = choice;
    let times = [first_time, second_time, third_time];
    let moves = moves_in_order(order);
    let body = Body::new(half_viewport(VIEWPORT_PX), Pose::default());
    let mut live = LiveFlight::new(FlightState::new(body, pilot));
    let mut events = [Event::default(); 3];
    for (i, event) in events.iter_mut().enumerate() {
        let time_ticks = TICKS_PER_MOVE_TIME * times[i] as u32 + offset_ticks;
        let tick = ATTACK_TICKS / 3 * i as u32 + time_ticks;
        while live.state.tick < tick {
            live.step(pilot);
        }
        let (kind, [x, y, z]) = match moves[i] {
            Move::Reverse => (kind::GRAVITY, [0.; 3]),
            Move::Break => (kind::BREAK_JETS, [(1 << jet) as f32, 0., 0.]),
            Move::Load => (kind::LOAD, load_payload(load)),
            Move::Kick => {
                let speed = live.state.body.pose().velocity.length();
                (kind::THROW, kick_payload(kick, speed))
            }
        };
        live.apply(Action::decode(kind, x, y, z, 0.).unwrap());
        *event = [tick as f32, kind as f32, x, y, z, 0.];
    }
    (live.state, events)
}

#[derive(Clone, Copy)]
enum Move {
    Reverse,
    Break,
    Load,
    Kick,
}

fn moves_in_order(mut order: usize) -> Vec<Move> {
    let mut remaining = vec![Move::Reverse, Move::Break, Move::Load, Move::Kick];
    let mut moves = vec![];
    for count in [4, 3, 2] {
        moves.push(remaining.remove(order % count));
        order /= count;
    }
    moves
}

fn load_payload(load: usize) -> [f32; 3] {
    [
        LOAD_SIDES[load % 2],
        LOAD_HEIGHTS[load / 2 % 3],
        LOAD_MASSES[load / 6],
    ]
}

fn kick_payload(kick: usize, current_speed: f32) -> [f32; 3] {
    let max_kick = (MAX_SPEED - current_speed).max(0.);
    let speed = KICK_SPEEDS[kick / KICK_DIRECTIONS].min(max_kick);
    let direction = (kick % KICK_DIRECTIONS) as f32 * FRAC_PI_4;
    let velocity = Vec2::new(speed, 0.).rotate(direction);
    [velocity.x, velocity.y, 0.]
}

#[derive(Serialize)]
struct Policy([Vec<f64>; OPTIONS.len()]);

impl Policy {
    fn uniform() -> Self {
        Self(OPTIONS.map(|count| vec![1. / count as f64; count]))
    }

    fn sample(&self, random: &mut Random) -> Choice {
        self.0.each_ref().map(|probabilities| {
            let mut quantile = random.between_0_and_1();
            for (option, probability) in probabilities.iter().enumerate() {
                quantile -= probability;
                if quantile < 0. {
                    return option;
                }
            }
            probabilities.len() - 1
        })
    }

    fn fit(&mut self, elite: &[Choice]) {
        for (part, probabilities) in self.0.iter_mut().enumerate() {
            let options = OPTIONS[part] as f64;
            for (option, probability) in probabilities.iter_mut().enumerate() {
                let count = elite.iter().filter(|choice| choice[part] == option).count();
                *probability =
                    0.25 * *probability + 0.15 / options + 0.60 * count as f64 / elite.len() as f64;
            }
        }
    }
}

/// Xorshift64*.
#[derive(Clone)]
struct Random(u64);

impl Random {
    fn between_0_and_1(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        let bits = self.0.wrapping_mul(0x2545_f491_4f6c_dd1d);
        (bits >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn fitting_keeps_every_option_possible() {
        let mut policy = Policy::uniform();
        policy.fit(&[[0; OPTIONS.len()]; 4]);
        for probabilities in policy.0 {
            assert!((probabilities.iter().sum::<f64>() - 1.).abs() < 1e-12);
            assert!(probabilities[0] > 0.6);
            assert!(probabilities.iter().all(|probability| *probability > 0.));
        }
    }

    #[test]
    fn every_order_gives_three_different_moves_within_the_limits_at_unseen_ticks() {
        let mut floats = [0.; Pilot::FLOAT_COUNT];
        floats[0] = 60.;
        let pilot = Pilot::from_floats(&floats).unwrap();
        let mut orders = HashSet::new();
        for order in 0..24 {
            let last_options = [order, 19, 19, 19, 7, 11, 15];
            let (_, events) = make_moves(&pilot, last_options, TEST_OFFSET_TICKS);
            let kinds = events.map(|[_, kind, ..]| kind as u32);
            assert_eq!(HashSet::from(kinds).len(), 3);
            assert!(orders.insert(kinds));
            for [tick, kind, x, y, z, _] in events {
                assert!(tick < ATTACK_TICKS as f32 && tick % 8. == 4.);
                match kind as u32 {
                    kind::GRAVITY => (),
                    kind::BREAK_JETS => assert_eq!((x as u8).count_ones(), 1),
                    kind::LOAD => {
                        assert!(x.abs() <= HALF_WIDTH && y.abs() <= HALF_HEIGHT && z <= 0.25)
                    }
                    kind::THROW => assert!(Vec2::new(x, y).length() <= 4.),
                    _ => unreachable!(),
                }
            }
        }
    }
}
