# Measured workload winners

Cells show the lowest browser median in microseconds for the entire group, followed by the backend. GPU+ uses packed FP32 weights and fused physics. ARM64 is included separately in [the comparison CSV](fastest.csv).

## Chrome with batched execution

| Buttons | Inference | Physics | Combined |
|---:|---:|---:|---:|
| 1 | 1.545 SIMD | 0.645 Wasm | 1.521 SIMD |
| 2 | 3.225 SIMD | 1.299 Wasm | 3.035 SIMD |
| 4 | 6.506 SIMD | 2.901 SIMD | 6.023 SIMD |
| 8 | 11.289 GPU | 5.471 SIMD | 12.310 SIMD |
| 16 | 10.518 GPU | 10.513 SIMD | 22.520 GPU+ |
| 32 | 11.797 GPU | 17.439 GPU+ | 31.152 GPU+ |
| 64 | 15.898 GPU+ | 18.455 GPU+ | 28.477 GPU+ |
| 128 | 28.359 GPU+ | 19.351 GPU | 31.016 GPU+ |
| 256 | 29.062 GPU+ | 21.172 GPU+ | 57.031 GPU+ |
| 512 | 45.313 GPU+ | 19.336 GPU+ | 84.062 GPU+ |
| 1024 | 95.000 GPU+ | 21.875 GPU+ | 150.625 GPU+ |
| 2048 | 210.000 GPU+ | 23.438 GPU+ | 212.500 GPU+ |
| 4096 | 313.750 GPU+ | 48.594 GPU | 366.250 GPU+ |

## Chrome with a GPU wait after each operation

| Buttons | Inference | Physics | Combined |
|---:|---:|---:|---:|
| 1 | 1.655 SIMD | 0.043 SIMD | 1.836 SIMD |
| 2 | 3.379 SIMD | 0.067 SIMD | 3.818 SIMD |
| 4 | 6.660 SIMD | 0.120 SIMD | 7.812 SIMD |
| 8 | 13.125 SIMD | 0.244 SIMD | 16.289 SIMD |
| 16 | 26.875 SIMD | 0.449 SIMD | 33.125 SIMD |
| 32 | 54.688 SIMD | 0.957 Wasm | 64.688 SIMD |
| 64 | 109.688 SIMD | 1.875 SIMD | 128.125 SIMD |
| 128 | 218.594 SIMD | 3.672 SIMD | 255.938 SIMD |
| 256 | 440.312 SIMD | 7.031 Wasm | 441.875 GPU+ |
| 512 | 406.875 GPU+ | 14.375 Wasm | 445.625 GPU+ |
| 1024 | 442.500 GPU+ | 30.000 Wasm | 488.750 GPU+ |
| 2048 | 855.000 GPU+ | 61.250 SIMD | 540.000 GPU+ |
| 4096 | 850.000 GPU+ | 122.500 SIMD | 1,175.000 GPU+ |

## Safari with batched execution

| Buttons | Inference | Physics | Combined |
|---:|---:|---:|---:|
| 1 | 1.436 SIMD | 0.666 SIMD | 1.494 SIMD |
| 2 | 3.018 SIMD | 1.331 SIMD | 2.969 SIMD |
| 4 | 6.201 SIMD | 2.971 SIMD | 5.869 SIMD |
| 8 | 12.285 SIMD | 5.623 SIMD | 12.090 SIMD |
| 16 | 24.219 GPU | 10.801 SIMD | 24.531 SIMD |
| 32 | 24.766 GPU | 21.123 SIMD | 49.219 GPU+ |
| 64 | 32.656 GPU+ | 38.701 GPU+ | 54.688 GPU+ |
| 128 | 35.625 GPU+ | 39.590 GPU | 57.812 GPU+ |
| 256 | 50.000 GPU+ | 41.211 GPU | 123.125 GPU+ |
| 512 | 57.500 GPU+ | 40.391 GPU | 122.500 GPU+ |
| 1024 | 115.000 GPU+ | 39.062 GPU+ | 262.500 GPU+ |
| 2048 | 400.000 GPU+ | 35.938 GPU+ | 365.000 GPU+ |
| 4096 | 520.000 GPU+ | 46.250 GPU | 625.000 GPU+ |

## Safari with a GPU wait after each operation

