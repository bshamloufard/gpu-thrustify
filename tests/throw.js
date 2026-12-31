/** Replaces web/main.ts. Here the flight follows the times of the events, not the screen. */
import { element } from "../web/dom";
import { Kind } from "../web/flight/actions";
import { Engine } from "../web/flight/engine";
import { LiveFlight } from "../web/flight/live-flight";
import { Recording } from "../web/flight/recording";
import { CraftState } from "../web/flight/state";
import { DEADLINE_TICKS, TICK_MS } from "../web/flight/units";
import { Carry } from "../web/play/carry";
import { Stage } from "../web/stage/stage";

const stage = new Stage();
const engine = await Engine.load();
const flight = new LiveFlight(engine, new CraftState());
const carry = new Carry(stage, flight.state, applyInTime);
let pressedAt = 0;
carry.node.addEventListener("pointerdown", ({ timeStamp }) => (pressedAt = timeStamp));
stage.resize();
element("craft").style.transform = `translate(${innerWidth / 2}px, ${innerHeight / 2}px)`;
Object.assign(window, { startFlight, lastAction, replay });

function applyInTime(action, time = performance.now()) {
  const tick = Math.floor((time - pressedAt) / TICK_MS);
  flight.advance(Math.max(0, tick - flight.state.tick));
  flight.apply(action);
}

function startFlight() {
  flight.start(stage.area);
}

function lastAction() {
  const [, kind] = flight.record().toJSON().events.at(-1);
  return { [Kind.Fling]: "fling", [Kind.Release]: "release" }[kind];
}

/** Without the impulse only the spring between hand and button has pulled. */
function replay(withImpulse) {
  const file = flight.record().toJSON();
  if (!withImpulse) {
    const [tick] = file.events.pop();
    file.events.push([tick, Kind.Release, 0, 0, 0, 0]);
    delete file.observed;
  }
  Recording.parse(JSON.stringify(file)).replay(engine);
  const { velocity, spin } = engine.read();
  let peak = 0;
  for (let tick = 0; tick < DEADLINE_TICKS; tick++) {
    engine.step(1);
    peak = Math.max(peak, engine.read().distancePx);
  }
  return { peak, vx: velocity.x, vy: velocity.y, spin };
}
