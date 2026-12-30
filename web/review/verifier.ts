import { Field, type Flight, load, readState, view } from "../flight/engine";
import { parse, restore } from "../flight/replay";
import { MASK_COUNT, releaseState, tileMask } from "../gpu/layout";
import { type Reply, Result, TRACK_SIZE } from "./protocol";

const runtime = load();
function send(message: Reply) {
  self.postMessage(message);
}

function verifyAll(wasm: Flight, recording: string) {
  const { mask, ...setup } = restore(wasm, parse(recording));
  wasm.fork();
  const state = readState(wasm);
  send({
    original: mask,
    world: {
      ...releaseState(state),
      ...setup,
      x: state[Field.X],
      y: state[Field.Y],
      angle: state[Field.Angle],
      vx: state[Field.VelocityX],
      vy: state[Field.VelocityY],
      spin: state[Field.Spin],
    },
  });
  for (let index = 0; index < MASK_COUNT; index++) {
    const mask = tileMask(index);
    send({ i: index, mask, result: wasm.trial(mask) });
  }
  send({ done: true });
}

function verifyOne(wasm: Flight, selected: number) {
  const result = wasm.trial(selected);
  const tracks = result === Result.Loss ? 2 : 1;
  const path = view(wasm, wasm.replay(), TRACK_SIZE * tracks).slice();
  send({ selected, result, path });
}

self.onmessage = async ({ data }: MessageEvent<string | number>) => {
  try {
    const { wasm } = await runtime;
    if (typeof data === "string") verifyAll(wasm, data);
    else verifyOne(wasm, data);
  } catch (error) {
    send({ error: String(error) });
  }
};
