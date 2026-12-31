//! Hits by a ball that the pilot never sees.
use crate::{moving_body, Comparison, Report, SCENARIOS};
use serde::Serialize;
use std::io;
use thrustify::{
    ball::{Ball, Hit, MAX_SPEED},
    physics::{Body, Pose, Vec2},
    pilot::Pilot,
    state::FlightState,
};

pub fn audit(pilot: &Pilot, report: &mut Report) -> io::Result<()> {
    for shot in [Shot::Direct, Shot::Glancing, Shot::Bank, Shot::Miss] {
        for scenario in 0..SCENARIOS {
            report.write("ball", scenario, BallTrial::new(scenario, shot, pilot))?;
        }
    }
    Ok(())
}

#[derive(Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Shot {
    Direct,
    Glancing,
    Bank,
    Miss,
}

impl Shot {
    fn ball(self, body: &Body) -> Ball {
        let side = body.velocity.x.signum();
        let ahead = body.center_of_mass.x + body.velocity.x * 0.05;
        let (position, velocity) = match self {
            Self::Direct => (Vec2::new(ahead, -0.8), Vec2::new(0., MAX_SPEED)),
            Self::Glancing => (Vec2::new(side * 0.53, -0.8), Vec2::new(0., MAX_SPEED)),
            Self::Bank => (Vec2::new(ahead, -2.75), Vec2::new(0., -MAX_SPEED)),
            Self::Miss => (Vec2::new(side * 3.8, 2.86), Vec2::new(8. * side, 8.)),
        };
        Ball::light(position, velocity)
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
    comparison: Option<Comparison>,
}

impl BallTrial {
    fn new(scenario: usize, shot: Shot, pilot: &Pilot) -> Self {
        let initial = moving_body(scenario);
        let launch = shot.ball(&initial);
        let mut ball = launch;
        let mut state = FlightState::new(initial, pilot);
        let mut impact = None;
        while ball.active {
            let before = state.body.pose();
            state.step(pilot, true, None);
            let undisturbed = state;
            impact = ball.step(before, &mut state.body);
            assert!(impact.is_some() || state == undisturbed);
        }
        Self {
            shot,
            initial,
            launch,
            banked: ball.banked,
            end_tick: state.tick,
            impact,
            post_hit: impact.map(|_| state.body.pose()),
            comparison: impact.map(|_| compare_at_next_decision(state, pilot)),
        }
    }
}

fn compare_at_next_decision(mut state: FlightState, pilot: &Pilot) -> Comparison {
    while !state.decision_due(pilot) {
        state.step(pilot, true, None);
    }
    Comparison::new(state, pilot)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pilot_without_weights;
    use thrustify::reference;

    #[test]
    fn a_hit_is_compared_from_the_next_decision() {
        for decisions_per_second in [60., 120.] {
            let pilot = pilot_without_weights(decisions_per_second);
            for shot in [Shot::Direct, Shot::Glancing, Shot::Bank] {
                let trial = BallTrial::new(0, shot, &pilot);
                assert!(trial.impact.unwrap().impulse.length() > 0.);
                assert_eq!(trial.banked, shot == Shot::Bank);

                let comparison = trial.comparison.unwrap();
                let release = comparison.release;
                assert!(release.decision_due(&pilot));
                assert!(release.tick >= trial.end_tick);
                assert!(release.tick < trial.end_tick + pilot.ticks_per_decision());
                assert_eq!(comparison.pilot.first_command, [0.5; 8]);
                assert_eq!(
                    comparison.reference.first_command,
                    reference::decide(&release.body)
                );
                if shot == Shot::Glancing {
                    assert!(release.body.spin.abs() > 1.);
                }
            }
        }
    }

    #[test]
    fn a_miss_is_not_compared() {
        for decisions_per_second in [60., 120.] {
            let trial = BallTrial::new(0, Shot::Miss, &pilot_without_weights(decisions_per_second));
            assert!(trial.impact.is_none() && trial.comparison.is_none());
        }
    }
}
