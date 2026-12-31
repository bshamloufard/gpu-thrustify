//! Flies the diagnostic networks that training/compare.py exports as JSON.
use serde::Deserialize;
use std::{
    array, env,
    fs::{self, File},
    io::{BufWriter, Write},
    path::Path,
};
use thrustify::{
    controller::Controller,
    flight::{fly, idle_drift_px},
    physics::{Body, Command, GRAVITY, JET_COUNT},
    pilot::observe,
    suite::{cases, Split},
};

#[test]
#[ignore = "requires the twelve short diagnostic exports from training/compare.py"]
fn matched_development_flights() {
    let root = env::var("ABLATION_DIR").unwrap();
    for folder in fs::read_dir(root).unwrap() {
        let path = folder.unwrap().path();
        if path.join("network.json").is_file() {
            record_flights(&path);
        }
    }
}

fn record_flights(folder: &Path) {
    let json = fs::read(folder.join("network.json")).unwrap();
    let network: Network = serde_json::from_slice(&json).unwrap();
    network.check_first_commands();

    let mut output = BufWriter::new(File::create(folder.join("flights.jsonl")).unwrap());
    let drift_px = idle_drift_px(network.controller());
    writeln!(output, "{}", serde_json::to_string(&drift_px).unwrap()).unwrap();
    for case in cases(Split::Dev) {
        let flight = fly(case, network.controller());
        writeln!(output, "{}", serde_json::to_string(&flight).unwrap()).unwrap();
    }
    output.flush().unwrap();
}

#[derive(Deserialize)]
struct Network {
    first: Dense,
    second: Dense,
    output: Dense,
    #[serde(rename = "memory")]
    memory_cells: usize,
    #[serde(rename = "informed")]
    sees_hidden_conditions: bool,
    #[serde(rename = "probe")]
    first_commands_in_pytorch: Vec<Command>,
}

impl Network {
    fn check_first_commands(&self) {
        let mut controller = self.controller();
        let mut command = Command::default();
        for expected in &self.first_commands_in_pytorch {
            command = controller.decide(&Body::default(), command);
            for (actual, expected) in command.iter().zip(expected) {
                assert!((actual - expected).abs() < 1e-4);
            }
        }
    }

    fn controller(&self) -> Controller<'_> {
        let mut memory = vec![0.; self.memory_cells];
        Controller::new(60, move |body, last_command| {
            let mut inputs = observe(body.pose(), last_command).to_vec();
            if self.sees_hidden_conditions {
                inputs.extend(hidden_conditions(body));
            }
            let outputs = if memory.is_empty() {
                self.feed_forward(&inputs)
            } else {
                self.recur(&inputs, &mut memory)
            };
            array::from_fn(|jet| (1. + outputs[jet].tanh()) * 0.5)
        })
    }

    fn feed_forward(&self, inputs: &[f32]) -> Vec<f32> {
        let first = tanh(self.first.apply(inputs));
        let second = tanh(self.second.apply(&first));
        self.output.apply(&second)
    }

    fn recur(&self, inputs: &[f32], memory: &mut [f32]) -> Vec<f32> {
        let input = self.first.apply(inputs);
        let recurrent = self.second.apply(memory);
        for (i, cell) in memory.iter_mut().enumerate() {
            let (update, candidate) = (i + self.memory_cells, i + 2 * self.memory_cells);
            let reset = sigmoid(input[i] + recurrent[i]);
            let update = sigmoid(input[update] + recurrent[update]);
            let candidate = (input[candidate] + reset * recurrent[candidate]).tanh();
            *cell = update * *cell + (1. - update) * candidate;
        }
        self.output.apply(memory)
    }
}

fn hidden_conditions(body: &Body) -> Vec<f32> {
    let mut conditions = vec![
        body.gravity / GRAVITY,
        body.mass - 1.,
        body.mass_offset.x,
        body.mass_offset.y,
        body.inertia,
    ];
    conditions.extend((0..JET_COUNT).map(|jet| f32::from(!body.is_broken(jet))));
    conditions
}

#[derive(Deserialize)]
struct Dense {
    weight: Vec<Vec<f32>>,
    bias: Vec<f32>,
}

impl Dense {
    fn apply(&self, inputs: &[f32]) -> Vec<f32> {
        let mut outputs = self.bias.clone();
        for (output, row) in outputs.iter_mut().zip(&self.weight) {
            assert_eq!(row.len(), inputs.len());
            for (weight, input) in row.iter().zip(inputs) {
                *output += weight * input;
            }
        }
        outputs
    }
}

fn tanh(values: Vec<f32>) -> Vec<f32> {
    values.into_iter().map(f32::tanh).collect()
}

fn sigmoid(x: f32) -> f32 {
    1. / (1. + (-x).exp())
}
