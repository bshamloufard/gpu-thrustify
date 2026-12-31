//! Every combination of broken jets, with the limits of what the remaining jets can do.
use crate::{Comparison, Report};
use serde::Serialize;
use std::io;
use thrustify::{
    balance::{hover_margins, no_lift, Margins},
    physics::{half_viewport, Body},
    pilot::Pilot,
    state::FlightState,
    suite::{cases, Case, Change, Split},
};

pub fn audit(pilot: &Pilot, report: &mut Report) -> io::Result<()> {
    for case in cases(Split::Stress) {
        report.write("destruction", case.index, Destruction::new(case, pilot))?;
    }
    Ok(())
}

#[derive(Serialize)]
struct Destruction {
    case: Case,
    no_lift: bool,
    margins: Option<Margins>,
    #[serde(flatten)]
    comparison: Comparison,
}

impl Destruction {
    fn new(case: Case, pilot: &Pilot) -> Self {
        let [attach, damage] = case.events.as_slice() else {
            unreachable!()
        };
        let (Change::Attach(load), Change::Break(broken_jets)) = (&attach.change, &damage.change)
        else {
            unreachable!()
        };
        let mut body = Body::new(half_viewport(case.viewport_px), case.start);
        body.gravity = case.gravity;
        body.set_load(*load);
        let mut state = FlightState::new(body, pilot);
        while state.tick < damage.tick {
            state.step(pilot, true, None);
        }
        state.body.broken_jets = *broken_jets;

        let no_lift = no_lift(&state.body);
        let comparison = Comparison::new(state, pilot);
        let recovered = comparison.pilot.outcome.success || comparison.reference.outcome.success;
        assert!(!(no_lift && recovered));
        Self {
            margins: hover_margins(&state.body),
            case,
            no_lift,
            comparison,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pilot_without_weights;
    use thrustify::flight;

    #[test]
    fn damage_between_two_decisions_gives_the_same_flight_as_in_the_suite() {
        let pilot = pilot_without_weights(60.);
        let case = cases(Split::Stress)
            .into_iter()
            .find(|case| case.events[1].tick % pilot.ticks_per_decision() != 0)
            .unwrap();
        let flight = flight::fly(case.clone(), pilot.controller());
        let destruction = Destruction::new(case, &pilot);
        let comparison = destruction.comparison;
        assert_eq!(flight.release, comparison.release.body.pose());
        assert_eq!(flight.outcome, comparison.pilot.outcome);
    }
}
