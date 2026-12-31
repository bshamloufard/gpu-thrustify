//! Flies all cases of a split and prints one flight per line. Verifies such lines from stdin.
use std::{
    env,
    error::Error,
    fs,
    io::{self, BufRead, BufWriter, Write},
};
use thrustify::{
    controller::Controller,
    flight::{fly, idle_drift_px, Flight},
    physics::Command,
    pilot::Pilot,
    reference,
    suite::{cases, family_counts, Split},
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> Result<()> {
    let mut args = env::args().skip(1);
    let controller = args.next().ok_or("expected a controller or verify")?;
    if controller == "verify" {
        return verify();
    }
    let split = match args.next().as_deref() {
        Some("dev") => Split::Dev,
        Some("validation") => Split::Validation,
        Some("stress") => Split::Stress,
        Some("factorial") => Split::Factorial,
        Some("final") => {
            let mut key = String::new();
            io::stdin().read_line(&mut key)?;
            Split::Final(key.trim().parse()?)
        }
        _ => return Err("unknown benchmark split".into()),
    };
    match controller.as_str() {
        "--groups" => println!("{}", serde_json::to_string(&family_counts(split))?),
        "off" => fly_suite(split, || Controller::new(120, |_, _| Command::default()))?,
        "reference" => fly_suite(split, || {
            Controller::new(120, |body, _| reference::decide(body))
        })?,
        path => {
            let pilot = Pilot::parse(&fs::read(path)?)?;
            fly_suite(split, || pilot.controller())?;
        }
    }
    Ok(())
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

fn fly_suite<'a>(split: Split, new_controller: impl Fn() -> Controller<'a>) -> Result<()> {
    let mut output = BufWriter::new(io::stdout().lock());
    let drift_px = idle_drift_px(new_controller());
    writeln!(output, "{}", serde_json::to_string(&drift_px)?)?;
    for case in cases(split) {
        let flight = fly(case, new_controller());
        writeln!(output, "{}", serde_json::to_string(&flight)?)?;
    }
    Ok(())
}
