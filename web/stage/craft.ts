import { FRAME_SECONDS, reducedMotion, smooth } from "../animation";
import { craftSvg, exits } from "../drawing/craft-shape";
import { drawFlame } from "../drawing/flame";
import { LoadTiles } from "../drawing/load-tiles";
import { type Context, drawAt } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { fitCanvas } from "../drawing/pixels";
import type { Load } from "../flight/actions";
import type { CraftState, Flight } from "../flight/state";
import { BUTTON_HEIGHT, BUTTON_WIDTH, toPixels } from "../flight/units";
import { clamp, Pose } from "../geometry";
import type { Flame } from "./exhaust";
import { FlightEffects } from "./flight-effects";
import type { Stage } from "./stage";

const GLIDE_SECONDS = 0.34;
/** The transition of an unfolding nozzle in stage.css. */
const UNFOLD_SECONDS = 0.09;

export class Craft {
  keepsJetsOut = false;
  pointedJet?: number;
  flames: Flame[] = [];
  distancePx = 0;
  readonly effects: FlightEffects;
  private pose = new Pose();
  private glideStart = this.pose;
  private glideAge = GLIDE_SECONDS;
  private unfolded = false;
  private unfoldedAge = 0;
  private readonly hull: HTMLElement;
  private readonly nozzles: Element[];
  private readonly loadCanvas = document.createElement("canvas");
  private readonly loadTiles = new LoadTiles();

  constructor(
    stage: Stage,
    readonly node: HTMLElement,
  ) {
    this.effects = new FlightEffects(stage);
    this.hull = node.querySelector(".hull")!;
    node.insertAdjacentHTML("afterbegin", craftSvg);
    this.nozzles = Array.from(node.querySelectorAll("g"));
    this.loadCanvas.className = "load";
    node.append(this.loadCanvas);
  }

  set label(text: string) {
    if (this.hull.textContent !== text) this.hull.textContent = text;
  }

  glide(from: Craft = this) {
    this.glideStart = from.pose;
    this.glideAge = 0;
    this.effects.forget();
  }

  show(flight: Flight, origin: Pose, interpolation: number, seconds: number) {
    const { state, previous, load } = flight;
    const animationSeconds = seconds || FRAME_SECONDS;
    const pose = previous.pose.towards(state.pose, interpolation);
    const offset = toPixels(pose);
    const { x, y } = origin.fromLocal(offset);
    this.glideAge += animationSeconds;
    const arrived = reducedMotion.matches ? 1 : smooth(this.glideAge / GLIDE_SECONDS);
    this.pose = this.glideStart.towards(new Pose(x, y, -pose.angle, origin.scale), arrived);
    if (arrived === 1) this.glideStart = this.pose;
    this.distancePx = Math.hypot(offset.x, offset.y);

    const unrest = state.unrest(this.distancePx / BUTTON_WIDTH);
    this.unfolded = state.powered && (this.keepsJetsOut || unrest > (this.unfolded ? 0.03 : 0.25));
    this.unfoldedAge = this.unfolded ? this.unfoldedAge + animationSeconds : 0;
    const burn = clamp(unrest) * arrived * clamp((2 * this.unfoldedAge) / UNFOLD_SECONDS - 1);
    this.flames = this.findFlames(state, burn);
    this.updateNode(state);
    this.drawLoad(load, animationSeconds);
    if (!reducedMotion.matches) this.effects.show(this.pose, flight, origin, seconds);
  }

  drawFlames(ctx: Context, seconds: number) {
    drawAt(ctx, this.pose, () => {
      this.flames.forEach(({ thrust, broken }, jet) => {
        if (thrust > 0.02)
          drawFlame(ctx, exits[jet], { thrust, reach: 96, pitch: 4, seconds, hollow: broken });
      });
    });
  }

  motion({ velocity, spin }: CraftState) {
    const { x, y, angle } = this.pose;
    const { x: vx, y: vy } = toPixels(velocity);
    return { x, y, vx, vy, angle, spin: -spin };
  }

  private findFlames(state: CraftState, burn: number): Flame[] {
    const { x: vx, y: vy } = toPixels(state.velocity);
    return exits.map((exit, jet) => {
      const broken = state.isBroken(jet);
      const { x: dx, y: dy } = this.pose.rotate({ x: exit.dx, y: exit.dy });
      const thrust = clamp(state.command[jet] * burn) ** 1.5 * (broken ? 0.5 : 1);
      return { ...this.pose.fromLocal(exit), vx, vy, dx, dy, thrust, broken };
    });
  }

  private updateNode(state: CraftState) {
    const { x, y, angle, scale } = this.pose;
    this.node.style.transform = `translate(${x}px,${y}px) rotate(${angle}rad) scale(${scale})`;
    this.node.classList.toggle("unfolded", this.unfolded);
    this.node.classList.toggle("dead", !state.powered);
    this.nozzles.forEach((nozzle, jet) => {
      nozzle.classList.toggle("lost", state.isBroken(jet));
      nozzle.classList.toggle("near", jet === this.pointedJet);
    });
  }

  private drawLoad(load: Load, seconds: number) {
    const canvas = this.loadCanvas;
    const resized = fitCanvas(canvas, { width: BUTTON_WIDTH, height: BUTTON_HEIGHT });
    if (!this.loadTiles.step(load, seconds) && !resized) return;
    const ctx = canvas.getContext("2d")!;
    const { width, height } = canvas;
    const scale = width / BUTTON_WIDTH;
    ctx.setTransform(scale, 0, 0, scale, width / 2, height / 2);
    ctx.clearRect(-BUTTON_WIDTH / 2, -BUTTON_HEIGHT / 2, BUTTON_WIDTH, BUTTON_HEIGHT);
    ctx.fillStyle = palette.you;
    this.loadTiles.draw(ctx, BUTTON_WIDTH);
  }
}
