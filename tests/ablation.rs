//! Offline diagnostic adapter. Only the informed arm receives hidden dynamics.
use serde::Deserialize;
use std::fs;
use std::io::{BufWriter, Write};
use std::path::Path;
use thrustify::{
    flight::{idle, run, Command},
    physics::Body,
    pilot::observe,
    suite::{cases, Split},
};

#[derive(Deserialize)]
struct Dense {
    weight: Vec<Vec<f32>>,
    bias: Vec<f32>,
}

impl Dense {
    fn apply(&self, x: &[f32]) -> Vec<f32> {
        self.weight
            .iter()
            .zip(&self.bias)
            .map(|(row, bias)| {
                assert_eq!(row.len(), x.len());
                row.iter().zip(x).fold(*bias, |sum, (a, b)| sum + a * b)
            })
            .collect()
    }
}

#[derive(Deserialize)]
struct Network {
    first: Dense,
    second: Dense,
    output: Dense,
    memory: usize,
    informed: bool,
    probe: Vec<Command>,
}

fn gate(x: f32) -> f32 {
    1. / (1. + (-x).exp())
}

impl Network {
    fn policy(&self) -> impl FnMut(&Body, Command) -> Command + '_ {
        let mut hidden = vec![0.; self.memory];
        move |body, previous| {
            let mut x = observe(body.pose(), previous).to_vec();
            if self.informed {
                x.extend([
                    body.gravity / 5.,
                    body.mass - 1.,
                    body.q.x,
                    body.q.y,
                    body.inertia,
                ]);
                for i in 0..8 {
                    x.push(if body.broken & (1 << i) == 0 { 1. } else { 0. });
                }
            }
            let a = self.first.apply(&x);
            let out = if self.memory == 0 {
                let first: Vec<_> = a.into_iter().map(f32::tanh).collect();
                let second: Vec<_> = self
                    .second
                    .apply(&first)
                    .into_iter()
                    .map(f32::tanh)
                    .collect();
                self.output.apply(&second)
            } else {
                let b = self.second.apply(&hidden);
                let n = self.memory;
                for (i, h) in hidden.iter_mut().enumerate() {
                    let reset = gate(a[i] + b[i]);
                    let z = gate(a[n + i] + b[n + i]);
                    let candidate = (a[2 * n + i] + reset * b[2 * n + i]).tanh();
                    *h = z * *h + (1. - z) * candidate;
                }
                self.output.apply(&hidden)
            };
            std::array::from_fn(|i| (1. + out[i].tanh()) * 0.5)
        }
    }

    fn check_export(&self) {
        let mut request = self.policy();
        let mut prior = [0.; 8];
        for expected in &self.probe {
            prior = request(&Body::default(), prior);
            for (actual, target) in prior.iter().zip(expected) {
                assert!((actual - target).abs() < 1e-4);
            }
        }
    }
}

fn measure(path: &Path) {
    let model: Network =
        serde_json::from_slice(&fs::read(path.join("network.json")).unwrap()).unwrap();
    model.check_export();
    let mut output = BufWriter::new(fs::File::create(path.join("flights.jsonl")).unwrap());
    let peak = idle(60, model.policy(), [0.; 8]);
    writeln!(output, "{}", serde_json::to_string(&peak).unwrap()).unwrap();
    for case in cases(Split::Dev) {
        let flight = run(case, 60, model.policy(), [0.; 8]);
        serde_json::to_writer(&mut output, &flight).unwrap();
        writeln!(output).unwrap();
    }
    output.flush().unwrap();
}

#[test]
#[ignore = "requires the twelve short diagnostic exports from training/compare.py"]
fn matched_development_flights() {
    let root = std::env::var("ABLATION_DIR").unwrap();
    for folder in fs::read_dir(root).unwrap() {
        let path = folder.unwrap().path();
        if path.join("network.json").is_file() {
            measure(&path);
        }
    }
}
