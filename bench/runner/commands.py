import os
import subprocess
from pathlib import Path


def run(*command: str | Path, cwd: Path | None = None, **environment: str) -> None:
    subprocess.run(command, cwd=cwd, env=os.environ | environment, check=True)


def output(*command: str) -> str:
    return subprocess.check_output(command, text=True).strip()
