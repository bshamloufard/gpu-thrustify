# Thrustify · dev v1

Revision `b7e8ace173f4b8652225f1e26e065a57bee1b67f`

- Incumbent `models/incumbent.bin` ran in 0.65 s. Peak 60 s drift 0.0052469154 CSS px (pass).
- Candidate `models/pilot.bin` ran in 0.64 s. Peak 60 s drift 0.0075780144 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|64/64|94.3–100.0%|—|2.08 / 2.96|0 (0.0%)|0|0.00|0.005|35.09|0.687|
|throw|candidate|63/64|91.7–99.7%|0 / 1|2.03 / 2.89|1 (1.6%)|0|0.00|0.008|11.15|0.606|
|resize|incumbent|64/64|94.3–100.0%|—|1.91 / 2.56|0 (0.0%)|0|0.00|0.005|2.29|0.529|
|resize|candidate|64/64|94.3–100.0%|0 / 0|1.95 / 2.82|0 (0.0%)|0|0.00|0.007|0.04|0.403|
|gravity|incumbent|64/64|94.3–100.0%|—|1.17 / 1.20|0 (0.0%)|0|0.01|0.015|0.10|0.200|
|gravity|candidate|64/64|94.3–100.0%|0 / 0|1.15 / 1.24|0 (0.0%)|0|0.00|0.007|0.08|0.179|
|jet|incumbent|64/64|94.3–100.0%|—|1.18 / 1.25|0 (0.0%)|0|0.02|0.024|0.12|0.067|
|jet|candidate|64/64|94.3–100.0%|0 / 0|1.15 / 1.19|0 (0.0%)|0|0.02|0.018|0.09|0.067|
|load|incumbent|64/64|94.3–100.0%|—|1.02 / 1.05|0 (0.0%)|0|0.01|0.005|0.02|0.011|
|load|candidate|64/64|94.3–100.0%|0 / 0|1.02 / 1.04|0 (0.0%)|0|0.00|0.006|0.01|0.012|
|mixed|incumbent|57/64|79.1–94.6%|—|2.81 / 4.03|7 (10.9%)|0|0.09|30.134|110.83|0.784|
|mixed|candidate|62/64|89.3–99.1%|6 / 1|2.57 / 4.22|2 (3.1%)|0|5.58|16.265|44.95|0.646|
|surprise|incumbent|100/100|96.3–100.0%|—|1.36 / 2.00|0 (0.0%)|0|0.02|0.023|5.45|0.243|
|surprise|candidate|100/100|96.3–100.0%|0 / 0|1.33 / 1.90|0 (0.0%)|0|0.02|0.016|3.11|0.214|
|opening|incumbent|30/30|88.6–100.0%|—|1.80 / 2.33|0 (0.0%)|0|0.01|0.012|1.39|0.389|
|opening|candidate|30/30|88.6–100.0%|0 / 0|1.79 / 2.38|0 (0.0%)|0|0.00|0.007|0.08|0.186|
