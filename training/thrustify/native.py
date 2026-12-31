"""The Rust simulator, walls included, stepped for many worlds at once."""

import ctypes
import sys
from collections.abc import Callable
from functools import cache, partial
from pathlib import Path

import torch
from torch import Tensor

from .dynamics import JETS, PHYSICS_HZ

PRIVILEGED = 16
LIBRARY_NAMES = {"darwin": "libthrustify.dylib", "win32": "thrustify.dll"}


class NativeBatch:
    def __init__(self, count: int, hz: int, generator: torch.Generator):
        self.library = load_library()
        self.steps_per_decision = PHYSICS_HZ // hz
        # Rust refreshes one Sample row per world in place. The attributes are views.
        columns = (6, PRIVILEGED, 1)
        self.samples = torch.zeros(count, sum(columns))
        self.pose, self.privileged, cost = self.samples.split(columns, dim=1)
        self.cost = cost.squeeze(-1)
        releases = sample_releases(count, generator)
        self.handle = self.library.batch_create(count, releases.data_ptr(), self.samples.data_ptr())

    def advance(self, command: Tensor) -> None:
        if (
            command.shape != (len(self.samples), JETS)
            or command.dtype != torch.float32
            or not command.is_contiguous()
        ):
            raise ValueError("expected eight contiguous float32 requests per world")
        self.library.batch_advance(
            self.handle, self.steps_per_decision, command.data_ptr(), self.samples.data_ptr()
        )

    def close(self) -> None:
        self.library.batch_free(self.handle)


@cache
def load_library() -> ctypes.CDLL:
    root = Path(__file__).resolve().parents[2]
    name = LIBRARY_NAMES.get(sys.platform, "libthrustify.so")
    library = ctypes.CDLL(str(root / "target/release" / name))
    pointer = ctypes.c_void_p
    library.batch_create.argtypes = [ctypes.c_size_t, pointer, pointer]
    library.batch_create.restype = pointer
    library.batch_advance.argtypes = [pointer, ctypes.c_uint32, pointer, pointer]
    library.batch_advance.restype = None
    library.batch_free.argtypes = [pointer]
    library.batch_free.restype = None
    return library


def sample_releases(count: int, generator: torch.Generator) -> Tensor:
    """One row per world, in the column order that src/batch.rs reads."""
    uniform = partial(torch.rand, count, generator=generator)
    launches = sample_launches(uniform)
    disturbances = sample_disturbances(uniform)
    return torch.column_stack([*launches, *disturbances]).float()


def sample_launches(uniform: Callable[..., Tensor]) -> tuple[Tensor, Tensor]:
    half_viewport = torch.tensor([1.15, 1.15]) + uniform(2) * torch.tensor([6.0, 3.0])
    spread = uniform() ** 3
    position = (half_viewport - 0.55) * (uniform(2) * 2 - 1) * spread[:, None]
    direction = uniform() * (2 * torch.pi)
    velocity = torch.stack([direction.cos(), direction.sin()], 1)
    velocity *= (6 * spread * uniform())[:, None]
    angle = (2 * uniform() - 1) * torch.pi * spread
    spin = (2 * uniform() - 1) * 4 * torch.pi * spread
    pose = torch.column_stack([position, velocity, angle, spin])
    floor = slice(len(pose) // 8)
    pose[floor] = 0
    pose[floor, 1] = 0.22 - half_viewport[floor, 1]
    return pose, half_viewport


def sample_disturbances(uniform: Callable[..., Tensor]) -> tuple[Tensor, ...]:
    gravity = torch.where(uniform() < 0.3, 5.0, -5.0)
    load = 0.25 * uniform()
    load_x, load_y = (uniform() - 0.5).sign() / 2, (uniform() - 0.5) / 3
    # Between the event times of the validation and final suites.
    event_tick = (192 + 64 * uniform()).floor()
    damage_mask = 2 ** (JETS * uniform()).long()
    flips_gravity = uniform() < 0.25
    count = len(gravity)
    gravity[: count // 4] = -5
    load[: count // 4] = 0
    flips_gravity[: count // 4] = False
    damage_mask[: count // 3] = 0
    return gravity, load, load_x, load_y, event_tick, damage_mask, flips_gravity
