//! Two pilots with the same motion but opposite gravity in their past exchange their memories.
use crate::{moving_body, Report, SCENARIOS};
use serde::Serialize;
use std::io;
use thrustify::{
    physics::{Body, Command, Pose, Vec2, GRAVITY},
    pilot::{observe, Memory, Observation, Pilot},
    recovery::Recovery,
    state::FlightState,
};

const SUPPORT_TICKS: u32 = 60;

pub fn audit(pilot: &Pilot, report: &mut Report) -> io::Result<()> {
    for scenario in 0..SCENARIOS {
        for trial in swap_memories(scenario, pilot) {
            report.write("memory", scenario, trial)?;
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct MemoryTrial {
    initial: Body,
    history: FlightState,
    release: FlightState,
    input: Observation,
    swapped_memory: Memory,
    own: Recovery,
    sham: Recovery,
    swap: Recovery,
}

fn swap_memories(scenario: usize, pilot: &Pilot) -> [MemoryTrial; 2] {
    let mut initial = moving_body(scenario);
    initial.center_of_mass += Vec2::new((scenario as f32 * 1.7).sin(), 0.3);
    let bodies = [-GRAVITY, GRAVITY].map(|gravity| Body { gravity, ..initial });
    let [down, up] = bodies.map(|body| {
        let mut history = FlightState::new(body, pilot);
        while history.tick < 600 + scenario as u32 * 12 {
            history.step(pilot, true, None);
        }
        history
    });
    let trials = [
        MemoryTrial::new(bodies[0], down, up.memory, pilot),
        MemoryTrial::new(bodies[1], up, down.memory, pilot),
    ];
    assert_eq!(trials[0].input, trials[1].input);
    trials
}

impl MemoryTrial {
    fn new(initial: Body, history: FlightState, swapped_memory: Memory, pilot: &Pilot) -> Self {
        // As if the button were held at the target without power, while the memory stays frozen.
        let mut release = history;
        release.body.set_pose(Pose::default());
        release.command = Command::default();
        release.tick += SUPPORT_TICKS;
        assert!(release.decision_due(pilot));

        let own = release.fly(pilot);
        let sham = fly_with_memory(release, history.memory, pilot);
        assert_eq!(own, sham);
        Self {
            initial,
            history,
            release,
            input: observe(release.body.pose(), release.command),
            swapped_memory,
            own,
            sham,
            swap: fly_with_memory(release, swapped_memory, pilot),
        }
    }
}

fn fly_with_memory(release: FlightState, memory: Memory, pilot: &Pilot) -> Recovery {
    FlightState { memory, ..release }.fly(pilot)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pilot_without_weights;
    use thrustify::pilot::{INPUTS, MEMORY_CELLS};

    #[test]
    fn a_swap_changes_nothing_for_a_pilot_that_ignores_its_memory() {
        let pilot = pilot_without_weights(120.);
        for trial in swap_memories(13, &pilot) {
            assert_eq!(trial.release.body.pose(), Pose::default());
            assert_eq!(trial.release.command, Command::default());
            assert_eq!(trial.swap, trial.own);
        }
    }

    #[test]
    fn a_swap_exchanges_the_first_commands_of_a_pilot_that_uses_its_memory() {
        // A path from the vertical error through one memory cell to one jet.
        let mut floats = [0.; Pilot::FLOAT_COUNT];
        floats[0] = 120.;
        let candidate_weights = 1 + 2 * MEMORY_CELLS * INPUTS;
        let readout_weights = 1 + 3 * MEMORY_CELLS * (INPUTS + MEMORY_CELLS + 2);
        floats[candidate_weights + 1] = 1.;
        floats[readout_weights] = 0.01;
        let pilot = Pilot::from_floats(&floats).unwrap();

        let [down, up] = swap_memories(4, &pilot);
        assert_ne!(down.own.first_command, up.own.first_command);
        assert_eq!(down.swap.first_command, up.own.first_command);
        assert_eq!(up.swap.first_command, down.own.first_command);
    }
}
