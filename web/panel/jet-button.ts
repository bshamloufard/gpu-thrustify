import { jets } from "../flight/jets";
import { haptics } from "../haptics";
import { PointerDrag } from "../input";
import { clockwiseOrder } from "./closeup-jet";

const gridAreas = ["4 / 2", "4 / 7", "1 / 2", "1 / 7", "3 / 1", "3 / 8", "2 / 1", "2 / 8"];

export class JetButton extends PointerDrag {
  private pulled = false;

  constructor(
    jet: number,
    private readonly toggle: () => void,
  ) {
    super(document.createElement("button"));
    this.node.setAttribute("aria-label", jets[jet].label);
    this.node.style.gridArea = gridAreas[jet];
    this.node.style.setProperty("--order", String(clockwiseOrder[jet]));
    haptics.cover(this.node);
    this.node.addEventListener("click", ({ detail }) => {
      const fromKeyboard = detail === 0;
      if (!this.pulled || fromKeyboard) toggle();
    });
  }

  set broken(broken: boolean) {
    this.node.setAttribute("aria-pressed", String(!broken));
  }

  protected start() {
    this.pulled = false;
    return true;
  }

  protected move() {
    if (!this.dragged || this.pulled) return;
    this.pulled = true;
    this.toggle();
  }

  protected drop() {}
}
