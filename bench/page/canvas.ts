import { BUTTON_HEIGHT, BUTTON_WIDTH } from "../../web/flight/units";
import { drawButtonSprite } from "../../web/gpu/button-sprite";
import { PoseWord, VIEWPORT } from "./workloads";

const HALF_DIAGONAL_PX = 76;

export class ButtonCanvas {
  readonly element = document.querySelector<HTMLCanvasElement>("#canvas2d")!;
  private readonly context = this.element.getContext("2d")!;
  private readonly sprite = drawButtonSprite(1);

  draw(poses: Float32Array) {
    const { context, sprite } = this;
    const { width, height } = VIEWPORT;
    context.resetTransform();
    context.clearRect(0, 0, width, height);
    let lastX = Infinity;
    let lastY = Infinity;
    let lastSine = 0;
    let lastCosine = 0;
    for (let i = 0; i < poses.length; i += PoseWord.Size) {
      const x = poses[i + PoseWord.X] * BUTTON_WIDTH;
      const y = poses[i + PoseWord.Y] * BUTTON_WIDTH;
      const angle = poses[i + PoseWord.Angle];
      const sine = Math.sin(angle);
      const cosine = Math.cos(angle);
      const cornerShift =
        Math.abs(x - lastX) +
        Math.abs(y - lastY) +
        HALF_DIAGONAL_PX * (Math.abs(sine - lastSine) + Math.abs(cosine - lastCosine));
      if (cornerShift < 0.125) continue;
      lastX = x;
      lastY = y;
      lastSine = sine;
      lastCosine = cosine;
      context.setTransform(cosine, -sine, sine, cosine, width / 2 + x, height / 2 - y);
      context.drawImage(sprite, -BUTTON_WIDTH / 2, -BUTTON_HEIGHT / 2);
    }
  }
}
