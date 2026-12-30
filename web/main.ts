import { element, notify } from "./dom";
import { CONTROL_STEPS, DT, Field, HZ, Kind, load, type Command, type Send } from "./flight/engine";
import { FlightSession } from "./flight/session";
import { Timings } from "./flight/timings";
import { Crowd } from "./gpu";
import { controls } from "./panel/controls";
import { navigation } from "./panel/navigation";
import { download, recordings } from "./panel/recordings";
import { gestures } from "./play/gestures";
import { draw, effects, reduced, resizeStage } from "./play/stage";

async function start() {
  const state = new Float32Array(Field.End);
  // Install input handlers before the first await so a tap during startup survives.
  const early: [Command, number][] = [];
  let dispatch: Send = (command, time = performance.now()) => early.push([command, time]);
  const gesture = gestures(
    element("power"),
    effects,
    state,
    (command, time) => dispatch(command, time),
    notify,
  );
  const menu = navigation();
  const { wasm, weights } = await load();
  gesture.connect(wasm);
  const flight = new FlightSession(wasm, state);
  const timings = new Timings();
  const ui = controls(menu, flight, {
    send: apply,
    restart() {
      gesture.cancel();
      resetFlight();
    },
    step: () => advance(CONTROL_STEPS, 1),
  });
  const screen = element("screen");
  let crowd: Crowd | undefined;
  let copies = 1;

  async function setCopies(count: number) {
    if (![1, 16, 64, 256, 512].includes(count)) return;
    copies = count;
    if (count > 1) {
      crowd ??= new Crowd(wasm, weights, notify);
      await crowd.ready;
      if (copies !== count) return;
    }
    crowd?.reset(count, flight.width, flight.height, state, flight.payload);
  }

  function resetFlight() {
    const { width, height } = resizeStage();
    flight.reset(width, height);
    timings.pending.length = 0;
    delete screen.dataset.shot;
    setCopies(1);
    ui.reset();
    draw(flight, gesture, 1);
    timings.rendered(0, performance.now());
  }

  function apply(command: Command, time = performance.now()) {
    const [kind] = command;
    flight.apply(command);
    timings.pending.push([time, flight.tick]);
    if (kind === Kind.Shot) screen.dataset.shot = "active";
    ui.changed(kind);
    if (copies > 1 && [Kind.Gravity, Kind.Mask, Kind.Load, Kind.Resize].includes(kind))
      setCopies(copies);
  }

  function resize() {
    const { width, height } = resizeStage();
    if (width === flight.width && height === flight.height) return;
    gesture.cancel();
    apply([Kind.Resize, width, height]);
  }

  function advance(steps: number, alpha: number, time = performance.now()) {
    if (steps) {
      flight.advance(steps);
      if (screen.dataset.shot && !state[Field.Ball]) delete screen.dataset.shot;
      if (flight.tick % (HZ / 20) < steps || flight.paused) ui.sample();
    }
    crowd?.draw(steps, alpha);
    if (
      !reduced.matches ||
      gesture.aiming ||
      flight.paused ||
      timings.pending.length ||
      flight.tick % (HZ / 10) < steps
    ) {
      const blend = state[Field.Contact] ? 1 : alpha;
      draw(flight, gesture, blend);
      timings.rendered(steps, time - flight.elapsed - (1 - blend) * DT);
    }
  }

  function frame(time: number) {
    const start = performance.now();
    const steps = flight.stepsDue(time);
    const alpha = steps ? Math.min(1, flight.elapsed / DT) : 1;
    advance(steps, alpha, time);
    timings.record(time, start, flight.tick);
    requestAnimationFrame(frame);
  }

  resetFlight();
  dispatch = apply;
  for (const [command, time] of early) apply(command, time);
  early.length = 0;
  visualViewport?.addEventListener("resize", resize);
  visualViewport?.addEventListener("scroll", resize);
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    flight.resetClock();
    gesture.cancel();
  });
  recordings(state, () => flight.capture());
  element("trace").onclick = () => download("timings.json", timings.capture());
  Object.assign(window, {
    setCopies,
    flightTrace: () => timings.capture(),
    resetTrace: () => timings.reset(),
  });
  requestAnimationFrame(frame);
}

start().catch((error) => {
  notify("Flight could not start. Reload to retry.");
  console.error(error);
});
