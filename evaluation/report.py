"""Render the same summary that is written to summary.json."""

from .metrics import Summary

TABLE_HEADER = (
    "|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
)


def _controller(role: str, info: dict) -> str:
    gate = "pass" if info["idle_pass"] else "fail"
    return (
        f"- {role} `{info['controller']}` ran in {info['compute_s']:.2f} s. "
        f"Peak 60 s drift {info['peak_idle_px']} CSS px ({gate})."
    )


def _row(family: str, role: str, run: Summary, delta: str = "—") -> str:
    low, high = run.ci
    times = f"{run.median:.2f} / {run.p95:.2f}" if run.wins else "—"
    means = run.means
    return (
        f"|{family}|{role}|{run.wins}/{run.n}|{low:.1f}–{high:.1f}%|{delta}|"
        f"{times}|{run.timeouts} ({run.timeout_rate:.1%})|{run.invalid}|"
        f"{means['angle_deg']:.2f}|{means['drift_px']:.3f}|"
        f"{means['overshoot_px']:.2f}|{means['chatter']:.3f}|"
    )


def report(data: dict) -> str:
    lines = [
        f"# Thrustify · {data['split']} v1",
        "",
        f"Revision `{data['revision']}`",
        "",
        _controller("Incumbent", data["incumbent"]),
        _controller("Candidate", data["candidate"]),
        "",
        (
            "Times show completed holds among successes. Means include failures. "
            "Intervals are descriptive 95% Wilson intervals within each family."
        ),
        "",
        *TABLE_HEADER,
    ]
    for family, pair in data["families"].items():
        delta = f"{pair['gains']} / {pair['regressions']}"
        lines.append(_row(family, "incumbent", Summary(**pair["incumbent"])))
        lines.append(_row(family, "candidate", Summary(**pair["candidate"]), delta))
    if "against_reference" in data:
        lines += ["", "## Candidate holds on reference successes", ""]
        for family, pair in data["against_reference"].items():
            solved = pair["incumbent"]["wins"]
            lines.append(f"- {family} {solved - pair['regressions']}/{solved}")
    return "\n".join(lines) + "\n"
