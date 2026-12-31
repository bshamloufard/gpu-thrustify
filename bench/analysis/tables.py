import csv
from pathlib import Path
from typing import Self

from .distribution import Distribution


class Row:
    def to_json(self) -> dict:
        """Dictionary fields become one column per key."""
        columns = {}
        for name, value in vars(self).items():
            columns |= value if isinstance(value, dict) else {name: value}
        return columns

    @classmethod
    def parse(cls, record: dict) -> Self:
        columns = {
            name: Distribution(**value) if isinstance(value, dict) else value
            for name, value in record.items()
        }
        return cls(**columns)


def to_json(value: Row | Distribution) -> dict:
    return value.to_json()


def write_csv(file: Path, rows: list[Row]) -> None:
    if not rows:
        return
    lines = [flatten(row) for row in rows]
    columns = list(dict.fromkeys(column for line in lines for column in line))
    with file.open("w", newline="") as output:
        writer = csv.DictWriter(output, columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(lines)


def flatten(row: Row) -> dict:
    line = {}
    for name, value in row.to_json().items():
        if not isinstance(value, Distribution):
            line[name] = value
            continue
        numbers = value.to_json()
        if "ci95" in numbers:
            numbers["lower95"], numbers["upper95"] = numbers.pop("ci95")
        line |= {f"{name}_{part}": number for part, number in numbers.items()}
    return line
