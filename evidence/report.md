# Thrustify · dev v1

Revision `9012ebc60239733cc47663c6465d29c591262c87`

- Incumbent `off` ran in 0.44 s. Peak 60 s drift 405.51587 CSS px (fail).
- Candidate `reference` ran in 0.60 s. Peak 60 s drift 3.7212908e-06 CSS px (pass).

Times show completed holds among successes. Means include failures. Intervals are descriptive 95% Wilson intervals within each family.

|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|throw|incumbent|0/64|0.0–5.7%|—|—|64 (100.0%)|0|92.61|474.284|136.40|0.000|
|throw|candidate|64/64|94.3–100.0%|64 / 0|2.88 / 4.40|0 (0.0%)|0|0.00|0.007|11.21|0.181|
|resize|incumbent|0/64|0.0–5.7%|—|—|64 (100.0%)|0|1.99|465.934|61.21|0.000|
|resize|candidate|64/64|94.3–100.0%|64 / 0|2.81 / 4.22|0 (0.0%)|0|0.00|0.016|0.49|0.073|
|gravity|incumbent|0/64|0.0–5.7%|—|—|64 (100.0%)|0|1.00|361.532|361.53|0.000|
|gravity|candidate|64/64|94.3–100.0%|64 / 0|1.10 / 1.10|0 (0.0%)|0|0.00|0.000|0.21|0.019|
|jet|incumbent|0/64|0.0–5.7%|—|—|64 (100.0%)|0|0.99|361.533|0.00|0.000|
|jet|candidate|64/64|94.3–100.0%|64 / 0|1.00 / 1.03|0 (0.0%)|0|0.00|0.000|0.00|0.005|
|load|incumbent|0/64|0.0–5.7%|—|—|64 (100.0%)|0|1.99|360.302|0.00|0.000|
|load|candidate|64/64|94.3–100.0%|64 / 0|1.00 / 1.00|0 (0.0%)|0|0.00|0.000|0.00|0.001|
|mixed|incumbent|0/64|0.0–5.7%|—|—|64 (100.0%)|0|83.13|438.459|79.69|0.000|
|mixed|candidate|64/64|94.3–100.0%|64 / 0|2.93 / 3.92|0 (0.0%)|0|0.00|0.007|1.42|0.148|
|surprise|incumbent|0/100|0.0–3.7%|—|—|100 (100.0%)|0|7.84|375.881|58.10|0.000|
|surprise|candidate|100/100|96.3–100.0%|100 / 0|1.79 / 2.04|0 (0.0%)|0|0.00|0.000|0.38|0.027|
|opening|incumbent|0/30|0.0–11.4%|—|—|30 (100.0%)|0|1.33|360.204|0.00|0.000|
|opening|candidate|30/30|88.6–100.0%|30 / 0|2.54 / 3.88|0 (0.0%)|0|0.00|0.000|0.45|0.045|