| Buttons | Inference | Physics | Combined |
|---:|---:|---:|---:|
| 1 | 1.602 SIMD | 0.039 Wasm | 1.738 SIMD |
| 2 | 3.164 SIMD | 0.068 SIMD | 3.711 SIMD |
| 4 | 6.328 SIMD | 0.127 Wasm | 7.812 SIMD |
| 8 | 12.656 SIMD | 0.254 SIMD | 15.625 SIMD |
| 16 | 25.625 SIMD | 0.508 SIMD | 31.562 SIMD |
| 32 | 50.625 SIMD | 1.094 SIMD | 63.750 SIMD |
| 64 | 103.125 SIMD | 2.031 SIMD | 125.625 SIMD |
| 128 | 206.250 SIMD | 3.750 SIMD | 250.625 SIMD |
| 256 | 417.500 SIMD | 7.500 SIMD | 482.500 SIMD |
| 512 | 492.500 GPU+ | 15.000 Wasm | 677.500 GPU+ |
| 1024 | 635.000 GPU+ | 30.000 Wasm | 685.000 GPU+ |
| 2048 | 640.000 GPU+ | 65.000 SIMD | 620.000 GPU+ |
| 4096 | 980.000 GPU+ | 130.000 SIMD | 1,160.000 GPU+ |

## Rendering with simulation

Each entry lists all backends that sustained the requested cadence under the stated smoothness test. This avoids ranking differences below the display interval as speedups.

| Buttons | Chrome 60 Hz | Chrome 120 Hz | Safari 60 Hz |
|---:|---|---|---|
| 1 | SIMD, GPU | GPU | GPU |
| 2 | Wasm, SIMD, GPU+ | Wasm, GPU | None |
| 4 | SIMD | GPU | SIMD, GPU, GPU+ |
| 8 | GPU | SIMD | SIMD |
| 16 | GPU+ | GPU+ | Wasm, SIMD |
| 32 | GPU+ | None | Wasm, GPU+ |
| 64 | Wasm | None | GPU+ |
| 128 | None | None | GPU+ |
| 256 | GPU+ | None | SIMD |
| 512 | SIMD, GPU, GPU+ | None | Wasm, GPU |
| 1024 | GPU, GPU+ | GPU+ | None |
| 2048 | Wasm, GPU, GPU+ | GPU | None |
| 4096 | GPU+ | None | Wasm, GPU |

### Highest measured median callback rate

Short traces can run slightly above the nominal rate due to timer jitter. Treat small differences as ties. See [the pacing data](frames.csv) for misses and tails.

| Buttons | Chrome 60 Hz | Chrome 120 Hz | Safari 60 Hz |
|---:|---|---|---|
| 1 | 60.0 GPU | 119.1 GPU+ | 61.3 GPU |
| 2 | 60.1 GPU+ | 120.5 Wasm | 60.7 Wasm |
| 4 | 59.1 Wasm | 120.9 GPU | 60.5 SIMD |
| 8 | 60.2 Wasm | 119.5 Wasm | 60.3 Wasm |
| 16 | 60.3 SIMD | 121.0 GPU+ | 60.0 GPU |
| 32 | 59.9 SIMD | 119.2 SIMD | 59.7 GPU+ |
| 64 | 59.6 Wasm | 120.1 Wasm | 60.1 GPU+ |
| 128 | 60.2 SIMD | 120.1 Wasm | 60.8 GPU+ |
| 256 | 58.9 GPU+ | 119.8 SIMD | 59.2 SIMD |
| 512 | 59.5 GPU+ | 120.3 GPU | 61.7 Wasm |
| 1024 | 60.5 GPU+ | 120.1 GPU+ | 60.8 SIMD |
| 2048 | 59.7 GPU | 120.0 GPU | 59.8 SIMD |
| 4096 | 60.2 GPU | 118.1 GPU | 60.8 Wasm |

## Single button and jet failures

| Browser | Interactive step ×4 | Scored 256, pilot only | Complete 256 verification |
|---|---:|---:|---:|
| Chrome | 1.65 µs opt | 19.87 ms GPU+ | 309.60 ms opt |
| Safari | 1.62 µs opt | 49.90 ms GPU+ | 307.96 ms opt |

The opt build uses packed SIMD. The complete verifier also checks missing lift, runs the rescue solver when needed and copies replay paths. Only the CPU implements that contract.
