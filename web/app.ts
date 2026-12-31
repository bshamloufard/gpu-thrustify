import { element, isGone } from "./dom";
import type { Send } from "./flight/actions";
import { Engine } from "./flight/engine";
import { CraftState } from "./flight/state";
import { fromPixels } from "./flight/units";
import type { Mode } from "./mode";
import { caption } from "./panel/caption";
import { Controls } from "./panel/controls";
import { connectFiles } from "./panel/files";
import { type Page, Panel } from "./panel/panel";
import { Carry } from "./play/carry";
import { FreeFlight, START_SIZE } from "./play/free-flight";
import { Race } from "./race/race";
import { Review } from "./review/review";
import { Craft } from "./stage/craft";
import { Stage } from "./stage/stage";

const nextPage: Record<Page, Page> = { closed: "fly", fly: "closed", race: "fly", review: "fly" };

export class App {
  readonly craft: Craft;
  readonly panel: Panel;
  readonly freeFlight: FreeFlight;
  private readonly review: Review;
  private readonly modes: Record<Page, Mode>;
  private readonly controls: Controls;
  private readonly toggle = element("panel-toggle");
  private lastFrame = 0;

  static async start() {
    const stage = new Stage();
    stage.resize();
    const place = { x: START_SIZE.width / 2, y: START_SIZE.height / 2 };
    const state = CraftState.waiting(fromPixels(stage.toCentered(place)));
    const actionsWhileLoading: Parameters<Send>[] = [];
    const carry = new Carry(stage, state, (...action) => actionsWhileLoading.push(action));
    let opensPanelOnceLoaded = false;
    element("panel-toggle").onclick = () => (opensPanelOnceLoaded = !opensPanelOnceLoaded);

    const app = new App(stage, await Engine.load(), state, carry);
    const { freeFlight, panel, review } = app;
    panel.measure();
    freeFlight.start();
    carry.send = freeFlight.apply;
    for (const action of actionsWhileLoading) freeFlight.apply(...action);
    if (opensPanelOnceLoaded) app.show("fly");
    connectFiles(review, freeFlight.timings);
    requestAnimationFrame(app.animate);
  }

  private constructor(
    readonly stage: Stage,
    engine: Engine,
    state: CraftState,
    carry: Carry,
  ) {
    this.craft = new Craft(stage, element("craft"));
    const freeFlight = new FreeFlight(this, engine, state, carry);
    const review = new Review(this);
    this.freeFlight = freeFlight;
    this.review = review;
    this.panel = new Panel(review.outcomes);
    this.modes = { closed: freeFlight, fly: freeFlight, race: new Race(this), review };
    this.controls = new Controls(this);

    this.toggle.onclick = () => this.show(nextPage[this.panel.page]);
    window.addEventListener("keydown", ({ key }) => {
      if (key === "Escape" && this.panel.page !== "closed") this.show(nextPage[this.panel.page]);
    });
    window.addEventListener("resize", this.measure);
    visualViewport!.addEventListener("resize", this.measure);
    visualViewport!.addEventListener("scroll", this.measure);
    /** The safe area of a phone can change without any of these events. */
    new ResizeObserver(this.measure).observe(element("panel"));

    exposeToBenchmark(freeFlight);
  }

  get mode() {
    return this.modes[this.panel.page];
  }

  show(page: Page) {
    const { craft, mode, panel, toggle } = this;
    if (page === panel.page) return;
    const next = this.modes[page];
    const focused = element("panel").querySelector(":focus-visible");
    if (next !== mode) mode.leave();
    panel.show(page);
    craft.keepsJetsOut = page === "fly";
    next.enter();
    this.update();
    caption.forgetGoneTarget();
    if (focused && isGone(focused)) toggle.focus();
  }

  testJetFailures() {
    const { freeFlight, review } = this;
    const { state } = freeFlight.flight;
    freeFlight.pause(false);
    if (!state.powered) caption.say("Turn on the AI first");
    else if (!state.ball) review.open(freeFlight.record());
  }

  update() {
    this.controls.update();
  }

  private readonly animate = (time: number) => {
    const started = performance.now();
    const seconds = this.lastFrame ? Math.min(0.1, (time - this.lastFrame) / 1000) : 0;
    this.lastFrame = time;
    this.resize();
    const { mode, panel, freeFlight } = this;
    const hasDrawn = mode.animate(seconds, time);
    if (hasDrawn) panel.draw(seconds, mode.flight);
    const { timings, flight } = freeFlight;
    if (mode === freeFlight) timings.addFrame(time, started, flight.state.tick);
    requestAnimationFrame(this.animate);
  };

  private resize() {
    this.stage.resize(this.panel.takenFromStage);
    this.mode.resize();
  }

  private readonly measure = () => {
    this.resize();
    this.panel.measure();
  };
}

function exposeToBenchmark(freeFlight: FreeFlight) {
  Object.assign(window, {
    setCopies: (count: number) => freeFlight.setCopies(count),
    flightTrace: () => freeFlight.timings.toJSON(),
    resetTrace: () => freeFlight.timings.reset(),
  });
}
