import { type Load, noLoad } from "../flight/actions";
import { BUTTON_INERTIA, BUTTON_WIDTH } from "../flight/units";
import { Weight } from "../flight/weights";

/** One copy of the button. Lengths in button widths with y up, its window in CSS px. */
export type World = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  width: number;
  height: number;
  gravity?: number;
  brokenJets?: number;
  load?: Load;
  command?: Float32Array;
  memory?: Float32Array;
};

// Offsets in 32-bit words of the structs World and Pilot in the shaders.
export const enum WorldWord {
  BrokenJets = 11,
  HalfViewport = 12,
  Settled = 17,
  LastPosition = 18,
  Size = 22,
}
export const enum PilotWord {
  Command = 7,
  Memory = 15,
  Size = 47,
}

export function packWorlds(worlds: World[]) {
  const floats = new Float32Array(worlds.length * WorldWord.Size);
  const integers = new Uint32Array(floats.buffer);
  worlds.forEach((world, i) => {
    const { x, y, angle, width, height, brokenJets = 0 } = world;
    const start = i * WorldWord.Size;
    floats.set(packAtCenterOfMass(world), start);
    integers[start + WorldWord.BrokenJets] = brokenJets;
    floats.set(
      [width / (2 * BUTTON_WIDTH), height / (2 * BUTTON_WIDTH)],
      start + WorldWord.HalfViewport,
    );
    floats.set([x, y, angle], start + WorldWord.LastPosition);
  });
  return floats;
}

function packAtCenterOfMass({ x, y, vx, vy, angle, spin, gravity = -5, load = noLoad }: World) {
  const mass = 1 + load.mass;
  const centerX = (load.x * load.mass) / mass;
  const centerY = (load.y * load.mass) / mass;
  const offsetX = Math.cos(angle) * centerX - Math.sin(angle) * centerY;
  const offsetY = Math.sin(angle) * centerX + Math.cos(angle) * centerY;
  const inertia =
    BUTTON_INERTIA +
    load.mass * (load.x * load.x + load.y * load.y) -
    mass * (centerX * centerX + centerY * centerY);
  return [
    x + offsetX,
    y + offsetY,
    vx - spin * offsetY,
    vy + spin * offsetX,
    angle,
    spin,
    centerX,
    centerY,
    mass,
    inertia,
    gravity,
  ];
}

export function packPilots(worlds: World[], weights: Float32Array) {
  const initialCommand = weights.subarray(Weight.InitialCommand, Weight.End);
  const initialMemory = weights.subarray(Weight.InitialMemory, Weight.InitialCommand);
  const pilots = new Float32Array(worlds.length * PilotWord.Size);
  worlds.forEach(({ command = initialCommand, memory = initialMemory }, i) => {
    const start = i * PilotWord.Size;
    pilots.set(command, start + PilotWord.Command);
    pilots.set(memory, start + PilotWord.Memory);
  });
  return pilots;
}
