import type { FlightModule } from "../../../web/flight/engine";
import { TILE_COUNT, brokenJetsAt } from "../../../web/flight/failure-grid";
import { loadWeights } from "../../../web/flight/weights";
import { nextFrame, sleep } from "../clock";
import { log, shuffle } from "../session";
import { loadWasm, release } from "../wasm";
import { VIEWPORT } from "../workloads";

const BUILDS = ["live", "opt"];
const STEPS = 10_000;
const ARROW_KEYS = [
  "ArrowRight",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
  "ArrowLeft",
  "ArrowUp",
  "ArrowDown",
];

type App = Window & {
  flightTrace(): { frames: number[][]; inputs: number[][] };
  resetTrace(): void;
  KeyboardEvent: typeof KeyboardEvent;
};

export async function measureSite() {
  for (const canvas of document.querySelectorAll("canvas")) canvas.hidden = true;
  const weights = await loadWeights();
  const modules = new Map<string, FlightModule>();
  for (const build of BUILDS) modules.set(build, await loadWasm(build, weights));
  for (let rep = -1; rep < 9; rep++) {
    for (const build of shuffle([...BUILDS])) await timeExports(build, modules.get(build)!, rep);
  }
  for (let rep = 0; rep < 4; rep++) {
    for (const build of shuffle([...BUILDS])) await useApp(build, rep);
  }
}

async function timeExports(build: string, wasm: FlightModule, rep: number) {
  release(wasm);
  const stepsStart = performance.now();
  for (let i = 0; i < STEPS; i++) wasm.step(4);
  const stepUs = (performance.now() - stepsStart) / (STEPS / 1000);

  release(wasm);
  const verdicts = new Uint32Array(TILE_COUNT);
  const verifyStart = performance.now();
  for (let i = 0; i < TILE_COUNT; i++) verdicts[i] = wasm.trial(brokenJetsAt(i));
  const verifyMs = performance.now() - verifyStart;
  await log(
    "site",
    { name: build, rep, stepUs, verifyMs, verdicts: Array.from(verdicts) },
    `${rep} ${build}`,
  );
}

async function useApp(build: string, rep: number) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `width:${VIEWPORT.width}px;height:${VIEWPORT.height}px;border:none;`;
  frame.src = `./${build}/index.html`;
  document.body.append(frame);
  try {
    const app = frame.contentWindow as App;
    await waitForStart(app);
    await sleep(500);
    app.resetTrace();
    for (const key of ARROW_KEYS) {
      const event = new app.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      app.document.body.dispatchEvent(event);
      await sleep(225);
    }
    const trace = app.flightTrace();
    if (!trace.inputs.length || !trace.frames.length) throw new Error("No interactive samples");
    const { workerMs, verdicts } = await verifyJetFailures(app.document);
    const { innerWidth: width, innerHeight: height } = app;
    await log(
      "ui",
      { name: build, rep, trace, workerMs, verdicts, width, height },
      `${rep} ${build}`,
    );
  } finally {
    frame.remove();
  }
}

async function waitForStart(app: App) {
  const start = performance.now();
  while (!app.flightTrace) {
    if (performance.now() - start > 10_000) throw new Error("App startup failed");
    await sleep(25);
  }
}

async function verifyJetFailures(app: Document) {
  const start = performance.now();
  app.getElementById("sweep")!.click();
  const grid = app.getElementById("grid")!;
  while (grid.getAttribute("aria-busy") !== "false" && performance.now() - start < 20_000) {
    await nextFrame();
  }
  const workerMs = performance.now() - start;
  const verdicts = Array.from(grid.children, (tile) =>
    Number((tile as HTMLElement).dataset.result),
  );
  if (verdicts.length !== TILE_COUNT) {
    throw new Error("Verifier failed: " + app.getElementById("summary")!.textContent);
  }
  return { workerMs, verdicts };
}
