import { counts, log, now, raf, shuffle, type Lab } from "./main";
import { buttonSprite } from "../web/gpu/resources";
import { PX, type Flight, loadWeights, view } from "../web/flight/engine";
import { tileMask } from "../web/gpu/layout";

// Match Crowd.draw at alpha=1, with no cap on the number of copies.
function canvasRenderer(canvas: HTMLCanvasElement) {
  const sprite = buttonSprite(1);
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  return (poses: Float32Array) => {
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    let lastX = Infinity,
      lastY = Infinity,
      lastS = 0,
      lastC = 0;
    for (let i = 0; i < poses.length; i += 6) {
      const angle = poses[i + 5],
        s = Math.sin(angle),
        c = Math.cos(angle);
      const x = poses[i + 3] * PX,
        y = poses[i + 4] * PX;
      const diff =
        Math.abs(x - lastX) +
        Math.abs(y - lastY) +
        76 * (Math.abs(s - lastS) + Math.abs(c - lastC));
      if (diff < 0.125) continue;
      lastX = x;
      lastY = y;
      lastS = s;
      lastC = c;
      ctx.setTransform(c, -s, s, c, width / 2 + x, height / 2 - y);
      ctx.drawImage(sprite, -PX / 2, -PX / 6);
    }
  };
}

export async function frames(lab: Lab, gaps: number[], sustained = false) {
  const hz = 1000 / gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  const rates = hz > 105 ? [60, 120] : [60];
  const draw = canvasRenderer(lab.canvas);
  if (sustained && hz < 105) {
    await log("unsupported", { hz, requested: 120 });
    return;
  }
  const jobs = sustained
    ? [0, 1, 256, 512, 1024, 2048, 4096]
        .map((n) => ({
          name: n === 0 ? "empty" : n === 1 ? "simd" : "gpu-pair",
          rate: 120,
          n,
        }))
        .concat([2048, 4096].map((n) => ({ name: "gpu", rate: 120, n })))
    : lab.selected.flatMap((name) =>
        rates.flatMap((rate) => counts.map((n) => ({ rate, n, name }))),
      );
  for (let rep = 0; rep < 3; rep++) {
    for (const { rate, n, name } of shuffle(jobs)) {
      const gpu = n > 0 && !lab.cpu[name];
      lab.graphics.hidden = !gpu;
      lab.canvas.hidden = gpu;
      if (n) await lab.reset(name, n, 5);
      else {
        const ctx = lab.canvas.getContext("2d")!;
        ctx.resetTransform();
        ctx.clearRect(0, 0, 1366, 768);
      }
      const period = 1000 / rate;
      let ts = await raf();
      const samples: { ts: number; work: number; complete?: number }[] = [];
      const fences: Promise<void>[] = [];
      // On a 120 Hz clock request every other callback for a 60 Hz workload.
      const stride = hz > 105 && rate === 60 ? 2 : 1;
      for (let i = -5; i <= Math.round(rate * (sustained ? 3 : 0.65)); i++) {
        for (let j = 0; j < stride; j++) ts = await raf();
        const start = now();
        if (n) lab.run(5, 240 / rate, true);
        if (n && !gpu) draw(lab.poses());
        const row: { ts: number; work: number; complete?: number } = { ts, work: now() - start };
        if (gpu)
          fences.push(
            lab.gpu.done().then(() => {
              row.complete = now() - start;
            }),
          );
        if (i >= 0) samples.push(row);
      }
      await Promise.all(fences);
      await log(
        "frames",
        { name, n, rate, rep, period, stride, samples },
        [rep, name, rate, n].join(" "),
      );
    }
  }
}

type Trace = { frames: number[][]; inputs: number[][] };
type Host = Window & {
  flightTrace(): Trace;
  resetTrace(): void;
  KeyboardEvent: typeof KeyboardEvent;
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function uiTrial(name: string, rep: number) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1366px;height:768px;border:none;";
  frame.src = "./" + name + "/index.html";
  document.body.append(frame);
  try {
    const start = now();
    const host = frame.contentWindow as Host;
    while (!host.flightTrace && now() - start < 10000) await sleep(25);
    if (!host.flightTrace) throw Error("App startup failed");
    const doc = host.document;
    const key = (key: string) =>
      doc.body.dispatchEvent(
        new host.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    await sleep(500);
    host.resetTrace();
    for (const k of [
      "ArrowRight",
      "ArrowUp",
      "ArrowLeft",
      "ArrowDown",
      "ArrowRight",
      "ArrowLeft",
      "ArrowUp",
      "ArrowDown",
    ]) {
      key(k);
      await sleep(225);
    }
    const trace = host.flightTrace();
    if (!trace.inputs.length || !trace.frames.length) throw Error("No interactive samples");
    const verify = now();
    doc.getElementById("sweep")!.click();
    const grid = doc.getElementById("grid")!;
    while (grid.getAttribute("aria-busy") !== "false" && now() - verify < 20000) await raf();
    const workerMs = now() - verify;
    const verdicts = Array.from(grid.children, (c) => Number((c as HTMLElement).dataset.result));
    if (verdicts.length !== 256)
      throw Error("Verifier failed: " + doc.getElementById("summary")!.textContent);
    await log(
      "ui",
      { name, rep, trace, workerMs, verdicts, width: host.innerWidth, height: host.innerHeight },
      [rep, name].join(" "),
    );
  } finally {
    frame.remove();
  }
}

export async function interactive() {
  for (const canvas of document.querySelectorAll("canvas")) canvas.hidden = true;
  const weights = await loadWeights();
  const binaries: Record<string, Flight> = {};
  for (const name of ["live", "opt"]) {
    const { instance } = await WebAssembly.instantiateStreaming(fetch(name + ".wasm"));
    const w = instance.exports as unknown as Flight;
    view(w, w.weights(), weights.length).set(weights);
    binaries[name] = w;
  }
  // Exact production exports, including challenge path copies into the replay buffer.
  for (let rep = -1; rep < 9; rep++) {
    for (const name of shuffle(["live", "opt"])) {
      const w = binaries[name];
      w.init(1366, 768);
      w.event(8, 2, 1, 0, 0);
      const t = now();
      for (let i = 0; i < 10000; i++) w.step(4);
      const stepUs = (now() - t) / 10;
      w.init(1366, 768);
      w.event(8, 2, 1, 0, 0);
      const verdicts = new Uint32Array(256);
      const start = now();
      for (let i = 0; i < 256; i++) verdicts[i] = w.trial(tileMask(i));
      const verifyMs = now() - start;
      await log(
        "site",
        { name, rep, stepUs, verifyMs, verdicts: Array.from(verdicts) },
        [rep, name].join(" "),
      );
    }
  }
  for (let rep = 0; rep < 4; rep++)
    for (const name of shuffle(["live", "opt"])) await uiTrial(name, rep);
}
