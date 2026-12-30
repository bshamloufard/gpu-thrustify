"""Clipped recurrent policy updates with a training-only critic or group returns."""

import math
import time
from contextlib import closing
from dataclasses import dataclass

import torch
from batch import PRIVILEGED, Batch
from experiment import Record, positive_float, positive_int, training_parser
from pilot import JETS, OBSERVATIONS, PHYSICS_HZ, Pilot, Policy, observe
from torch import nn


def log_prob(residual, rho):
    # Conditional Gaussian likelihood of a latent action sequence. The fixed
    # scale, normalizer and tanh transform cancel in the PPO ratio.
    scale = math.sqrt(1 - rho**2)
    innovations = (residual[1:] - rho * residual[:-1]) / scale
    errors = torch.cat([residual[:1], innovations])
    return -0.5 * errors.square().sum(-1)


def advantages(reward, values, rate):
    # Every rollout cutoff is a time limit. No absorbing terminal states.
    gamma, decay = 0.997**rate, 0.95**rate
    delta = reward + gamma * values[1:] - values[:-1]
    for t in reversed(range(len(reward) - 1)):
        delta[t] += gamma * decay * delta[t + 1]
    return delta


def group_returns(reward, rate):
    """Normalize discounted returns across parallel worlds at each decision."""
    returns = reward.clone()
    for t in reversed(range(len(reward) - 1)):
        returns[t] += 0.997**rate * returns[t + 1]
    return (returns - returns.mean(1, keepdim=True)) / (
        returns.std(1, keepdim=True, correction=0) + 1e-8
    )


@dataclass
class Rollout:
    observations: list[torch.Tensor]
    privileged: torch.Tensor | None
    actions: torch.Tensor
    old_logp: torch.Tensor
    reward: torch.Tensor
    returns: torch.Tensor | None
    weights: torch.Tensor
    next_initial: torch.Tensor


class Trainer:
    def __init__(
        self, actor: Policy, hz: int, *, lr: float, noise: float, relative=False
    ):
        self.actor = actor
        self.hz = hz
        params = [{"params": actor.parameters(), "lr": lr}]
        self.critic = None
        if not relative:
            self.critic = nn.Sequential(
                nn.Linear(OBSERVATIONS + PRIVILEGED, 64),
                nn.Tanh(),
                nn.Linear(64, 64),
                nn.Tanh(),
                nn.Linear(64, 1),
            )
            params.append({"params": self.critic.parameters(), "lr": 0.001})
        self.optimizer = torch.optim.Adam(params)
        self.rate = 120 // self.hz
        self.length = 128 // self.rate
        self.prefix = 8 // self.rate
        self.noise = noise
        self.rho = math.exp(-60 / self.hz)

    def fit(self, updates: int, worlds: int, scenarios: torch.Generator):
        for start in range(0, updates, 4):
            with closing(Batch(worlds, self.hz, scenarios)) as batch:
                self.reset(worlds)
                for step in range(start, min(start + 4, updates)):
                    yield step + 1, self.update(self.rollout(batch))

    def reset(self, n):
        self.memory, self.command = self.actor.initial_state(n, self.hz)
        self.warmup = []
        self.initial = self.memory

    @torch.no_grad()
    def rollout(self, worlds: Batch) -> Rollout:
        inputs, features, actions, rewards = [], [], [], []
        noise = torch.randn(self.length, len(worlds.pose), JETS)
        for t in range(self.length):
            if t == self.length - self.prefix:
                next_initial = self.memory
            x = observe(worlds.pose, self.command)
            inputs.append(x)
            if self.critic is not None:
                features.append(torch.cat([x, worlds.privileged], dim=-1))
            mean, self.memory = self.actor(x, self.memory)
            if t:
                noise[t].mul_(math.sqrt(1 - self.rho**2)).add_(
                    noise[t - 1], alpha=self.rho
                )
            latent = mean + self.noise * noise[t]
            actions.append(latent)
            previous = self.command
            self.command = self.actor.throttle(latent)
            worlds.advance(self.command)
            slew = (self.command - previous).square().mean(-1)
            rewards.append(-worlds.cost - 0.03 * slew / self.rate)
        reward = torch.stack(rewards)
        if self.critic is None:
            weights = group_returns(reward, self.rate)
            returns = privileged = None
        else:
            last = observe(worlds.pose, self.command)
            features.append(torch.cat([last, worlds.privileged], dim=-1))
            frames = torch.stack(features)
            privileged = frames[:-1]
            values = self.critic(frames).squeeze(-1)
            advantage = advantages(reward, values, self.rate)
            weights = (advantage - advantage.mean()) / (advantage.std() + 1e-8)
            returns = advantage + values[:-1]
        return Rollout(
            observations=inputs,
            privileged=privileged,
            actions=torch.stack(actions),
            old_logp=log_prob(noise, self.rho),
            reward=reward,
            returns=returns,
            weights=weights,
            next_initial=next_initial,
        )

    def replay_means(self, observations: list[torch.Tensor]) -> torch.Tensor:
        memory = self.initial
        with torch.no_grad():
            for x in self.warmup:
                _, memory = self.actor(x, memory)
        means = []
        for x in observations:
            mean, memory = self.actor(x, memory)
            means.append(mean)
        return torch.stack(means)

    def update(self, rollout: Rollout):
        for _ in range(4):
            means = self.replay_means(rollout.observations)
            residual = (rollout.actions - means) / self.noise
            ratio = (log_prob(residual, self.rho) - rollout.old_logp).exp()
            gain = torch.minimum(
                ratio * rollout.weights, ratio.clamp(0.8, 1.2) * rollout.weights
            )
            value_loss = rollout.reward.new_zeros(())
            if self.critic is not None:
                predicted = self.critic(rollout.privileged).squeeze(-1)
                value_loss = (predicted - rollout.returns).square().mean()
            self.optimizer.zero_grad()
            (0.5 * value_loss - gain.mean()).backward()
            for group in self.optimizer.param_groups:
                nn.utils.clip_grad_norm_(group["params"], 0.5, error_if_nonfinite=True)
            self.optimizer.step()
        self.initial = rollout.next_initial
        self.warmup = rollout.observations[-self.prefix :]
        return {
            "reward": rollout.reward.mean().item() / self.rate,
            "saturation": (rollout.actions.abs() > 2.65).float().mean().item(),
            "clipped": ((ratio - 1).abs() > 0.2).float().mean().item(),
            "value_loss": value_loss.item(),
        }


def main(args):
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    scenarios = torch.Generator().manual_seed(args.seed + 1)
    record = Record(args.out, args)
    actor, hz = Pilot.load(args.model)
    trainer = Trainer(actor, hz, lr=args.lr, noise=args.noise)
    start = time.perf_counter()
    for update, metrics in trainer.fit(args.updates, args.worlds, scenarios):
        actor.export(record.path / f"{update}.bin", hz)
        decisions = update * trainer.length * args.worlds
        record.write(
            update=update,
            hz=hz,
            decisions=decisions,
            steps=decisions * (PHYSICS_HZ // hz),
            decisions_per_second=decisions / (time.perf_counter() - start),
            **metrics,
        )


if __name__ == "__main__":
    p = training_parser(seed=23, updates=8)
    p.add_argument("--model", required=True)
    p.add_argument("--worlds", type=positive_int, default=512)
    p.add_argument("--lr", type=positive_float, default=3e-5)
    p.add_argument("--noise", type=positive_float, default=0.04)
    main(p.parse_args())
