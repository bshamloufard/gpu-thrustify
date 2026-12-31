# Thrustify · validation v1

Revision `f6c484940d89e58293849e249de31428de953168`

- Incumbent `models/pilot.bin` ran in 1.54 s. Peak 60 s drift 0.0075781546 CSS px (pass).
- Candidate `models/micro.mjs` ran in 3.49 s. Peak 60 s drift 0.07858986 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|128/128|97.1–100.0%|—|2.12 / 2.95|0 (0.0%)|0|0.00|0.007|10.11|0.609|
|throw|candidate|128/128|97.1–100.0%|0 / 0|2.38 / 3.62|0 (0.0%)|0|0.00|0.064|21.64|0.590|
|resize|incumbent|128/128|97.1–100.0%|—|1.91 / 2.86|0 (0.0%)|0|0.00|0.007|0.04|0.383|
|resize|candidate|128/128|97.1–100.0%|0 / 0|2.14 / 3.19|0 (0.0%)|0|0.00|0.064|0.02|0.321|
|gravity|incumbent|128/128|97.1–100.0%|—|1.17 / 1.24|0 (0.0%)|0|0.00|0.007|0.01|0.182|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.10 / 1.12|0 (0.0%)|0|0.00|0.105|0.12|0.134|
|jet|incumbent|128/128|97.1–100.0%|—|1.15 / 1.19|0 (0.0%)|0|0.02|0.018|0.11|0.065|
|jet|candidate|128/128|97.1–100.0%|0 / 0|1.18 / 1.27|0 (0.0%)|0|0.04|0.105|0.05|0.093|
|load|incumbent|128/128|97.1–100.0%|—|1.02 / 1.04|0 (0.0%)|0|0.00|0.006|0.01|0.012|
|load|candidate|128/128|97.1–100.0%|0 / 0|1.01 / 1.09|0 (0.0%)|0|0.01|0.074|0.00|0.023|
|mixed|incumbent|126/128|94.5–99.6%|—|2.04 / 3.39|2 (1.6%)|0|0.02|0.380|30.08|0.406|
|mixed|candidate|125/128|93.3–99.2%|2 / 3|2.31 / 4.19|3 (2.3%)|0|0.07|1.502|27.96|0.436|
