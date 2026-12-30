"""Unprivileged whole-chip measurements via a pinned Homebrew bottle."""

from __future__ import annotations

import hashlib
import json
import subprocess as sp
import tarfile
import threading
import time
from pathlib import Path

BOTTLE = "170195aa9ee2a453ef1087ba5fa551477955085577eb2146819e4fb288beb59d"
BIN = Path("runs/macmon/0.13.0/bin/macmon")


def setup():
    if BIN.is_file():
        return
    tgz = Path("runs/macmon.tar.gz")
    tgz.parent.mkdir(exist_ok=True)
    url = "https://ghcr.io/v2/homebrew/core/macmon/blobs/sha256:" + BOTTLE
    sp.run(["curl", "-fsSL", "-H", "Authorization: Bearer QQ==", url, "-o", tgz], check=True)
    if hashlib.sha256(tgz.read_bytes()).hexdigest() != BOTTLE:
        raise ValueError("Unexpected macmon 0.13.0 bottle")
    with tarfile.open(tgz) as archive:
        archive.extract(str(BIN.relative_to("runs")), path="runs", filter="data")


def sample(path: Path, stop: threading.Event):
    keys = (
        "chip_power",
        "cpu_power",
        "gpu_power",
        "ram_power",
        "gpu_active_ratio",
        "cpu_active_ratio",
        "sys_power",
    )
    with sp.Popen([BIN, "pipe", "-i", "400"], text=True, stdout=sp.PIPE) as proc:
        try:
            for line in proc.stdout:
                if stop.is_set():
                    break
                data = json.loads(line)
                out = {k: data.get(k) for k in keys}
                out["t"] = time.time()
                with path.open("a") as f:
                    print(json.dumps(out), file=f)
        finally:
            proc.terminate()
