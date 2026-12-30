# Thrustify · validation v1

Revision `ac161f0cccdd0103a4e1e2b1ae92545856a00b35`

- Incumbent `reference` ran in 0.86 s. Peak 60 s drift 3.7212908e-06 CSS px (pass).
- Candidate `models/pilot.bin` ran in 1.08 s. Peak 60 s drift 0.0075780144 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|125/128|93.3–99.2%|—|2.90 / 4.17|3 (2.3%)|0|0.00|0.128|7.76|0.189|
|throw|candidate|128/128|97.1–100.0%|3 / 0|2.12 / 2.95|0 (0.0%)|0|0.00|0.007|10.11|0.609|
|resize|incumbent|127/128|95.7–99.9%|—|2.73 / 4.40|1 (0.8%)|0|0.00|0.025|0.50|0.075|
|resize|candidate|128/128|97.1–100.0%|1 / 0|1.91 / 2.86|0 (0.0%)|0|0.00|0.007|0.04|0.383|
|gravity|incumbent|128/128|97.1–100.0%|—|1.05 / 1.10|0 (0.0%)|0|0.00|0.000|0.20|0.019|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.17 / 1.24|0 (0.0%)|0|0.00|0.007|0.01|0.182|
|jet|incumbent|128/128|97.1–100.0%|—|1.00 / 1.03|0 (0.0%)|0|0.00|0.000|0.00|0.005|
|jet|candidate|128/128|97.1–100.0%|0 / 0|1.15 / 1.19|0 (0.0%)|0|0.02|0.018|0.11|0.065|
|load|incumbent|128/128|97.1–100.0%|—|1.00 / 1.00|0 (0.0%)|0|0.00|0.000|0.00|0.002|
|load|candidate|128/128|97.1–100.0%|0 / 0|1.02 / 1.04|0 (0.0%)|0|0.00|0.006|0.01|0.012|
|mixed|incumbent|127/128|95.7–99.9%|—|2.42 / 3.96|1 (0.8%)|0|0.00|0.021|0.50|0.052|
|mixed|candidate|126/128|94.5–99.6%|0 / 1|2.04 / 3.39|2 (1.6%)|0|0.02|0.380|30.08|0.406|
