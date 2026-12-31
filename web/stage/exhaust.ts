import type { Moving, Point, Size } from "../geometry";
import * as shaders from "./exhaust-shaders";
import { createContext, Program, SwapTarget, Target, TextureTarget, type Uniforms } from "./webgl";

const CELL_PX = 3;
const FLOW_CELL_PX = 8;
const PRESSURE_ITERATIONS = 18;
const SLEEP_AFTER_SECONDS = 5;
const SLOWEST_FRAME_MS = 12;
const RETEST_GROWTH = 1.5;
const FAR_BELOW = 1e5;
const STILL = { x: 0, y: 0, vx: 0, vy: 0 };

// Y points down. Positions are stage px, speeds and radii are px of the flight, before the zoom.
export type Flame = Moving & { dx: number; dy: number; thrust: number; broken: boolean };
type Puff = Point & { radius: number; amount: number; speed: number };
type Air = Size & {
  zoom: number;
  wallY?: number;
  gravityDirection: number;
  flames: Flame[];
  crafts: (Moving & { angle: number; spin: number })[];
  ball?: Moving;
  hand?: Moving;
};
type Palette = Record<"ink" | "heat" | "hot" | "light", string>;

export class Exhaust {
  private readonly gl;
  private readonly screen;
  private readonly programs;
  private readonly colors;
  private readonly puffs: Puff[] = [];
  private grid = fitGrid(1, 1, 1);
  private fields;
  private time = 0;
  private secondsUntilSleep = 0;
  private testedCells = 0;

  static create(canvas: HTMLCanvasElement, palette: Palette) {
    try {
      return new Exhaust(canvas, palette);
    } catch (error) {
      console.info("Fluid exhaust unavailable:", String(error));
      return;
    }
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    palette: Palette,
  ) {
    const gl = createContext(canvas);
    this.gl = gl;
    this.screen = new Target(gl, canvas);
    this.programs = {
      carryFlow: new Program(gl, shaders.carryFlow),
      measureCurl: new Program(gl, shaders.measureCurl),
      applyForces: new Program(gl, shaders.applyForces),
      measureDivergence: new Program(gl, shaders.measureDivergence),
      relaxPressure: new Program(gl, shaders.relaxPressure),
      subtractPressure: new Program(gl, shaders.subtractPressure),
      carryHeatAndSmoke: new Program(gl, shaders.carryHeatAndSmoke),
      colorCells: new Program(gl, shaders.colorCells),
      printCells: new Program(gl, shaders.printCells),
    };
    this.colors = {
      inkColor: rgb(palette.ink),
      heatColor: rgb(palette.heat),
      hotColor: rgb(palette.hot),
      lightColor: rgb(palette.light),
    };
    this.fields = createFields(gl, this.grid);
    // Browsers can take the context back, on phones especially. What is left is a broken image.
    canvas.addEventListener("webglcontextlost", () => (canvas.hidden = true));
  }

  get lost() {
    return this.canvas.hidden;
  }

  resize(width: number, height: number, ratio: number) {
    if (this.lost) return;
    const { canvas } = this;
    const grid = fitGrid(width, height, ratio);
    canvas.width = grid.columns * grid.cellPixels;
    canvas.height = grid.rows * grid.cellPixels;
    canvas.style.width = grid.width + "px";
    canvas.style.height = grid.height + "px";
    canvas.style.left = grid.left + "px";
    canvas.style.top = grid.top + "px";
    for (const field of Object.values(this.fields)) field.delete();
    this.fields = createFields(this.gl, grid);
    this.grid = grid;
    this.secondsUntilSleep = 0;
    if (grid.columns * grid.rows > RETEST_GROWTH * this.testedCells) this.testSpeed();
  }

  puff(puff: Puff) {
    if (this.puffs.length < shaders.MAX_PUFFS) this.puffs.push(puff);
  }

  clear() {
    this.secondsUntilSleep = 0;
    this.puffs.length = 0;
    for (const field of Object.values(this.fields)) field.clear();
    this.screen.clear();
  }

  frame(seconds: number, air: Air) {
    const dt = Math.min(1 / 30, seconds);
    const burning = air.flames.some(({ thrust }) => thrust > 0.01);
    if (burning || air.ball || this.puffs.length) this.secondsUntilSleep = SLEEP_AFTER_SECONDS;
    if (this.secondsUntilSleep <= 0 || dt <= 0) return;
    this.secondsUntilSleep -= dt;
    // Kept small, because the shaders take its sine.
    this.time = (this.time + dt) % 600;
    if (this.secondsUntilSleep <= 0) return this.clear();
    this.simulate(this.uniforms(dt, air));
    this.puffs.length = 0;
  }

