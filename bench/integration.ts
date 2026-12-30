import { loadWeights, type Flight, view } from "../web/flight/engine";
import type * as Runtime from "../web/gpu/runtime";
import { log, now } from "./main";

export async function integration() {
  const weights = await loadWeights();
  const a = await navigator.gpu.requestAdapter();
  if (!a || a.info.vendor !== "apple" || a.info.isFallbackAdapter !== false)
    throw Error("Expected a hardware Apple GPU");
  const cpu = await Promise.all(
    ["live", "opt"].map(async (name) => {
      const { instance } = await WebAssembly.instantiateStreaming(fetch(name + ".wasm"));
      const w = instance.exports as unknown as Flight;
      view(w, w.weights(), weights.length).set(weights);
      w.init(1366, 768);
      return w;
    }),
  );
  let mismatches = 0;
  for (let tick = 0; tick < 1200; tick++) {
    const states = cpu.map((w) => {
      if (tick % 80 === 0) w.event(8, 1.5, -0.7, 0, 0);
      w.step(1);
      return view(w, w.read(), 56);
    });
    if (!states[0].every((v, i) => Number.isFinite(v) && Object.is(v, states[1][i]))) mismatches++;
  }
  await log("replay", { ticks: 1200, mismatches });
  if (mismatches) throw Error("Live Wasm replay changed");

  // Import both bundles independently to exercise the real build-time switches.
  const snapshots: Uint32Array[] = [];
  for (const variant of ["stock", "fast"]) {
    const url = "./runtime-" + variant + ".js";
    const module: typeof Runtime = await import(url);
    let lost = false;
    const runtime = await module.createGPU(document.querySelector("canvas")!, weights, () => {
      lost = true;
    });
    if (runtime.software) throw Error("Software runtime");
    try {
      for (let phase = 0; phase < 4; phase++) {
        runtime.reset(
          [{ x: 0, y: 0, vx: 2, vy: 1, spin: 0, angle: 0, width: 1366, height: 768, tick: phase }],
          true,
        );
        for (const n of [0, 1, 2, 3, 5, 7, 12, 11, 1159]) runtime.frame(n, 1, n !== 1159);
        const { bodies, pilots } = await runtime.snapshot();
        const words = new Uint32Array(bodies.length + pilots.length);
        words.set(new Uint32Array(bodies.buffer));
        words.set(new Uint32Array(pilots.buffer), bodies.length);
        if (variant === "stock") snapshots.push(words);
        else {
          const different = words.filter((v, i) => v !== snapshots[phase][i]).length;
          await log("runtime", { phase, words: words.length, different });
          if (different || lost) throw Error("Production shader mismatch or device loss");
        }
      }
    } finally {
      runtime.destroy();
    }
  }
}

// Repeat the initial live-bridge measurement on the locally compiled baseline.
export async function early() {
  const weights = await loadWeights();
  const { instance } = await WebAssembly.instantiateStreaming(fetch("flight.wasm"));
  const w = instance.exports as unknown as Flight & { parity(): void };
  view(w, w.weights(), weights.length).set(weights);
  function time(f: () => void) {
    const a = [];
    for (let i = -2; i < 9; i++) {
      w.init(1366, 768);
      w.event(8, 2, 1, 0, 0);
      const t = now();
      for (let j = 0; j < 10000; j++) f();
      if (i >= 0) a.push((now() - t) / 10);
    }
    return a;
  }
  const step4us = time(() => w.step(4));
  const state = view(w, w.read(), 56);
  const packet = new Float32Array(47);
  packet[5] = 1;
  packet.set(state.slice(16), 7);
  const pilotWithPacketUs = time(() => {
    state.set(packet);
    w.parity();
  });
  await log("baseline", { step4us, pilotWithPacketUs });
}
