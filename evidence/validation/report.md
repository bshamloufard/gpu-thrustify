# Thrustify · validation v1

Revision `b7e8ace173f4b8652225f1e26e065a57bee1b67f`

- Incumbent `models/incumbent.bin` ran in 1.13 s. Peak 60 s drift 0.0052469154 CSS px (pass).
- Candidate `models/pilot.bin` ran in 1.02 s. Peak 60 s drift 0.0075780144 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|128/128|97.1–100.0%|—|2.15 / 3.03|0 (0.0%)|0|0.00|0.005|36.90|0.700|
|throw|candidate|128/128|97.1–100.0%|0 / 0|2.12 / 2.95|0 (0.0%)|0|0.00|0.007|10.11|0.609|
|resize|incumbent|128/128|97.1–100.0%|—|1.90 / 2.66|0 (0.0%)|0|0.00|0.005|4.08|0.542|
|resize|candidate|128/128|97.1–100.0%|0 / 0|1.91 / 2.86|0 (0.0%)|0|0.00|0.007|0.04|0.383|
|gravity|incumbent|128/128|97.1–100.0%|—|1.14 / 1.20|0 (0.0%)|0|0.01|0.015|0.02|0.202|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.17 / 1.24|0 (0.0%)|0|0.00|0.007|0.01|0.182|
|jet|incumbent|128/128|97.1–100.0%|—|1.18 / 1.25|0 (0.0%)|0|0.02|0.024|0.14|0.064|
|jet|candidate|128/128|97.1–100.0%|0 / 0|1.15 / 1.19|0 (0.0%)|0|0.02|0.018|0.11|0.065|
|load|incumbent|128/128|97.1–100.0%|—|1.02 / 1.05|0 (0.0%)|0|0.01|0.005|0.02|0.011|
|load|candidate|128/128|97.1–100.0%|0 / 0|1.02 / 1.04|0 (0.0%)|0|0.00|0.006|0.01|0.012|
|mixed|incumbent|120/128|88.2–96.8%|—|2.26 / 4.04|8 (6.2%)|0|0.06|8.471|67.34|0.546|
|mixed|candidate|126/128|94.5–99.6%|7 / 1|2.04 / 3.39|2 (1.6%)|0|0.02|0.380|30.08|0.406|
