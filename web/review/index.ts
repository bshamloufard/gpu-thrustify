import { arrowDirection, element } from "../dom";
import { asset } from "../flight/assets";
import type { History } from "../flight/engine";
import { GRID_SIDE, MASK_COUNT, type GPUWorld } from "../gpu";
import { replay, resetReplay } from "./playback";
import { type Reply, Result } from "./protocol";
import { offerSweep, stopSweep } from "./sweep";

const dialog = element<HTMLDialogElement>("review");
const grid = element("grid");
const summary = element("summary");
const outcome = element("outcome");
const verdict = element("verdict");
const explanation = element("explanation");
const minimum = document.createElement("p");
const engines = element("engines");
const originalButton = element<HTMLButtonElement>("originalFlight");
const lossButton = element<HTMLButtonElement>("lossFlight");
let worker: Worker | undefined;

const labels = ["Unresolved", "AI recovered", "Rescued", "No lift"];
const numbers = labels.map((_, result) =>
  dialog.querySelector(`#legend [data-result="${result}"] strong`)!,
);
const messages = [
  "Both pilots missed. A rescue may still be possible.",
  "The AI held the button at the center for a full second within the five-second limit.",
  "The AI missed. The red outline shows a rescue by a backup pilot that knew the damage, load and gravity.",
  "There is too little thrust to hold the button against gravity for one second.",
];
const binary = (mask: number) => mask.toString(2).padStart(8, "0");
const jets = Array.from({ length: 8 }, (_, i) => i + 1);
const disabled = (mask: number) => jets.filter((i) => mask & (1 << (i - 1)));
function engineLabel(mask: number) {
  const cuts = disabled(mask);
  if (!cuts.length) return "All jets working";
  if (cuts.length === 8) return "All jets off";
  return (cuts.length === 1 ? "Jet " : "Jets ") + cuts.join(", ") + " off";
}

element("exit").onclick = () => dialog.close();
dialog.onclose = () => {
  if (!dialog.open) closeReview();
};
grid.onkeydown = (event) => {
  const direction = arrowDirection(event.key);
  if (!direction) return;
  event.preventDefault();
  const index = Array.from(grid.children).indexOf(event.target as Element);
  const offset = direction.x - direction.y * GRID_SIDE;
  const next = grid.children[index + offset] as HTMLButtonElement | undefined;
  if (next) {
    next.focus();
    next.click();
  }
};

function closeReview() {
  worker?.terminate();
  worker = undefined;
  originalButton.onclick = lossButton.onclick = element("watch").onclick = null;
  grid.replaceChildren();
  stopSweep();
  resetReplay();
}

function resetDialog(failed: boolean) {
  closeReview();
  grid.parentElement!.hidden = failed;
  grid.setAttribute("aria-busy", String(!failed));
  numbers.forEach((n) => (n.textContent = failed ? "–" : "0"));
  engines.textContent = "";
  delete outcome.dataset.result;
  minimum.remove();
  element("gpuNote").textContent = "";
  element("watch").hidden = lossButton.hidden = true;
  originalButton.disabled = true;
}

function fail(message: string) {
  resetDialog(true);
  summary.textContent = "Replay unavailable";
  outcome.textContent = "Verification stopped";
  explanation.textContent = message;
  verdict.scrollIntoView({ block: "start" });
}

function addTile(mask: number, result: Result, original: number) {
  const tile = document.createElement("button");
  if (mask === original) tile.className = "original";
  const label =
    (mask === original ? "Original · " : "") + engineLabel(mask) + " · " + labels[result];
  tile.title = label + " · Mask " + binary(mask);
  tile.setAttribute("aria-label", label);
  tile.tabIndex = -1;
  tile.dataset.result = String(result);
  grid.append(tile);
  return tile;
}

function showPath(mask: number, result: Result, path: Float32Array, world: GPUWorld) {
  outcome.textContent = labels[result];
  outcome.dataset.result = String(result);
  const code = document.createElement("code");
  code.textContent = "Mask " + binary(mask);
  explanation.replaceChildren(messages[result], code);
  replay(path, world.width, world.height);
}

// Break ties by mask number, independently of presentation order in the grid.
function reportLoss(results: Result[]) {
  let best: number | undefined;
  let fewest = Infinity;
  let unresolved = Infinity;
  results.forEach((result, mask) => {
    const count = disabled(mask).length;
    if (result === Result.Unresolved) unresolved = Math.min(unresolved, count);
    if (result === Result.Loss && count < fewest) {
      best = mask;
      fewest = count;
    }
  });
  if (best !== undefined) {
    minimum.textContent = `Fewest broken jets in a verified rescue · ${fewest}`;
    if (unresolved < fewest)
      minimum.append(". Some cases with fewer broken jets remain unresolved.");
    verdict.querySelector("details")!.append(minimum);
  }
  return best;
}

function verify(verifier: Worker) {
  const results: Result[] = [];
  const counts = labels.map(() => 0);
  const tiles: HTMLButtonElement[] = [];
  let original: number;
  let selected: number | undefined;
  let world: GPUWorld;

  function choose(mask: number, reveal = true) {
    stopSweep();
    if (selected !== undefined) {
      tiles[selected].tabIndex = -1;
      tiles[selected].removeAttribute("aria-current");
    }
    selected = mask;
    tiles[mask].tabIndex = 0;
    tiles[mask].setAttribute("aria-current", "true");
    engines.textContent = engineLabel(mask);
    if (reveal && matchMedia("(max-width:720px)").matches)
      verdict.scrollIntoView({ block: "start" });
    verifier.postMessage(mask);
  }

  function finish() {
    grid.setAttribute("aria-busy", "false");
    offerSweep(world);
    originalButton.disabled = false;
    originalButton.onclick = () => choose(original);
    summary.textContent = `The AI recovered in ${counts[Result.Recovered]} of ${MASK_COUNT} combinations.`;
    const loss = reportLoss(results);
    if (loss !== undefined) {
      lossButton.hidden = false;
      lossButton.onclick = () => choose(loss);
    }
    if (selected === undefined) choose(loss ?? original, false);
  }

  verifier.onerror = () => {
    if (worker === verifier)
      fail("The local verifier failed to load. Reopen the full download or reload the page.");
  };
  verifier.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (worker !== verifier) return;
    if ("error" in data) return fail(data.error);
    if ("world" in data) {
      original = data.original;
      world = data.world;
      return;
    }
    if ("done" in data) return finish();
    if ("path" in data) {
      if (data.selected === selected) showPath(selected, data.result, data.path, world);
      return;
    }
    const { i: index, mask, result } = data;
    results[mask] = result;
    tiles[mask] = addTile(mask, result, original);
    // Keep keyboard focus on the map during arrow-key navigation.
    tiles[mask].onclick = (event) => choose(mask, event.detail > 0);
    numbers[result].textContent = String(++counts[result]);
    if (index % 8 === 0)
      summary.textContent = "Checking " + (index + 1) + " of " + MASK_COUNT + " combinations…";
  };
}

export function review(history: History) {
  resetDialog(false);
  summary.textContent = "Replaying the recorded inputs…";
  explanation.textContent = "Checking every combination of working and broken jets on this device.";
  outcome.textContent = "Verifying flight…";
  dialog.showModal();
  dialog.scrollTop = 0;
  try {
    worker = new Worker(asset("verifier.js"), { type: "module" });
    verify(worker);
    worker.postMessage(JSON.stringify(history));
  } catch {
    fail(
      "The browser could not start the local verifier. Reopen the full download or reload the page.",
    );
  }
}
