use std::collections::HashSet;
use thrustify::{
    controller::Controller,
    flight::{fly, idle_drift_px, Flight},
    physics::{Command, Pose, DT, GRAVITY},
    reference,
    suite::{cases, Case, Change, Family, Split, STANDARD, VERSION},
};

const OFF: Command = [0.; 8];

fn first_case(family: Family) -> Case {
    cases(Split::Dev)
        .into_iter()
        .find(|case| case.family == family)
        .unwrap()
}

fn fly_reference(case: Case) -> Flight {
    fly(
        case,
        Controller::new(120, |body, _| reference::decide(body)),
    )
}

fn broken_jet(change: &Change) -> usize {
    let Change::Break(broken_jets) = change else {
        panic!("expected a jet loss");
    };
    assert!(broken_jets.is_power_of_two());
    broken_jets.trailing_zeros() as usize
}

#[test]
fn cases_are_reproducible_and_never_repeat_within_or_across_splits() {
    let mut seeds = HashSet::new();
    let mut inputs = HashSet::new();
    for split in [
        Split::Dev,
        Split::Validation,
        Split::Stress,
        Split::Factorial,
    ] {
        let suite = cases(split);
        assert_eq!(cases(split), suite);
        for case in suite {
            assert_eq!(case.version, VERSION);
            assert_eq!(case.split, split);
            assert!(case.events.is_sorted_by_key(|event| event.tick));
            assert!(seeds.insert(case.seed));
            // Two cases with different seeds could still be the same flight.
            let input = (case.viewport_px, case.start, case.gravity, &case.events);
            assert!(inputs.insert(serde_json::to_string(&input).unwrap()));
        }
    }
}

#[test]
fn standard_splits_cover_all_families_and_every_jet_equally() {
    for (split, count) in [(Split::Dev, 64), (Split::Validation, 128)] {
        let suite = cases(split);
        for family in STANDARD {
            let members = suite.iter().filter(|case| case.family == family);
            assert_eq!(members.count(), count);
        }
        let mut losses = [0; 8];
        for case in suite.iter().filter(|case| case.family == Family::Jet) {
            losses[broken_jet(&case.events[0].change)] += 1;
        }
        assert_eq!(losses, [count / 8; 8]);
    }
}

#[test]
fn the_factorial_split_has_every_combination_once() {
    let mut combinations = HashSet::new();
    for case in cases(Split::Factorial) {
        assert_eq!(case.family, Family::Mixed);
        let changes: Vec<&Change> = case.events.iter().map(|event| &event.change).collect();
        let Change::Attach(load) = changes[0] else {
            panic!("expected a load");
        };
        let last = case.events.last().unwrap();
        let combination = (
            broken_jet(&last.change),
            load.mass.to_bits(),
            load.position.x.to_bits(),
            load.position.y.to_bits(),
            changes.contains(&&Change::Reverse),
            changes
                .iter()
                .any(|change| matches!(change, Change::Resize(_))),
            last.tick >= 104,
        );
        assert!(combinations.insert(combination));
    }
    assert_eq!(combinations.len(), 8 * 4 * 2 * 3 * 2 * 2 * 2);
}

#[test]
fn a_flight_repeats_bit_for_bit_and_survives_json() {
    let flight = fly_reference(first_case(Family::Mixed));
    let json = serde_json::to_string(&flight).unwrap();
    let repeated = fly_reference(first_case(Family::Mixed));
    assert_eq!(serde_json::to_string(&repeated).unwrap(), json);
    let recorded: Flight = serde_json::from_str(&json).unwrap();
    assert!(recorded.verify());
}

#[test]
fn a_changed_recording_is_refused() {
    let is_refused = |change: fn(&mut Flight)| {
        let mut flight = fly_reference(first_case(Family::Mixed));
        change(&mut flight);
        !flight.verify()
    };
    assert!(is_refused(|flight| flight.case.events[0].tick += 1));
    assert!(is_refused(|flight| flight.outcome.success ^= true));
    assert!(is_refused(|flight| flight.commands.push(OFF)));
    assert!(is_refused(|flight| {
        flight.commands.pop();
    }));
    assert!(is_refused(|flight| flight.commands[0][0] = 1.01));
}

#[test]
fn a_surprise_is_lost_without_thrust_and_solved_by_the_reference() {
    let mut surprises = cases(Split::Dev);
    surprises.retain(|case| case.family == Family::Surprise);
    assert_eq!(surprises.len(), 100);
    for case in surprises {
        let disabled = fly(case.clone(), Controller::new(120, |_, _| OFF));
        let reference = fly_reference(case);
        assert_eq!(disabled.case, reference.case);
        assert!(!disabled.outcome.invalid && !disabled.outcome.success);
        assert!(reference.outcome.success);
    }
}

#[test]
fn idling_starts_at_the_target_and_takes_one_minute() {
    for decisions_per_second in [60, 120] {
        let mut decisions = 0;
        let counting = Controller::new(decisions_per_second, |body, _| {
            if decisions == 0 {
                assert_eq!(body.pose(), Pose::default());
            }
            decisions += 1;
            reference::decide(body)
        });
        let drift_px = idle_drift_px(counting);
        assert!(drift_px.unwrap() <= 0.1);
        assert_eq!(decisions, decisions_per_second * 60);
        let falling = Controller::new(decisions_per_second, |_, _| OFF);
        assert!(idle_drift_px(falling).unwrap() > 0.1);
    }
}

#[test]
fn an_invalid_command_fails_the_flight_even_before_the_last_event() {
    let invalid = || Controller::new(60, |_, _| [f32::NAN; 8]);
    let flight = fly(first_case(Family::Jet), invalid());
    assert!(flight.outcome.invalid && !flight.outcome.success);
    assert!(!flight.verify());
    assert_eq!(idle_drift_px(invalid()), None);
}

#[test]
fn after_a_power_cut_the_first_decision_sees_the_fall_and_no_command() {
    let case = first_case(Family::Opening);
    assert_eq!(case.events[1].tick, 60);
    for decisions_per_second in [60, 120] {
        let mut first_input = None;
        let mut controller = Controller::new(decisions_per_second, |body, last_command| {
            first_input.get_or_insert((body.pose(), last_command));
            reference::decide(body)
        });
        controller.initial_command = [0.9; 8];
        let flight = fly(case.clone(), controller);
        let release = flight.release;
        assert_eq!(first_input, Some((release, OFF)));
        let fall_ticks = 60.;
        let height = -GRAVITY * DT * DT * fall_ticks * (fall_ticks + 1.) / 2.;
        assert!((release.velocity.y + GRAVITY * DT * fall_ticks).abs() < 1e-5);
        assert!((release.position.y - height).abs() < 1e-5);
        assert_eq!(flight.commands.len(), 5 * decisions_per_second as usize);
        assert!(flight.verify());
    }
}
