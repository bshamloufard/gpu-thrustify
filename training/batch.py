"""Native scalar physics, shared across a batch of independent training worlds."""

import ctypes as ct
import sys
from functools import cache
from pathlib import Path

import torch
from pilot import CONTROL_RATES, JETS, PHYSICS_HZ

PRIVILEGED = 16

LIBRARY = {"darwin": "libthrustify.dylib", "win32": "thrustify.dll"}.get(
    sys.platform, "libthrustify.so"
)


@cache
def load_native():
    native = ct.CDLL(
        str(Path(__file__).resolve().parents[1] / "target/release" / LIBRARY)
    )
    ptr = ct.c_void_p
    native.batch_create.argtypes = [ct.c_size_t, ptr, ptr]
    native.batch_create.restype = ptr
    native.batch_advance.argtypes = [ptr, ct.c_uint32, ptr, ptr]
    native.batch_advance.restype = None
    native.batch_free.argtypes = [ptr]
    native.batch_free.restype = None
    return native


def releases(n, rng):
    def uniform(*shape):
        return torch.rand(n, *shape, generator=rng)

    # Continuous viewports and legal releases, including some floor launches.
    half = torch.tensor([1.15, 1.15]) + uniform(2) * torch.tensor([6.0, 3.0])
    scale = uniform() ** 3
    position = (half - 0.55) * (uniform(2) * 2 - 1) * scale[:, None]
    direction = uniform() * (2 * torch.pi)
    velocity = torch.stack([direction.cos(), direction.sin()], 1)
    velocity *= (6 * scale * uniform())[:, None]
    angle = (2 * uniform() - 1) * torch.pi * scale
    spin = (2 * uniform() - 1) * 4 * torch.pi * scale
    gravity = torch.where(uniform() < 0.3, 5.0, -5.0)
    mass = 0.25 * uniform()
    x, y = (uniform() - 0.5).sign() / 2, (uniform() - 0.5) / 3
    # Exclude the validation and final timing bands.
    change = (192 + 64 * uniform()).floor()
    damage = 2 ** (JETS * uniform()).long()
    flip = uniform() < 0.25
    nominal = n // 4
    gravity[:nominal] = -5
    mass[:nominal] = 0
    damage[: n // 3] = 0
    flip[:nominal] = False
    floor = slice(0, n // 8)
    position[floor, 0] = 0
    position[floor, 1] = 0.22 - half[floor, 1]
    angle[floor] = spin[floor] = 0
    velocity[floor] = 0
    return (
        torch.stack(
            [
                *position.T,
                *velocity.T,
                angle,
                spin,
                *half.T,
                gravity,
                mass,
                x,
                y,
                change,
                damage,
                flip,
            ],
            dim=1,
        )
        .float()
        .contiguous()
    )


class Batch:
    def __init__(self, n: int, hz: int, rng: torch.Generator):
        if n <= 0 or hz not in CONTROL_RATES:
            raise ValueError("expected a positive world count and supported cadence")
        self.native = load_native()
        initial = releases(n, rng)
        if initial.shape != (n, 15) or initial.device.type != "cpu":
            raise ValueError("expected 15 release fields per CPU world")
        self.steps = PHYSICS_HZ // hz
        # Views on the Rust Sample row, refreshed in place at each advance.
        fields = (6, PRIVILEGED, 1)
        self.state = torch.zeros(n, sum(fields), dtype=torch.float32, device="cpu")
        self.pose, self.privileged, cost = self.state.split(fields, dim=1)
        self.cost = cost.squeeze(-1)
        self.handle = self.native.batch_create(
            n, initial.data_ptr(), self.state.data_ptr()
        )

    def advance(self, command):
        if self.handle is None:
            raise RuntimeError("batch already closed")
        if (
            command.shape != (len(self.state), JETS)
            or not command.is_contiguous()
            or command.dtype != torch.float32
            or command.device.type != "cpu"
        ):
            raise ValueError("expected eight contiguous CPU float32 requests per world")
        self.native.batch_advance(
            self.handle, self.steps, command.data_ptr(), self.state.data_ptr()
        )

    def close(self):
        if self.handle is not None:
            self.native.batch_free(self.handle)
            self.handle = None
