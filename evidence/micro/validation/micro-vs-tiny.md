# Thrustify · validation v1

Revision `f6c484940d89e58293849e249de31428de953168`

- Incumbent `web/tiny.js` ran in 6.46 s. Peak 60 s drift 0.07324399 CSS px (pass).
- Candidate `models/micro.mjs` ran in 3.49 s. Peak 60 s drift 0.07858986 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|114/128|82.5–93.4%|—|2.98 / 4.65|14 (10.9%)|0|15.62|32.757|80.52|1.060|
|throw|candidate|128/128|97.1–100.0%|14 / 0|2.38 / 3.62|0 (0.0%)|0|0.00|0.064|21.64|0.590|
|resize|incumbent|128/128|97.1–100.0%|—|2.48 / 3.62|0 (0.0%)|0|0.40|0.072|39.55|0.929|
|resize|candidate|128/128|97.1–100.0%|0 / 0|2.14 / 3.19|0 (0.0%)|0|0.00|0.064|0.02|0.321|
|gravity|incumbent|128/128|97.1–100.0%|—|1.35 / 1.39|0 (0.0%)|0|0.39|0.071|0.09|0.214|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.10 / 1.12|0 (0.0%)|0|0.00|0.105|0.12|0.134|
|jet|incumbent|112/128|80.7–92.2%|—|1.34 / 1.76|16 (12.5%)|0|0.71|0.501|0.24|0.243|
|jet|candidate|128/128|97.1–100.0%|16 / 0|1.18 / 1.27|0 (0.0%)|0|0.04|0.105|0.05|0.093|
|load|incumbent|116/128|84.3–94.6%|—|1.03 / 1.51|12 (9.4%)|0|0.35|0.090|0.00|0.266|
|load|candidate|128/128|97.1–100.0%|12 / 0|1.01 / 1.09|0 (0.0%)|0|0.01|0.074|0.00|0.023|
|mixed|incumbent|66/128|43.0–60.0%|—|2.98 / 4.81|62 (48.4%)|0|24.51|93.406|122.70|0.893|
|mixed|candidate|125/128|93.3–99.2%|60 / 1|2.31 / 4.19|3 (2.3%)|0|0.07|1.502|27.96|0.436|