  /** Some browsers run WebGL on the processor without saying so. The first frame is always slow. */
  private testSpeed() {
    const { gl } = this;
    const { width, height, columns, rows } = this.grid;
    const craft = { x: width / 2, y: height / 2, vx: 0, vy: 0, angle: 0, spin: 0 };
    const flame = { ...craft, dx: 0, dy: 1, thrust: 1, broken: false };
    const air = {
      width,
      height,
      zoom: 1,
      gravityDirection: 1,
      flames: Array(8).fill(flame),
      crafts: [craft],
    };
    let fastestMs = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      this.frame(1 / 60, air);
      // Reading a pixel waits for all of them.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      fastestMs = Math.min(fastestMs, performance.now() - start);
    }
    this.clear();
    this.testedCells = columns * rows;
    if (fastestMs > SLOWEST_FRAME_MS) this.canvas.hidden = true;
  }

  /** The simulation measures in px of the flight, from the bottom left of the canvas with y up. */
  private uniforms(dt: number, air: Air): Uniforms {
    const { grid, puffs } = this;
    const { zoom, flames, crafts, wallY = FAR_BELOW, ball = STILL, hand = STILL } = air;
    const position = (x: number, y: number) => [
      (x - grid.left) / zoom,
      (grid.height - y + grid.top) / zoom,
    ];
    const handPush = Math.min(0.3, 260 / Math.hypot(hand.vx, hand.vy));
    return {
      ...this.colors,
      ...this.fields,
      dt,
      time: this.time,
      airSize: [grid.width / zoom, grid.height / zoom],
      cellSize: grid.cellSize / zoom,
      cellPixels: grid.cellPixels,
      bottomLeft: position(0, air.height),
      topRight: position(air.width, 0),
      wallY: position(0, wallY)[1],
      rise: air.gravityDirection,
      flameCount: flames.length,
      flameRay: flames.flatMap(({ x, y, dx, dy }) => [...position(x, y), dx, -dy]),
      flameState: flames.flatMap(({ vx, vy, thrust, broken }) => [vx, -vy, thrust, Number(broken)]),
      craftCount: crafts.length,
      craftPose: crafts.flatMap(({ x, y, angle }) => [
        ...position(x, y),
        Math.cos(angle),
        -Math.sin(angle),
      ]),
      craftMotion: crafts.flatMap(({ vx, vy, spin }) => [vx, -vy, -spin]),
      puffCount: puffs.length,
      puffCircle: puffs.flatMap(({ x, y, radius }) => [...position(x, y), radius]),
      puffStrength: puffs.flatMap(({ amount, speed }) => [amount, speed]),
      ballPosition: position(ball.x, ball.y),
      ballVelocity: [0.6 * ball.vx, -0.6 * ball.vy],
      handPosition: position(hand.x, hand.y),
      handVelocity: [handPush * hand.vx, -handPush * hand.vy],
    };
  }

  private simulate(uniforms: Uniforms) {
    const { programs, screen } = this;
    const { flow, curl, divergence, pressure, heatAndSmoke, cells } = this.fields;
    flow.draw(programs.carryFlow, uniforms);
    curl.draw(programs.measureCurl, uniforms);
    flow.draw(programs.applyForces, uniforms);
    divergence.draw(programs.measureDivergence, uniforms);
    for (let i = 0; i < PRESSURE_ITERATIONS; i++) pressure.draw(programs.relaxPressure, uniforms);
    flow.draw(programs.subtractPressure, uniforms);
    heatAndSmoke.draw(programs.carryHeatAndSmoke, uniforms);
    cells.draw(programs.colorCells, uniforms);
    screen.draw(programs.printCells, uniforms);
  }
}

/** Centered like everything else, so that the resting button covers whole cells. */
function fitGrid(width: number, height: number, ratio: number) {
  const cellPixels = Math.max(2, Math.round(CELL_PX * ratio));
  const cellSize = cellPixels / ratio;
  const columns = 2 * Math.ceil(width / 2 / cellSize);
  const rows = 2 * Math.ceil(height / 2 / cellSize);
  const margin = (space: number) => Math.round((space / 2) * ratio) / ratio;
  return {
    columns,
    rows,
    cellPixels,
    cellSize,
    width: columns * cellSize,
    height: rows * cellSize,
    left: margin(width - columns * cellSize),
    top: margin(height - rows * cellSize),
  };
}

function createFields(gl: WebGL2RenderingContext, grid: ReturnType<typeof fitGrid>) {
  const smokeSize = { width: grid.columns, height: grid.rows };
  const flowSize = {
    width: Math.ceil(grid.width / FLOW_CELL_PX),
    height: Math.ceil(grid.height / FLOW_CELL_PX),
  };
  return {
    flow: new SwapTarget(gl, flowSize),
    curl: new TextureTarget(gl, flowSize),
    divergence: new TextureTarget(gl, flowSize),
    pressure: new SwapTarget(gl, flowSize),
    heatAndSmoke: new SwapTarget(gl, smokeSize),
    cells: new TextureTarget(gl, smokeSize, gl.RGBA8),
  };
}

function rgb(hex: string) {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
}
