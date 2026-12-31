import type { Point } from "../geometry";
import { PointerDrag } from "../input";
import type { Race } from "./race";

export class Thrower extends PointerDrag {
  held?: Point;
  private half = 0;

  constructor(
    node: HTMLElement,
    private readonly race: Race,
  ) {
    super(node);
  }

  protected start(event: PointerEvent) {
    if (!this.race.isLoaded) return false;
    this.half = this.race.halfOf(event);
    this.race.stop();
    this.move(event);
    return true;
  }

  protected move(event: PointerEvent) {
    this.held = this.race.locate(event, this.half);
    this.race.hold(this.held);
  }

  protected drop() {
    const { held } = this;
    this.held = undefined;
    if (held) this.race.throwFrom(held);
  }

  override cancel() {
    super.cancel();
    if (!this.held) return;
    this.held = undefined;
    this.race.throwFromAnywhere();
  }
}
