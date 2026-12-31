import type { App } from "../app";
import { element, onClick } from "../dom";
import { Kind } from "../flight/actions";
import { jets } from "../flight/jets";
import { caption } from "./caption";
import { JetButton } from "./jet-button";
import { hideFocusFromPointers, pauseWithSpace } from "./keyboard";
import { LoadControl } from "./load-control";
import type { Page } from "./panel";

const toggleLabels: Record<Page, string> = {
  closed: "Break it",
  fly: "Close",
  race: "Back",
  review: "Back",
};

export class Controls {
  private readonly panelNode = element("panel");
  private readonly toggle = element("panel-toggle");
  private readonly pause = element("pause");
  private readonly resume = element("resume");
  private readonly load: LoadControl;
  private readonly jets: JetButton[];

  constructor(private readonly app: App) {
    const { freeFlight, panel } = app;
    this.load = new LoadControl(panel.closeup, freeFlight);
    this.jets = jets.map((_, jet) => this.createJetButton(jet));

    onClick("gravity", () => freeFlight.apply({ kind: Kind.ReverseGravity }));
    onClick("surprise", () => freeFlight.surprise());
    onClick("shoot", () => freeFlight.shootBall());
    onClick("race", () => app.show("race"));
    onClick("sweep", () => app.testJetFailures());
    onClick("reset", () => freeFlight.restart());
    onClick("step", () => freeFlight.step());
    onClick("pause", () => this.togglePause());
    onClick("resume", () => this.resumeAndMoveFocus());
    pauseWithSpace(() => this.togglePause());
    hideFocusFromPointers();

    const icons = this.panelNode.querySelectorAll<HTMLElement>(".icon-button:not(#panel-toggle)");
    for (const icon of icons) caption.nameOnHover(icon);
    caption.nameOnHover(element("memory"));
    caption.nameOnHover(element("distance"), () => "Pixels from center");
    const showsOwnLabel = () => !this.panelNode.classList.contains("used");
    caption.nameOnHover(this.toggle, () => (showsOwnLabel() ? "" : toggleLabels[panel.page]));
  }

  update() {
    const { app, toggle, pause } = this;
    const { page } = app.panel;
    const { flight, paused } = app.mode;
    const isReview = page === "review";
    if (app.mode === app.freeFlight)
      app.craft.label = flight.state.powered ? "Turn off AI" : "Turn on AI";
    toggle.setAttribute("aria-label", toggleLabels[page]);
    toggle.setAttribute("aria-expanded", String(page !== "closed"));
    const isUpsideDown = app.freeFlight.flight.state.gravity > 0;
    element("gravity").setAttribute("aria-checked", String(isUpsideDown));
    this.jets.forEach((button, jet) => (button.broken = flight.state.isBroken(jet)));
    this.load.update();
    this.panelNode.classList.toggle("paused", paused);
    app.panel.setCornerCells((page === "race" ? 3 : 1) + (paused ? 1 : 0));
    pause.setAttribute("aria-label", paused ? "Play" : "Pause");
    pause.setAttribute("aria-pressed", String(paused));
    element("reset").hidden = paused && !isReview;
    element("step").hidden = !paused || isReview;
    caption.update();
  }

  private togglePause() {
    this.app.mode.togglePause();
    caption.forgetGoneTarget();
  }

  private resumeAndMoveFocus() {
    this.togglePause();
    if (this.resume.matches(":focus-visible")) this.toggle.focus();
    else caption.forgetTarget();
  }

  private createJetButton(jet: number) {
    const { app, panelNode } = this;
    const { closeup } = app.panel;
    const button = new JetButton(jet, () => {
      panelNode.classList.add("taught");
      app.mode.toggleJet(jet);
    });
    const { node } = button;
    node.addEventListener("pointerenter", () => (closeup.pointedJet = jet));
    node.addEventListener("pointerleave", () => (closeup.pointedJet = undefined));
    const isBroken = () => app.mode.flight.state.isBroken(jet);
    caption.nameOnHover(node, () => (isBroken() ? "Repair jet" : "Cut jet"), { moves: true });
    element("closeup").append(node);
    return button;
  }
}
