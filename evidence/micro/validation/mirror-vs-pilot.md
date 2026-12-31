# Thrustify · validation v1

Revision `f6c484940d89e58293849e249de31428de953168`

- Incumbent `models/pilot.bin` ran in 1.54 s. Peak 60 s drift 0.0075781546 CSS px (pass).
- Candidate `models/mirror.bin` ran in 8.83 s. Peak 60 s drift 0.06143482 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|128/128|97.1–100.0%|—|2.12 / 2.95|0 (0.0%)|0|0.00|0.007|10.11|0.609|
|throw|candidate|128/128|97.1–100.0%|0 / 0|2.14 / 3.06|0 (0.0%)|0|0.00|0.012|14.75|0.763|
|resize|incumbent|128/128|97.1–100.0%|—|1.91 / 2.86|0 (0.0%)|0|0.00|0.007|0.04|0.383|
|resize|candidate|128/128|97.1–100.0%|0 / 0|1.93 / 2.88|0 (0.0%)|0|0.00|0.012|0.04|0.457|
|gravity|incumbent|128/128|97.1–100.0%|—|1.17 / 1.24|0 (0.0%)|0|0.00|0.007|0.01|0.182|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.18 / 1.49|0 (0.0%)|0|0.00|0.012|0.03|0.430|
|jet|incumbent|128/128|97.1–100.0%|—|1.15 / 1.19|0 (0.0%)|0|0.02|0.018|0.11|0.065|
|jet|candidate|128/128|97.1–100.0%|0 / 0|1.15 / 1.17|0 (0.0%)|0|0.01|0.030|0.09|0.063|
|load|incumbent|128/128|97.1–100.0%|—|1.02 / 1.04|0 (0.0%)|0|0.00|0.006|0.01|0.012|
|load|candidate|128/128|97.1–100.0%|0 / 0|1.01 / 1.07|0 (0.0%)|0|0.01|0.015|0.01|0.014|
|mixed|incumbent|126/128|94.5–99.6%|—|2.04 / 3.39|2 (1.6%)|0|0.02|0.380|30.08|0.406|
|mixed|candidate|127/128|95.7–99.9%|2 / 1|2.00 / 3.45|1 (0.8%)|0|0.02|0.056|27.75|0.440|
