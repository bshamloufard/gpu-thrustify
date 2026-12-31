#!/usr/bin/env bash
# CPU only. Never replace a frozen artifact or an existing experiment.
set -euo pipefail
out=${1:-runs/reproduction}
mkdir -p "$(dirname "$out")"
mkdir "$out"
cargo build --locked --release --lib
python training/warmup.py --out "$out/warm"
python training/refine.py --model "$out/warm/3000.bin" --hz 60 --out "$out/base"
python training/refine.py --model "$out/base/1200.bin" --hz 60 --lr .0004 --broad --updates 720 --out "$out/broad"
python training/refine.py --model "$out/broad/720.bin" --hz 60 --lr .0005 --broad --wall --updates 600 --out "$out/wall"
python training/ppo.py --model "$out/wall/600.bin" --updates 12 --out "$out/incumbent"
python training/refine.py --model "$out/incumbent/12.bin" --hz 60 --lr .0005 --broad --wall --approach --updates 720 --out "$out/approach"
python training/ppo.py --model "$out/approach/720.bin" --updates 12 --out "$out/control"
python evaluate.py --candidate "$out/control/12.bin" --incumbent models/pilot.bin --out "$out/check"
cmp "$out/control/12.bin" models/pilot.bin
