"""Fit a nominal inverse dynamics objective on random synthetic states."""

import torch
from thrustify.experiment import RunLog, TrainingConfig, training_parser
from thrustify.objectives import NOMINAL_DECISIONS, nominal_loss
from thrustify.optimizer import ClippingAdam
from thrustify.pilot import Pilot

EXAMPLES = 512


def warm_up(config: TrainingConfig) -> None:
    torch.manual_seed(config.seed)
    torch.set_num_threads(1)
    pilot = Pilot()
    log = RunLog(config.out, config)
    optimizer = ClippingAdam(pilot.parameters(), lr=0.004)
    for update in range(1, config.updates + 1):
        loss = nominal_loss(pilot, EXAMPLES)
        optimizer.minimize(loss)
        if update % 500 == 0 or update == config.updates:
            pilot.export(log.folder / f"{update}.bin", hz=120)
            log.write(
                updates=update,
                examples=update * EXAMPLES,
                decisions=update * EXAMPLES * NOMINAL_DECISIONS,
                loss=loss.item(),
            )
        if update == config.updates * 4 // 5:
            optimizer.set_learning_rate(0.0006)


if __name__ == "__main__":
    parser = training_parser(seed=17, updates=3000)
    warm_up(TrainingConfig(**vars(parser.parse_args())))
