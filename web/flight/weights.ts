import { assetUrl } from "./assets";

declare const MODEL_ID: string;
export const MODEL = MODEL_ID;

export const enum Weight {
  InitialMemory = 1 + 4968,
  InitialCommand = InitialMemory + 32,
  End = InitialCommand + 8,
}

export async function loadWeights() {
  const response = await fetch(assetUrl("pilot.bin"));
  const bytes = await response.arrayBuffer();
  const weights = new Float32Array(bytes);
  checkWeights(weights);
  /** Browsers only have it on https and localhost, not on the address of a computer nearby. */
  if (crypto.subtle && !(await sha256(bytes)).startsWith(MODEL))
    throw new Error("Model version mismatch");
  return weights;
}

function checkWeights(weights: Float32Array) {
  const [decisionsPerSecond] = weights;
  if (
    weights.length !== Weight.End ||
    ![60, 120].includes(decisionsPerSecond) ||
    !weights.every(Number.isFinite)
  )
    throw new Error("Invalid pilot export");
}

async function sha256(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
