use std::collections::HashSet;
use thrustify::{
    flight::{idle, run, Flight},
    physics::{Body, Pose},
    reference,
    suite::{cases, Case, Change, Family, Split, STANDARD, VERSION},
};

const OFF: [f32; 8] = [0.0; 8];

fn reference_flight(case: Case) -> Flight {
    run(case, 120, |body, _| reference::request(body), OFF)
}

#[test]
fn cases_are_reproducible_distinct_and_disjoint_across_splits() {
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
            // A new seed or identifier cannot make a duplicate physical trial independent.
            let input = (case.size, case.start, case.gravity, &case.events);
            assert!(
                inputs.insert(serde_json::to_vec(&input).unwrap()),
                "{case:?}"
            );
        }
    }
}

#[test]
fn both_standard_splits_cover_all_families_and_jet_losses() {
    for (split, count) in [(Split::Dev, 64), (Split::Validation, 128)] {
        let suite = cases(split);
        for family in STANDARD {
            assert_eq!(suite.iter().filter(|c| c.family == family).count(), count);
        }
        let mut frequencies = [0; 8];
        for case in suite.iter().filter(|c| c.family == Family::Jet) {
            let Change::Break(mask) = case.events[0].change else {
                panic!("missing jet loss")
            };
            assert!(mask.is_power_of_two());
            frequencies[mask.trailing_zeros() as usize] += 1;
        }
        assert_eq!(frequencies, [count / 8; 8]);
    }
}

#[test]
fn bit_exact_rerun_and_verified_command_tape() {
    let case = cases(Split::Dev)
        .into_iter()
        .find(|c| c.family == Family::Mixed)
        .unwrap();
    let flight = reference_flight(case.clone());
    let bytes = serde_json::to_vec(&flight).unwrap();
    assert_eq!(bytes, serde_json::to_vec(&reference_flight(case)).unwrap());
    let mut replay: Flight = serde_json::from_slice(&bytes).unwrap();
    assert!(replay.verify());

    replay.case.events[0].tick += 1;
    assert!(!replay.verify());
    replay.case = flight.case;
    replay.outcome.success = !replay.outcome.success;
    assert!(!replay.verify());
    replay.outcome = flight.outcome;
    replay.requests.push(OFF);
    assert!(!replay.verify());
    replay.requests.pop();
    replay.requests.pop();
    assert!(!replay.verify());
    replay.requests = flight.requests;
    replay.requests[0][0] = 1.01;
    assert!(!replay.verify());
}

#[test]
fn zeroing_all_outputs_is_detected_as_a_paired_regression() {
    let mut regressions = 0;
    for case in cases(Split::Dev)
        .into_iter()
        .filter(|case| case.family == Family::Surprise)
    {
        let incumbent = reference_flight(case.clone());
        let disabled = run(case, 120, |_, _| OFF, OFF);
        assert_eq!(incumbent.case, disabled.case);
        assert!(!disabled.outcome.invalid && !disabled.outcome.success);
        if incumbent.outcome.success {
            regressions += 1;
        }
    }
    assert_eq!(regressions, 100);
}

#[test]
fn idle_is_measured_from_exact_center_for_sixty_seconds() {
    for hz in [60, 120] {
        let mut decisions = 0;
        let drift = idle(
            hz,
            |body, _| {
                if decisions == 0 {
                    assert_eq!(body.pose(), Pose::default());
                }
                decisions += 1;
                reference::request(body)
            },
            OFF,
        );
        assert_eq!(decisions, hz * 60);
        assert!(drift.unwrap() <= 0.1);
        assert!(idle(hz, |_, _| OFF, OFF).unwrap() > 0.1);
    }
}

#[test]
fn controller_faults_before_the_last_event_are_not_erased() {
    let case = cases(Split::Dev)
        .into_iter()
        .find(|c| c.family == Family::Jet)
        .unwrap();
    let invalid = |_: &Body, _| [f32::NAN; 8];
    let flight = run(case, 60, invalid, OFF);
    assert!(flight.outcome.invalid && !flight.outcome.success);
    assert!(!flight.verify());
    assert_eq!(idle(60, invalid, OFF), None);
}

#[test]
fn midair_restart_resumes_on_cadence_from_actual_fall_with_zero_requests() {
    let case = cases(Split::Dev)
        .into_iter()
        .find(|c| c.family == Family::Opening)
        .unwrap();
    assert_eq!(case.events[1].tick, 60);
    for hz in [60, 120] {
        let mut first = None;
        let flight = run(
            case.clone(),
            hz,
            |body, previous| {
                first.get_or_insert((body.pose(), previous));
                reference::request(body)
            },
            [0.9; 8],
        );
        let release = flight.release;
        assert_eq!(first, Some((release, OFF)));
        assert!((release.v.y + 5.0 * 60.0 / 240.0).abs() < 1e-5);
        assert!((release.p.y + 5.0 * 60.0 * 61.0 / (2.0 * 240.0 * 240.0)).abs() < 1e-5);
        assert_eq!(flight.requests.len(), 5 * hz as usize);
        assert!(flight.verify());
    }
}

#[test]
fn factorial_crosses_all_supported_mixtures_at_both_timings() {
    let mut combinations = HashSet::new();
    for case in cases(Split::Factorial) {
        assert_eq!(case.family, Family::Mixed);
        let Change::Attach(load) = case.events[0].change else {
            panic!("missing load")
        };
        let last = case.events.last().unwrap();
        let Change::Break(mask) = last.change else {
            panic!("missing jet loss")
        };
        assert!(mask.is_power_of_two());
        let reverse = case.events.iter().any(|e| e.change == Change::Reverse);
        let resize = case
            .events
            .iter()
            .any(|e| matches!(e.change, Change::Resize(_)));
        let cell = (
            mask,
            load.mass.to_bits(),
            load.at.x.to_bits(),
            load.at.y.to_bits(),
            reverse,
            resize,
            last.tick >= 104,
        );
        assert!(combinations.insert(cell));
    }
    assert_eq!(combinations.len(), 8 * 4 * 2 * 3 * 2 * 2 * 2);
}
