"""Clipped updates of a policy with memory, on rollouts of the Rust simulator."""

import math
from abc import ABC, abstractmethod
from collections.abc import Iterator
from contextlib import closing
from dataclasses import dataclass

import torch
from torch import Tensor, nn

from .dynamics import JETS
from .native import PRIVILEGED, NativeBatch
from .optimizer import ClippingAdam
from .pilot import OBSERVATIONS, Policy, observe

ROLLOUTS_PER_FLIGHT = 4
EPOCHS = 4
DISCOUNT = 0.997
TRACE_DECAY = 0.95


@dataclass(frozen=True)
class Rollout:
    observations: list[Tensor]
    memories: list[Tensor]
    logits: Tensor
    log_likelihood: Tensor
    rewards: Tensor
    # One more than there are decisions, to value the state after the last one.
    critic_inputs: Tensor


@dataclass(frozen=True)
class UpdateStatistics:
    reward: float
    saturation: float
    clipped: float
    value_loss: float


class Trainer(ABC):
    def __init__(self, policy: Policy, hz: int, *, lr: float, noise: float):
        self.policy = policy
        self.hz = hz
        self.noise_scale = noise
        self.noise_correlation = math.exp(-60 / hz)
        self.optimizer = ClippingAdam(policy.parameters(), lr=lr, max_norm=0.5)
        # Horizons count 120 Hz intervals, so that they do not depend on the cadence.
        self.intervals_per_decision = 120 // hz
        self.decisions_per_rollout = 128 // self.intervals_per_decision
        self.burn_in_decisions = 8 // self.intervals_per_decision

    def fit(
        self, updates: int, worlds: int, scenarios: torch.Generator
    ) -> Iterator[tuple[int, UpdateStatistics]]:
        for start in range(0, updates, ROLLOUTS_PER_FLIGHT):
            with closing(NativeBatch(worlds, self.hz, scenarios)) as batch:
                self.start_flight(worlds)
                for update in range(start, min(start + ROLLOUTS_PER_FLIGHT, updates)):
                    yield update + 1, self.update(self.rollout(batch))

    def start_flight(self, worlds: int) -> None:
        self.memory, self.command = self.policy.initial_state(worlds, self.hz)
        self.burn_in_memory = self.memory
        self.burn_in_observations: list[Tensor] = []

    @torch.no_grad()
    def rollout(self, batch: NativeBatch) -> Rollout:
        worlds = len(batch.pose)
        noise = correlated_noise(self.decisions_per_rollout, worlds, self.noise_correlation)
        observations, memories, logits, rewards, critic_inputs = [], [], [], [], []
        for deviation in noise:
            observation = observe(batch.pose, self.command)
            observations.append(observation)
            memories.append(self.memory)
            critic_inputs.append(torch.cat([observation, batch.privileged], -1))
            mean, self.memory = self.policy(observation, self.memory)
            logits.append(mean + self.noise_scale * deviation)
            last_command, self.command = self.command, self.policy.throttle(logits[-1])
            batch.advance(self.command)
            slew = (self.command - last_command).square().mean(-1)
            rewards.append(-batch.cost - 0.03 * slew / self.intervals_per_decision)
        last_observation = observe(batch.pose, self.command)
        critic_inputs.append(torch.cat([last_observation, batch.privileged], -1))
        return Rollout(
            observations=observations,
            memories=memories,
            logits=torch.stack(logits),
            log_likelihood=log_likelihood(noise, self.noise_correlation),
            rewards=torch.stack(rewards),
            critic_inputs=torch.stack(critic_inputs),
        )

    def update(self, rollout: Rollout) -> UpdateStatistics:
        credit = self.credit(rollout)
        for _ in range(EPOCHS):
            noise = (rollout.logits - self.replay_means(rollout)) / self.noise_scale
            likelihood = log_likelihood(noise, self.noise_correlation)
            ratio = (likelihood - rollout.log_likelihood).exp()
            gain = torch.minimum(ratio * credit, ratio.clamp(0.8, 1.2) * credit)
            value_loss = self.value_loss(rollout)
            self.optimizer.minimize(0.5 * value_loss - gain.mean())
        self.burn_in_memory = rollout.memories[-self.burn_in_decisions]
        self.burn_in_observations = rollout.observations[-self.burn_in_decisions :]
        return UpdateStatistics(
            reward=rollout.rewards.mean().item() / self.intervals_per_decision,
            saturation=(rollout.logits.abs() > 2.65).float().mean().item(),
            clipped=((ratio - 1).abs() > 0.2).float().mean().item(),
            value_loss=value_loss.item(),
        )

    def replay_means(self, rollout: Rollout) -> Tensor:
        """The logits before noise, with a memory rebuilt by the new weights."""
        memory = self.burn_in_memory
        with torch.no_grad():
            for observation in self.burn_in_observations:
                _, memory = self.policy(observation, memory)
        means = []
        for observation in rollout.observations:
            mean, memory = self.policy(observation, memory)
            means.append(mean)
        return torch.stack(means)

    @abstractmethod
    def credit(self, rollout: Rollout) -> Tensor: ...

    def value_loss(self, rollout: Rollout) -> Tensor:
        return torch.zeros(())


