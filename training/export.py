"""Re-export identical weights with the actor's own free-hover memory."""

from argparse import ArgumentParser

from pilot import Pilot

if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint")
    parser.add_argument("output")
    args = parser.parse_args()
    policy, hz = Pilot.load(args.checkpoint)
    policy.export(args.output, hz)
