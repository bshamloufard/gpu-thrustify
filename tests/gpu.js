import { brokenJetsAt } from "../web/flight/failure-grid";
import { GPUCrowd } from "../web/gpu/gpu-crowd";

// Not imported from web/gpu/layout.ts, so that a mistake there shows up here.
const MOTION_INPUTS = 7;
const JETS = 8;
const MEMORY = 32;
const PACKET = MOTION_INPUTS + JETS + MEMORY;
const WORLD = 22;
const SETTLED = 17;

export async function compareWithFixtures() {
  const canvas = document.querySelector("canvas");
  const crowd = await GPUCrowd.create(canvas, await readFixture("weights"), () => {
    throw new Error("device lost");
  });
  const packets = await readFixture("packets");
  return {
    software: crowd.software,
    ...(await compareDecisionsWithTorch(crowd, packets)),
    tiles: await checkFailureGrid(crowd),
    ...(await compareFreeStepsWithTorch(crowd, packets)),
    ...(await compareThrowsWithRust(crowd)),
  };
}

async function compareDecisionsWithTorch(crowd, packets) {
  const decided = await crowd.decide(packets);
  if (!decided.every(Number.isFinite)) throw new Error("nonfinite decision");
  const actual = splitRows(decided, PACKET).map(parsePilot);
  const expected = splitRows(await readFixture("expected"), JETS + MEMORY);
  const report = { count: actual.length, maxCommandError: 0, maxMemoryError: 0 };
  actual.forEach(({ command, memory }, i) => {
    const commandError = maxDifference(command, expected[i].subarray(0, JETS));
    const memoryError = maxDifference(memory, expected[i].subarray(JETS));
    report.maxCommandError = Math.max(report.maxCommandError, commandError);
    report.maxMemoryError = Math.max(report.maxMemoryError, memoryError);
  });
  return report;
}

async function checkFailureGrid(crowd) {
  const masks = Array.from({ length: 256 }, (_, i) => brokenJetsAt(i));
  if (new Set(masks).size !== 256) throw new Error("duplicate mask");
  masks.forEach((mask, i) => {
    if (i % 16 < 15) checkOneJetApart(mask, masks[i + 1]);
    if (i < 240) checkOneJetApart(mask, masks[i + 16]);
  });

  crowd.resetFailureGrid({ x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0, width: 800, height: 450 });
  crowd.frame(2, 1);
  const tiles = (await readWorlds(crowd)).length;
  if (tiles !== 256) throw new Error("tile count mismatch");
  return tiles;
}

function checkOneJetApart(mask, neighbor) {
  const difference = mask ^ neighbor;
  if (difference & (difference - 1)) throw new Error("nonadjacent masks");
}

async function compareFreeStepsWithTorch(crowd, packets) {
  const pilots = splitRows(packets, PACKET).map(parsePilot);
  const steps = splitRows(await readFixture("steps"), 13).map(parseStep);
  crowd.reset(steps.map(({ world }, i) => ({ ...world, ...pilots[i] })));
  crowd.frame(1, 1);
  const worlds = await readWorlds(crowd);
  const errors = steps.map(({ after }, i) =>
    Math.hypot(worlds[i].x - after.x, worlds[i].y - after.y),
  );
  return { steps: steps.length, maxPositionError: Math.max(...errors) };
}

async function compareThrowsWithRust(crowd) {
  const throws = splitRows(await readFixture("throws"), 12 + MEMORY).map(parseThrow);
  crowd.reset(throws.map(({ world }) => world));
  for (let tick = 0; tick < 1200; tick += 60) crowd.frame(60, 1);
  const worlds = await readWorlds(crowd);
  const report = {
    throws: throws.length,
    disputed: [],
    maxCompletionGap: 0,
    maxFinalMemoryDrift: 0,
    noContactCount: 0,
    maxFreeMemoryDrift: 0,
    worstThrow: -1,
    exactCompletionTicks: 0,
  };
  throws.forEach(({ index, contacts, expectedTick, memory }, i) => {
    const actualTick = worlds[i].settled;
    const gap = Math.abs(expectedTick - actualTick);
    if (Boolean(actualTick) !== Boolean(expectedTick))
      report.disputed.push({ index, expectedTick, actualTick });
    else report.maxCompletionGap = Math.max(report.maxCompletionGap, gap);
    if (gap === 0) report.exactCompletionTicks++;

    const memoryDrift = maxDifference(worlds[i].memory, memory);
    if (memoryDrift > report.maxFinalMemoryDrift) {
      report.maxFinalMemoryDrift = memoryDrift;
      report.worstThrow = index;
    }
    if (contacts === 0) {
      report.noContactCount++;
      report.maxFreeMemoryDrift = Math.max(report.maxFreeMemoryDrift, memoryDrift);
    }
  });
  return report;
}

async function readWorlds(crowd) {
  const { worlds, pilots } = await crowd.snapshot();
  if (!pilots.every(Number.isFinite)) throw new Error("nonfinite pilot");
  const packets = splitRows(pilots, PACKET);
  const integers = new Uint32Array(worlds.buffer);
  return splitRows(worlds, WORLD).map((world, i) => {
    const [centerX, centerY, , , angle, , offsetX, offsetY] = world;
    return {
      x: centerX - Math.cos(angle) * offsetX + Math.sin(angle) * offsetY,
      y: centerY - Math.sin(angle) * offsetX - Math.cos(angle) * offsetY,
      settled: integers[i * WORLD + SETTLED],
      memory: parsePilot(packets[i]).memory,
    };
  });
}

function parsePilot(packet) {
  return {
    command: packet.subarray(MOTION_INPUTS, MOTION_INPUTS + JETS),
    memory: packet.subarray(MOTION_INPUTS + JETS),
  };
}

function parseStep(row) {
  const [x, y, vx, vy, angle, spin, gravity, brokenJets, mass, loadX, loadY, afterX, afterY] = row;
  const load = { mass, x: loadX, y: loadY };
  return {
    world: { x, y, vx, vy, angle, spin, width: 1000, height: 1000, gravity, brokenJets, load },
    after: { x: afterX, y: afterY },
  };
}

function parseThrow(row) {
  const [x, y, vx, vy, angle, spin, width, height, gravity, expectedTick, index, contacts] = row;
  return {
    world: { x, y, vx, vy, angle, spin, width, height, gravity },
    expectedTick,
    index,
    contacts,
    memory: row.subarray(12),
  };
}

async function readFixture(name) {
  const response = await fetch(name + ".bin");
  return new Float32Array(await response.arrayBuffer());
}

function splitRows(values, size) {
  return Array.from({ length: values.length / size }, (_, i) =>
    values.subarray(i * size, (i + 1) * size),
  );
}

function maxDifference(actual, expected) {
  let largest = 0;
  actual.forEach((value, i) => {
    largest = Math.max(largest, Math.abs(value - expected[i]));
  });
  return largest;
}
