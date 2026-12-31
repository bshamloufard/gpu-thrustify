import { reducedMotion, smooth } from "../animation";
import { element } from "../dom";
import { Debris } from "../drawing/debris";
import { type Context, drawAt, drawBrackets } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { fitCanvas, pixelRatio, snapToPixel } from "../drawing/pixels";
import type { Flight } from "../flight/state";
import { BUTTON_HEIGHT, BUTTON_WIDTH, fromPixels, MIN_WINDOW_SIDE } from "../flight/units";
import { type Box, clamp, type Point, Pose, type Size } from "../geometry";
import type { Craft } from "./craft";
import { Exhaust } from "./exhaust";
import { PageTiles } from "./page-tiles";
import { PointerWind } from "./pointer-wind";

const FALL_ACCELERATION = 720;

type Actor = {
  craft: Craft;
  flight: Flight;
  middle: Point;
  holdProgress?: number;
};

type Scene = {
  actors: Actor[];
  seconds: number;
  interpolation?: number;
  zoom?: number;
  wallY?: number;
  drawOnFlight?(ctx: Context): void;
  drawOnStage?(ctx: Context): void;
};

export class Stage {
  readonly effectsCanvas = element<HTMLCanvasElement>("effects");
  readonly tiles = new PageTiles();
  readonly debris = new Debris();
  readonly exhaust = Exhaust.create(element<HTMLCanvasElement>("exhaust"), palette);
  area: Box = { x: 0, y: 0, width: 0, height: 0 };
  viewport: Size = { width: 0, height: 0 };
  private readonly screen = element("screen");
  private readonly effectsContext = this.effectsCanvas.getContext("2d")!;
  private readonly tilesContext = element<HTMLCanvasElement>("page-tiles").getContext("2d")!;
  private readonly wind = new PointerWind();
  private ratio = 1;
  private clock = 0;

  constructor() {
    reducedMotion.addEventListener("change", () => this.clear());
  }

  clear() {
    this.tiles.clear();
    this.debris.clear();
    this.exhaust?.clear();
  }

  locate({ clientX, clientY }: PointerEvent) {
    const { x, y } = this.area;
    return fromPixels(this.toCentered({ x: clientX - x, y: clientY - y }));
  }

  toCentered({ x, y }: Point): Point {
    return { x: x - this.area.width / 2, y: y - this.area.height / 2 };
  }

  resize(panel = { right: 0, bottom: 0 }) {
    const { offsetLeft: x, offsetTop: y, width, height } = visualViewport!;
    const free = {
      width: Math.max(MIN_WINDOW_SIDE, width - panel.right),
      height: Math.max(MIN_WINDOW_SIDE, height - panel.bottom),
    };
    const { area, viewport, screen } = this;
    if (x !== area.x || y !== area.y) {
      screen.style.left = x + "px";
      screen.style.top = y + "px";
    }
    if (free.width !== area.width || free.height !== area.height) {
      screen.style.setProperty("--free-width", free.width + "px");
      screen.style.setProperty("--free-height", free.height + "px");
    }
    this.area = { x, y, ...free };
    if (width !== viewport.width || height !== viewport.height || pixelRatio() !== this.ratio)
      this.resizeViewport({ width, height });
  }

  draw(scene: Scene) {
    const { seconds, interpolation = 1, zoom = 1, drawOnFlight, drawOnStage } = scene;
    const { effectsContext: ctx, ratio, viewport } = this;
    const cast = scene.actors.map((actor) => {
      const { x, y } = actor.middle;
      return { ...actor, origin: new Pose(snapToPixel(x), snapToPixel(y), 0, zoom) };
    });
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    for (const { craft, flight, origin } of cast)
      craft.show(flight, origin, interpolation, seconds);
    if (!reducedMotion.matches)
      this.debris.draw(ctx, seconds, FALL_ACCELERATION * gravityDirection(scene), this.area.height);
    for (const { craft, origin, holdProgress } of cast)
      drawAt(ctx, origin, () => drawTarget(ctx, craft.distancePx, zoom, holdProgress));
    if (drawOnFlight) drawAt(ctx, cast[0].origin, () => drawOnFlight(ctx));
    drawOnStage?.(ctx);
    this.tiles.draw(this.tilesContext, seconds, this.area);
    if (!reducedMotion.matches) this.drawExhaust(scene);
  }

  private resizeViewport(viewport: Size) {
    this.viewport = viewport;
    this.ratio = pixelRatio();
    this.screen.style.width = viewport.width + "px";
    this.screen.style.height = viewport.height + "px";
    fitCanvas(this.tilesContext.canvas, viewport);
    fitCanvas(this.effectsCanvas, viewport);
    this.exhaust?.resize(viewport.width, viewport.height, devicePixelRatio);
  }

  private drawExhaust(scene: Scene) {
    const { actors, seconds, zoom = 1, wallY } = scene;
    const { exhaust, area } = this;
    this.clock = (this.clock + seconds) % 600;
    if (!exhaust || exhaust.lost) {
      for (const { craft } of actors) craft.drawFlames(this.effectsContext, this.clock);
    } else if (seconds) {
      exhaust.frame(seconds, {
        width: area.width,
        height: area.height,
        zoom,
        wallY,
        gravityDirection: gravityDirection(scene),
        flames: actors.flatMap(({ craft }) => craft.flames),
        crafts: actors.map(({ craft, flight }) => craft.motion(flight.state)),
        ball: actors[0].craft.effects.ball,
        hand: this.wind.take(area),
      });
    }
  }
}

function gravityDirection({ actors }: Scene) {
  return -Math.sign(actors[0].flight.state.gravity);
}

function drawTarget(ctx: Context, distancePx: number, zoom: number, holdProgress?: number) {
  const isTimed = holdProgress !== undefined;
  const gap = isTimed ? 18 - 8 * holdProgress : 8 + 10 * smooth(distancePx / 300);
  ctx.globalAlpha = isTimed ? 1 : clamp((distancePx - 4) / 30);
  ctx.strokeStyle = palette.ink;
  ctx.lineWidth = 1 / zoom;
  drawBrackets(ctx, BUTTON_WIDTH + gap, BUTTON_HEIGHT + gap, 9, holdProgress);
}
