import { approach, reducedMotion, Spring } from "../animation";
import { element, layoutBox } from "../dom";
import type { CraftState } from "../flight/state";
import { BUTTON_WIDTH, toPixels } from "../flight/units";
import { clamp, mix, mixPoints, type Point, Pose, shortestTurn } from "../geometry";
import type { PanelFrame } from "./frame";

export const HULL_SCALE = 2;
export const HULL_WIDTH = HULL_SCALE * BUTTON_WIDTH;

export class CloseupCamera {
  pose = new Pose();
  readonly cornerSize = new Spring(20);
  readonly cornerInset = new Spring(20);
  private readonly node = element("closeup");
  private readonly laggingX = new Spring(9);
  private readonly laggingY = new Spring(9);
  private box = layoutBox(this.node);
  private place?: Point;

  get moving() {
    return this.cornerSize.moving || this.cornerInset.moving;
  }

  measure() {
    this.box = layoutBox(this.node);
  }

  step(seconds: number) {
    this.cornerSize.step(seconds);
    this.cornerInset.step(seconds);
  }

  follow(state: CraftState, frame: PanelFrame, seconds: number) {
    const { box, cornerInset, cornerSize } = this;
    const { width, height, cell, safeBottom, isBeside } = frame.layout;
    const { intoPage } = frame;
    const place = mixPoints(this.place ?? box, box, approach(15, seconds));
    const middle = { x: place.x + box.width / 2, y: place.y + box.height / 2 };
    this.place = place;

    const lead = this.leadCamera(toPixels(state), seconds);
    const corner = { x: width - cornerInset.value, y: height - safeBottom - cell / 2 };
    const cornerScale = (0.625 * cell * cornerSize.value) / HULL_WIDTH;
    const openScale = (0.75 * box.width) / HULL_WIDTH;
    this.pose = new Pose(
      mix(corner.x, middle.x, intoPage) + intoPage * lead.x,
      mix(corner.y, middle.y, isBeside ? frame.alongEdge : intoPage) + intoPage * lead.y,
      this.turnTo(-intoPage * shortestTurn(state.angle), seconds),
      mix(cornerScale, openScale, intoPage),
    );
    const { x, y, angle } = this.pose;
    const offset = `${x - middle.x}px,${y - middle.y}px`;
    this.node.style.transform = `translate(${offset}) rotate(${angle}rad)`;
  }

  private leadCamera({ x, y }: Point, seconds: number): Point {
    this.laggingX.target = x;
    this.laggingY.target = y;
    return {
      x: clamp(x - this.laggingX.step(seconds), -8, 8),
      y: clamp(y - this.laggingY.step(seconds), -20, 20),
    };
  }

  private turnTo(angle: number, seconds: number) {
    const turn = shortestTurn(angle - this.pose.angle);
    return this.pose.angle + turn * (reducedMotion.matches ? 1 : approach(40, seconds));
  }
}
