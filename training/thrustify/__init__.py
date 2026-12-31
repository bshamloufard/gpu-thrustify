"""The library behind the commands in training/."""

import sys
from pathlib import Path

# A command started as a file only finds its own folder, not evaluation/.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
