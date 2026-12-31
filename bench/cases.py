from dataclasses import dataclass

SEED = 4891

BROWSERS = {"chrome": "Google Chrome", "safari": "Safari"}

WEB_BACKENDS = {"wasm": "Wasm", "simd": "SIMD", "gpu": "GPU", "gpu-pair": "GPU+"}

BUTTON_COUNTS = [2**power for power in range(13)]


@dataclass(frozen=True, order=True)
class Workload:
    kind: int
    name: str
    decisions: int
    physics_steps: int
    simulated_seconds: float
    is_trial: bool = False


INFERENCE = Workload(0, "inference", 1, 0, 0)
PHYSICS = Workload(1, "physics", 0, 1, 0)
COMBINED = Workload(2, "combined", 1, 4, 1 / 60)
SWEEP = Workload(3, "sweep", 300, 1200, 5, is_trial=True)
VERIFICATION = Workload(4, "verification", 300, 1200, 5, is_trial=True)

OPERATIONS = [INFERENCE, PHYSICS, COMBINED]
WORKLOADS = [*OPERATIONS, SWEEP, VERIFICATION]
