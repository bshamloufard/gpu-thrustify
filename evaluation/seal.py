"""Open the final suite, but only for the frozen revision and models."""

import hashlib
import json
from pathlib import Path

from .runner import Controller, Suite
from .toolchain import command_output, is_checkout, revision


def open_final_suite(manifest: Path, candidate: Controller, incumbent: Controller) -> Suite:
    if not is_checkout() or command_output("git", "status", "--porcelain"):
        raise ValueError("The final suite requires a clean frozen checkout")
    if candidate.digest is None or incumbent.digest is None:
        raise ValueError("Specify both frozen model files for release evaluation")
    content = manifest.read_bytes()
    seed = read_seed(json.loads(content), revision(), candidate.digest, incumbent.digest)
    return Suite("final", seed, hashlib.sha256(content).hexdigest())


def read_seed(
    manifest: object, revision: str, candidate_sha256: str, incumbent_sha256: str
) -> bytes:
    if (
        not isinstance(manifest, dict)
        or manifest.get("revision") != revision
        or manifest.get("candidate_sha256") != candidate_sha256
        or manifest.get("incumbent_sha256") != incumbent_sha256
    ):
        raise ValueError("Sealed comparison does not match the revision and model hashes")
    seed = manifest.get("seed")
    if type(seed) is not int or not 0 < seed < 2**64:
        raise ValueError("Missing or invalid final seed")
    return str(seed).encode()
