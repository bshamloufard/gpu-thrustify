"""The local checkout and the compilers that turn it into results."""

import subprocess
from pathlib import Path


def command_output(*command: str) -> str:
    return subprocess.check_output(command, text=True).strip()


def cargo_build(*targets: str) -> None:
    subprocess.run(["cargo", "build", "--release", "--locked", *targets], check=True)


def is_checkout() -> bool:
    return Path(".git").exists()


def revision() -> str:
    if not is_checkout():
        return "source-archive"
    return command_output("git", "rev-parse", "HEAD")
