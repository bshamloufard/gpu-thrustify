async () => {
  const { createGPU, tileMask } = await import("./gpu.js");
  async function floats(name) {
    return new Float32Array(await (await fetch(name + ".bin")).arrayBuffer());
  }

  // Independent record dimensions for the browser, PyTorch and Rust fixtures.
  const observed = 15,
    hidden = 32,
    jets = 8;
  const packetSize = observed + hidden;
  const commandOffset = observed - jets;
  const expectedSize = jets + hidden;
  const bodySize = 22;
  const stepSize = 13;
  const flightSize = 12 + hidden;

  async function compareDecisions(gpu, packets) {
    const actual = await gpu.decisions(packets);
    if (!actual.every(Number.isFinite)) throw new Error("nonfinite decision");
    const expected = await floats("expected");
    const count = actual.length / packetSize;
    let maxCommandError = 0,
      maxMemoryError = 0;
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < expectedSize; j++) {
        const error = Math.abs(
          actual[i * packetSize + commandOffset + j] - expected[i * expectedSize + j],
        );
        if (j < jets) maxCommandError = Math.max(maxCommandError, error);
        else maxMemoryError = Math.max(maxMemoryError, error);
      }
    }

    return { count, maxCommandError, maxMemoryError };
  }

  async function checkGridAndReadback(gpu) {
    const masks = Array.from({ length: 256 }, (_, i) => tileMask(i));
    if (new Set(masks).size !== 256) throw new Error("duplicate mask");
    for (let i = 0; i < 256; i++) {
      for (const step of [1, 16]) {
        if (i + step >= 256 || (step === 1 && i % 16 === 15)) continue;
        const diff = masks[i] ^ masks[i + step];
        if (diff & (diff - 1)) throw new Error("nonadjacent masks");
      }
    }
    const idle = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      angle: 0,
      spin: 0,
      width: 800,
      height: 450,
    };
    gpu.reset([idle], true);
    gpu.frame(2, 1);
    const tiles = (await gpu.results()).length;
    if (tiles !== 256) throw new Error("tile count mismatch");
    gpu.reset([idle]);
    gpu.frame(1, 0, false);
    const first = await gpu.samplePose();
    if (first?.tick !== 1 || (await gpu.samplePose()) !== null) throw new Error("stale readback");

    gpu.frame(1, 0, false);
    const pending = gpu.samplePose();
    gpu.reset([{ ...idle, broken: 255 }]);
    if ((await pending) !== null) throw new Error("readback from previous batch");
    gpu.frame(1, 0, false);
    const disabled = await gpu.samplePose();
    if (disabled?.tick !== 1 || !disabled.thrust.every((value) => value === 0))
      throw new Error("disabled jet fired");
    return tiles;
  }

  async function compareFreeSteps(gpu, packets) {
    const positions = await floats("steps");
    let maxPositionError = 0;
    const steps = positions.length / stepSize;
    for (let batch = 0; batch < steps; batch += 512) {
      const worlds = Array.from({ length: Math.min(512, steps - batch) }, (_, j) => {
        const i = batch + j;
        const [x, y, vx, vy, angle, spin, gravity, broken, mass, loadX, loadY] = positions.subarray(
          i * stepSize,
        );
        return {
          x,
          y,
          vx,
          vy,
          angle,
          spin,
          gravity,
          broken,
          mass,
          loadX,
          loadY,
          width: 1000,
          height: 1000,
          prior: packets.subarray(i * packetSize + commandOffset, i * packetSize + observed),
          hidden: packets.subarray(i * packetSize + observed, (i + 1) * packetSize),
        };
      });
      gpu.reset(worlds);
      gpu.frame(1, 1, false);
      const { bodies } = await gpu.snapshot();
      for (let j = 0; j < worlds.length; j++) {
        const [cx, cy, , , a, , qx, qy] = bodies.subarray(j * bodySize);
        const dx =
          cx - Math.cos(a) * qx + Math.sin(a) * qy - positions[(batch + j) * stepSize + 11];
        const dy =
          cy - Math.sin(a) * qx - Math.cos(a) * qy - positions[(batch + j) * stepSize + 12];
        maxPositionError = Math.max(maxPositionError, Math.hypot(dx, dy));
      }
    }

    return { steps, maxPositionError };
  }

  async function compareThrows(gpu) {
    const flights = await floats("throws");
    const throws = flights.length / flightSize;
    const worlds = Array.from({ length: throws }, (_, i) => {
      const [x, y, vx, vy, angle, spin, width, height, gravity] = flights.subarray(i * flightSize);
      return { x, y, vx, vy, angle, spin, width, height, gravity };
    });
    gpu.reset(worlds);
    for (let tick = 0; tick < 1200; tick += 60) gpu.frame(60, 1, false);
    const settled = await gpu.results();
    const { pilots } = await gpu.snapshot();
    if (!pilots.every(Number.isFinite)) throw new Error("nonfinite throw history");
    const disputed = [];
    let maxCompletionGap = 0;
    let maxFinalMemoryDrift = 0;
    let maxFreeMemoryDrift = 0;
    let noContactCount = 0;
    let worstThrow = -1;
    let agreements = 0;
    for (let i = 0; i < throws; i++) {
      const [expectedTick, index, contacts] = flights.subarray(i * flightSize + 9);
      if (!!settled[i] !== !!expectedTick)
        disputed.push({ index, expectedTick, actualTick: settled[i] });
      else maxCompletionGap = Math.max(maxCompletionGap, Math.abs(expectedTick - settled[i]));
      if (!contacts) noContactCount++;
      if (settled[i] === expectedTick) agreements++;
      for (let j = 0; j < hidden; j++) {
        const drift = Math.abs(
          pilots[i * packetSize + observed + j] - flights[i * flightSize + 12 + j],
        );
        if (drift > maxFinalMemoryDrift) worstThrow = index;
        maxFinalMemoryDrift = Math.max(maxFinalMemoryDrift, drift);
        if (!contacts) maxFreeMemoryDrift = Math.max(maxFreeMemoryDrift, drift);
      }
    }

    return {
      throws,
      disputed,
      maxCompletionGap,
      maxFinalMemoryDrift,
      noContactCount,
      maxFreeMemoryDrift,
      worstThrow,
      exactCompletionTicks: agreements,
    };
  }

  const weights = await floats("weights");
  const gpu = await createGPU(document.querySelector("canvas"), weights, () => {
    throw new Error("device lost");
  });
  const packets = await floats("packets");

  try {
    return {
      software: gpu.software,
      ...(await compareDecisions(gpu, packets)),
      tiles: await checkGridAndReadback(gpu),
      ...(await compareFreeSteps(gpu, packets)),
      ...(await compareThrows(gpu)),
    };
  } finally {
    gpu.destroy();
  }
};
