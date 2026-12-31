# Thrustify · validation v1

Revision `f6c484940d89e58293849e249de31428de953168`

- Incumbent `web/tiny.js` ran in 6.46 s. Peak 60 s drift 0.07324399 CSS px (pass).
- Candidate `models/mirror.bin` ran in 8.83 s. Peak 60 s drift 0.06143482 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|114/128|82.5–93.4%|—|2.98 / 4.65|14 (10.9%)|0|15.62|32.757|80.52|1.060|
|throw|candidate|128/128|97.1–100.0%|14 / 0|2.14 / 3.06|0 (0.0%)|0|0.00|0.012|14.75|0.763|
|resize|incumbent|128/128|97.1–100.0%|—|2.48 / 3.62|0 (0.0%)|0|0.40|0.072|39.55|0.929|
|resize|candidate|128/128|97.1–100.0%|0 / 0|1.93 / 2.88|0 (0.0%)|0|0.00|0.012|0.04|0.457|
|gravity|incumbent|128/128|97.1–100.0%|—|1.35 / 1.39|0 (0.0%)|0|0.39|0.071|0.09|0.214|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.18 / 1.49|0 (0.0%)|0|0.00|0.012|0.03|0.430|
|jet|incumbent|112/128|80.7–92.2%|—|1.34 / 1.76|16 (12.5%)|0|0.71|0.501|0.24|0.243|
|jet|candidate|128/128|97.1–100.0%|16 / 0|1.15 / 1.17|0 (0.0%)|0|0.01|0.030|0.09|0.063|
|load|incumbent|116/128|84.3–94.6%|—|1.03 / 1.51|12 (9.4%)|0|0.35|0.090|0.00|0.266|
|load|candidate|128/128|97.1–100.0%|12 / 0|1.01 / 1.07|0 (0.0%)|0|0.01|0.015|0.01|0.014|
|mixed|incumbent|66/128|43.0–60.0%|—|2.98 / 4.81|62 (48.4%)|0|24.51|93.406|122.70|0.893|
|mixed|candidate|127/128|95.7–99.9%|61 / 0|2.00 / 3.45|1 (0.8%)|0|0.02|0.056|27.75|0.440|
