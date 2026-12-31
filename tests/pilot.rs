use thrustify::{
    physics::{Body, Load, Vec2, GRAVITY},
    pilot::{observe, Pilot, MOTION_INPUTS},
};

fn wavy_pilot() -> Pilot {
    let mut floats = [0.; Pilot::FLOAT_COUNT];
    let initial_state = Pilot::FLOAT_COUNT - 40;
    for (i, weight) in floats[1..initial_state].iter_mut().enumerate() {
        *weight = (i as f32).sin() * 0.04;
    }
    floats[0] = 120.;
    Pilot::from_floats(&floats).unwrap()
}

#[test]
fn hidden_conditions_never_enter_the_observation() {
    let command = [0.75; 8];
    let body = Body::default();
    let mut other = Body {
        broken_jets: 255,
        gravity: GRAVITY,
        half_viewport: Vec2::new(2., 1.),
        ..body
    };
    other.set_load(Load {
        mass: 0.25,
        position: Vec2::new(0.5, 0.),
    });
    assert_eq!(
        observe(body.pose(), command),
        observe(other.pose(), command)
    );
}

#[test]
fn an_unused_broken_jet_stays_unnoticed_until_it_changes_the_motion() {
    let pilot = wavy_pilot();
    let mut intact = Body::default();
    let mut damaged = Body {
        broken_jets: 1,
        ..intact
    };
    let mut intact_memory = pilot.initial_memory;
    let mut damaged_memory = pilot.initial_memory;
    let mut command = pilot.initial_command;
    for _ in 0..48 {
        let observation = observe(intact.pose(), command);
        assert_eq!(observation, observe(damaged.pose(), command));
        command = pilot.decide(&observation, &mut intact_memory);
        assert_eq!(command, pilot.decide(&observation, &mut damaged_memory));
        assert_eq!(intact_memory, damaged_memory);
        command[0] = 0.;
        intact.step(command, None);
        damaged.step(command, None);
    }

    command[0] = 0.75;
    intact.step(command, None);
    damaged.step(command, None);
    assert_ne!(intact.pose(), damaged.pose());
    assert_eq!(observe(damaged.pose(), command)[MOTION_INPUTS], 0.75);
}

#[test]
fn a_malformed_file_is_refused() {
    assert!(Pilot::parse(&[1; 8]).is_err());

    let without_cadence = vec![0; Pilot::FLOAT_COUNT * 4];
    assert!(Pilot::parse(&without_cadence).is_err());

    let mut with_nan = without_cadence;
    with_nan[..4].copy_from_slice(&60_f32.to_le_bytes());
    assert!(Pilot::parse(&with_nan).is_ok());
    with_nan[400..404].copy_from_slice(&f32::NAN.to_le_bytes());
    assert!(Pilot::parse(&with_nan).is_err());
}
