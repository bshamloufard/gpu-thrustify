import { packPilots, PilotWord, WorldWord } from "../../../web/gpu/layout";
import { log } from "../session";
import { RELEASE, Workload } from "../workloads";
import type { GPUBatch } from "./batch";

const WARMUPS = 5;
const REPETITIONS = 30;
const WORLD_BYTES = 4 * WorldWord.Size;
const COMMAND_START = 4 * PilotWord.Command;
const COMMAND_BYTES = 4 * PilotWord.Memory - COMMAND_START;

export async function measureOverheads(batch: GPUBatch) {
  const { gpu, pipelines, weights } = batch;
  const buffers = Array.from({ length: 2 }, () =>
    gpu.device.createBuffer({
      size: WORLD_BYTES + COMMAND_BYTES,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }),
  );
  await batch.reset(pipelines.variants.gpu, [RELEASE], packPilots([RELEASE], weights));

  const rows = [];
  for (let i = -WARMUPS; i < REPETITIONS; i++) {
    const row = await timeOnce(batch, buffers);
    if (i >= 0) rows.push(row);
  }
  for (const buffer of buffers) buffer.destroy();
  await log("overheads", { unit: "ms", rows });
}

async function timeOnce(batch: GPUBatch, buffers: GPUBuffer[]) {
  const { gpu, pipelines } = batch;
  const start = performance.now();
  await gpu.finished();
  const idle = performance.now();
  submitNoop(gpu.device, pipelines.noop);
  const noopSubmitted = performance.now();
  await gpu.finished();
  const noopCompleted = performance.now();
  batch.run(Workload.Inference, 1);
  const decisionSubmitted = performance.now();
  await gpu.finished();
  const decisionCompleted = performance.now();
  await readButton(batch, buffers[0]);
  const buttonRead = performance.now();
  await Promise.all(buffers.map((buffer) => readButton(batch, buffer)));
  const bothRead = performance.now();
  return {
    idle: idle - start,
    noopSubmit: noopSubmitted - idle,
    noopComplete: noopCompleted - idle,
    decisionSubmit: decisionSubmitted - noopCompleted,
    decisionComplete: decisionCompleted - noopCompleted,
    read120B: buttonRead - decisionCompleted,
    twoConcurrentReads: bothRead - buttonRead,
  };
}

function submitNoop(device: GPUDevice, noop: GPUComputePipeline) {
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(noop);
  pass.dispatchWorkgroups(1);
  pass.end();
  device.queue.submit([encoder.finish()]);
}

async function readButton({ gpu, worlds, pilots }: GPUBatch, buffer: GPUBuffer) {
  const encoder = gpu.device.createCommandEncoder();
  encoder.copyBufferToBuffer(worlds, 0, buffer, 0, WORLD_BYTES);
  encoder.copyBufferToBuffer(pilots, COMMAND_START, buffer, WORLD_BYTES, COMMAND_BYTES);
  gpu.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  buffer.getMappedRange().slice(0);
  buffer.unmap();
}
