# Thrustify · validation v1

Revision `daa8966dd31ce869663190ec067bda4f26337e29`

- Incumbent `runs/ppo120/8.bin` ran in 2.13 s. Peak 60 s drift 0.009164587 CSS px (pass).
- Candidate `runs/ppo60/8.bin` ran in 1.05 s. Peak 60 s drift 0.006563538 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|117/128|85.3–95.1%|—|2.38 / 3.75|11 (8.6%)|0|13.99|34.287|53.65|0.937|
|throw|candidate|119/128|87.2–96.3%|2 / 0|2.32 / 3.47|9 (7.0%)|0|11.19|25.658|38.35|0.817|
|resize|incumbent|128/128|97.1–100.0%|—|2.01 / 3.15|0 (0.0%)|0|0.01|0.009|30.38|0.679|
|resize|candidate|128/128|97.1–100.0%|0 / 0|1.92 / 2.98|0 (0.0%)|0|0.01|0.006|15.20|0.611|
|gravity|incumbent|128/128|97.1–100.0%|—|1.10 / 1.12|0 (0.0%)|0|0.02|0.033|0.03|0.200|
|gravity|candidate|128/128|97.1–100.0%|0 / 0|1.20 / 1.24|0 (0.0%)|0|0.01|0.033|0.04|0.292|
|jet|incumbent|128/128|97.1–100.0%|—|1.12 / 1.18|0 (0.0%)|0|0.01|0.028|0.06|0.072|
|jet|candidate|128/128|97.1–100.0%|0 / 0|1.15 / 1.20|0 (0.0%)|0|0.01|0.027|0.10|0.070|
|load|incumbent|128/128|97.1–100.0%|—|1.01 / 1.04|0 (0.0%)|0|0.01|0.012|0.01|0.014|
|load|candidate|128/128|97.1–100.0%|0 / 0|1.02 / 1.05|0 (0.0%)|0|0.01|0.009|0.02|0.015|
|mixed|incumbent|113/128|81.6–92.8%|—|2.36 / 4.48|15 (11.7%)|0|11.30|46.155|110.01|0.669|
|mixed|candidate|117/128|85.3–95.1%|8 / 4|2.33 / 4.18|11 (8.6%)|0|8.17|29.731|83.80|0.568|
