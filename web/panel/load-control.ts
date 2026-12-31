import { secondsSince } from "../animation";
import { element } from "../dom";
import { LOAD_COLUMNS } from "../drawing/load-tiles";
import { Kind, type Load, MAX_LOAD_MASS, TAP_MASS } from "../flight/actions";
import { BUTTON_INERTIA, BUTTON_WIDTH, clampToButton } from "../flight/units";
import { clamp, type Point } from "../geometry";
import { arrowDirection, PointerDrag } from "../input";
import type { FreeFlight } from "../play/free-flight";
import { caption } from "./caption";
import type { Closeup } from "./closeup";

const HELD_MASS_PER_SECOND = 0.3;
const TAP_SECONDS = 0.3;
const LANDING_SPEED = 9;

type Hold = { grip: Point; startMass: number; startedAt: number; removesOnTap: boolean };

export class LoadControl extends PointerDrag {
  private hold?: Hold;

  constructor(
    private readonly closeup: Closeup,
    private readonly freeFlight: FreeFlight,
  ) {
    super(element("load"));
    this.node.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "touch") closeup.pointer = pointOnPanel(event);
      caption.update();
    });
    this.node.addEventListener("pointerleave", () => (closeup.pointer = undefined));
    this.node.addEventListener("keydown", (event) => this.press(event));
    caption.nameOnHover(this.node, () => this.describe(), { moves: true });
  }

  update() {
    const { node, load } = this;
    node.setAttribute("aria-valuenow", String(percent(load)));
    node.setAttribute("aria-valuetext", load.mass ? describePlace(load) : "None");
  }

  protected start(event: PointerEvent) {
    const { closeup, load } = this;
    const place = closeup.locate(pointOnPanel(event));
    const isOnLoad = closeup.isOnLoad(place, load);
    const grip = isOnLoad ? { x: load.x - place.x, y: load.y - place.y } : { x: 0, y: 0 };
    const startMass = load.mass || TAP_MASS;
    this.hold = { grip, startMass, startedAt: performance.now(), removesOnTap: isOnLoad };
    closeup.hand = "holds";
    if (!isOnLoad) this.put(place, startMass);
    this.grow();
    return true;
  }

  protected move(event: PointerEvent) {
    const { closeup, hold } = this;
    if (!hold || !this.dragged) return;
    const { x, y } = closeup.locate(pointOnPanel(event));
    const isOffHull = Math.abs(x) > 0.6 || Math.abs(y) > 0.27;
    closeup.hand = isOffHull ? "removes" : "holds";
    if (!isOffHull) this.put({ x: x + hold.grip.x, y: y + hold.grip.y }, this.load.mass);
  }

  protected drop() {
    const removes = this.dragged ? this.closeup.hand === "removes" : this.hold?.removesOnTap;
    if (removes) this.put(this.load, 0);
    this.cancel();
  }

  override cancel() {
    super.cancel();
    this.hold = this.closeup.hand = undefined;
    caption.update();
  }

  private get load() {
    return this.freeFlight.flight.load;
  }

  private readonly grow = () => {
    const { hold } = this;
    if (!hold || this.dragged) return;
    const seconds = secondsSince(hold.startedAt) - TAP_SECONDS;
    if (seconds > 0) {
      const added = Math.floor(50 * HELD_MASS_PER_SECOND * seconds) / 50;
      const mass = Math.min(MAX_LOAD_MASS, hold.startMass + added);
      hold.removesOnTap = false;
      this.closeup.hand = mass < MAX_LOAD_MASS ? "adds" : "holds";
      this.put(this.load, mass);
      caption.update();
    }
    requestAnimationFrame(this.grow);
  };

  private put(at: Point, mass: number) {
    const { load, freeFlight } = this;
    const place = clampToButton({ x: snapToTile(at.x), y: snapToTile(at.y) });
    const isInPlace = place.x === load.x && place.y === load.y;
    if (mass === load.mass && (!mass || isInPlace)) return;
    freeFlight.apply({ kind: Kind.Load, load: { ...place, mass } });
    const added = mass - load.mass;
    if (added < TAP_MASS) return;
    const givesWay = added * (1 + place.x ** 2 / BUTTON_INERTIA);
    freeFlight.knock(place, { x: 0, y: (-LANDING_SPEED * givesWay) / (1 + givesWay) });
  }

  private press(event: KeyboardEvent) {
    const { load } = this;
    const { x = 0, y = 0 } = arrowDirection(event.key) ?? {};
    const place = load.mass ? load : { x: 0, y: 0 };
    if (y) this.put(place, clamp(Math.round(20 * load.mass + y) / 20, 0, MAX_LOAD_MASS));
    else if (x) this.put({ x: place.x + x / 18, y: place.y }, load.mass);
    else if (event.key === "Enter") this.put(place, load.mass ? 0 : TAP_MASS);
    else return;
    event.preventDefault();
  }

  private describe() {
    const { closeup, load } = this;
    const { hand, pointer } = closeup;
    if (hand === "removes") return "Remove weight";
    if (!hand && !load.mass) return "Hold to add weight";
    const isPointedAt = !hand && pointer;
    if (!isPointedAt) return `${percent(load)}% weight`;
    return closeup.isOnLoad(closeup.locate(pointer), load) ? "Remove weight" : "Move weight here";
  }
}

function pointOnPanel({ clientX, clientY }: PointerEvent): Point {
  const { left, top } = element("panel").getBoundingClientRect();
  return { x: clientX - left, y: clientY - top };
}

function snapToTile(place: number) {
  return Math.round(LOAD_COLUMNS * place) / LOAD_COLUMNS;
}

function percent({ mass }: Load) {
  return Math.round(100 * mass);
}

function describePlace(load: Load) {
  const right = Math.round(BUTTON_WIDTH * load.x);
  const up = Math.round(BUTTON_WIDTH * load.y);
  const words = [`${percent(load)}%`];
  if (right) words.push(`${Math.abs(right)} px ${right > 0 ? "right" : "left"}`);
  if (up) words.push(`${Math.abs(up)} px ${up > 0 ? "up" : "down"}`);
  return words.join(", ");
}
