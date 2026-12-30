use std::{
    env,
    io::{self, BufRead, Write},
};
use thrustify::{
    flight::{self, Command, Flight},
    physics::Body,
    pilot::{observe, Pilot},
    reference,
    suite::{cases, groups, Split},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

enum Controller {
    Off,
    Reference,
    Learned(Box<Pilot>),
}

impl Controller {
    fn fresh(&self) -> impl FnMut(&Body, Command) -> Command + '_ {
        let mut memory = match self {
            Self::Learned(model) => model.initial,
            _ => [0.; 32],
        };
        move |body, previous| match self {
            Self::Off => [0.; 8],
            Self::Reference => reference::request(body),
            Self::Learned(model) => model.request(&observe(body.pose(), previous), &mut memory),
        }
    }

    fn evaluate(&self, split: Split, mut output: impl Write) -> Result<()> {
        let (hz, prior) = match self {
            Self::Learned(model) => (model.hz, model.prior),
            _ => (120, [0.; 8]),
        };
        let drift = flight::idle(hz, self.fresh(), prior);
        writeln!(output, "{}", serde_json::to_string(&drift)?)?;
        for case in cases(split) {
            let record = flight::run(case, hz, self.fresh(), prior);
            serde_json::to_writer(&mut output, &record)?;
            writeln!(output)?;
        }
        Ok(())
    }
}

fn verify() -> Result<()> {
    for line in io::stdin().lock().lines() {
        let flight: Flight = serde_json::from_str(&line?)?;
        if !flight.verify() {
            return Err("invalid replay".into());
        }
        println!("{}", serde_json::to_string(&flight.outcome)?);
    }
    Ok(())
}

fn main() -> Result<()> {
    let mut args = env::args().skip(1);
    let name = args.next().ok_or("expected a controller or verify")?;
    if name == "verify" {
        return verify();
    }
    let split = match args.next().as_deref() {
        Some("dev") => Split::Dev,
        Some("validation") => Split::Validation,
        Some("stress") => Split::Stress,
        Some("factorial") => Split::Factorial,
        Some("final") => {
            let mut seed = String::new();
            io::stdin().read_line(&mut seed)?;
            Split::Final(seed.trim().parse()?)
        }
        _ => return Err("unknown benchmark split".into()),
    };
    let controller = match name.as_str() {
        "--groups" => {
            println!("{}", serde_json::to_string(&groups(split))?);
            return Ok(());
        }
        "off" => Controller::Off,
        "reference" => Controller::Reference,
        path => Controller::Learned(Box::new(Pilot::parse(&std::fs::read(path)?)?)),
    };
    controller.evaluate(split, io::BufWriter::new(io::stdout().lock()))
}