class RelativeTrainer(Trainer):
    def credit(self, rollout: Rollout) -> Tensor:
        return group_returns(rollout.rewards, self.intervals_per_decision)


class CriticTrainer(Trainer):
    def __init__(self, policy: Policy, hz: int, *, lr: float, noise: float):
        super().__init__(policy, hz, lr=lr, noise=noise)
        self.critic = nn.Sequential(
            nn.Linear(OBSERVATIONS + PRIVILEGED, 64),
            nn.Tanh(),
            nn.Linear(64, 64),
            nn.Tanh(),
            nn.Linear(64, 1),
        )
        self.optimizer.add_param_group({"params": self.critic.parameters(), "lr": 0.001})

    @torch.no_grad()
    def credit(self, rollout: Rollout) -> Tensor:
        values = self.critic(rollout.critic_inputs).squeeze(-1)
        advantage = advantages(rollout.rewards, values, self.intervals_per_decision)
        self.value_targets = advantage + values[:-1]
        return (advantage - advantage.mean()) / (advantage.std() + 1e-8)

    def value_loss(self, rollout: Rollout) -> Tensor:
        values = self.critic(rollout.critic_inputs[:-1]).squeeze(-1)
        return (values - self.value_targets).square().mean()


def correlated_noise(decisions: int, worlds: int, correlation: float) -> Tensor:
    noise = torch.randn(decisions, worlds, JETS)
    for t in range(1, decisions):
        noise[t].mul_(math.sqrt(1 - correlation**2))
        noise[t].add_(noise[t - 1], alpha=correlation)
    return noise


def log_likelihood(noise: Tensor, correlation: float) -> Tensor:
    """Leaves out the scale and the tanh, which cancel in the ratio of two policies."""
    innovations = (noise[1:] - correlation * noise[:-1]) / math.sqrt(1 - correlation**2)
    errors = torch.cat([noise[:1], innovations])
    return -0.5 * errors.square().sum(-1)


def advantages(rewards: Tensor, values: Tensor, intervals: int) -> Tensor:
    """Generalized advantages. Rollouts end by a time limit, never in a final state."""
    discount, decay = DISCOUNT**intervals, TRACE_DECAY**intervals
    advantage = rewards + discount * values[1:] - values[:-1]
    for t in reversed(range(len(rewards) - 1)):
        advantage[t] += discount * decay * advantage[t + 1]
    return advantage


def group_returns(rewards: Tensor, intervals: int) -> Tensor:
    """Discounted returns, normalized across the worlds at each decision."""
    returns = rewards.clone()
    for t in reversed(range(len(rewards) - 1)):
        returns[t] += DISCOUNT**intervals * returns[t + 1]
    spread = returns.std(1, keepdim=True, correction=0)
    return (returns - returns.mean(1, keepdim=True)) / (spread + 1e-8)
