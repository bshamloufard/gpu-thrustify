import { reducedMotion } from "../animation";
import { element, isGone } from "../dom";

const MARGIN = 16;
const MESSAGE_MS = 3000;
const NAME_AFTER_TOUCH_MS = 900;
const NAME_WHILE_MOVING_MS = 400;

type Describe = () => string;

class Caption {
  private readonly node = element("caption");
  private readonly panel = element("panel");
  private message = "";
  private resting = "";
  private target?: HTMLElement;
  private describe?: Describe;
  private shownSubject?: string | HTMLElement;
  private messageTimer = 0;
  private leaveTimer = 0;

  say(text: string, ms = MESSAGE_MS) {
    clearTimeout(this.messageTimer);
    this.message = text;
    if (Number.isFinite(ms))
      this.messageTimer = window.setTimeout(() => this.say("", Infinity), ms);
    this.update();
  }

  setRestingText(text = "") {
    this.resting = text;
    if (text) this.describe = undefined;
    this.update();
  }

  nameTarget(node: HTMLElement, describe = () => node.getAttribute("aria-label")!) {
    if (node !== this.target) this.message = "";
    this.setTarget(node, describe);
  }

  forgetTarget() {
    this.setTarget();
  }

  nameOnHover(node: HTMLElement, describe?: Describe, { moves = false } = {}) {
    const enter = ({ pointerType }: PointerEvent) => {
      clearTimeout(this.leaveTimer);
      if (this.target !== node) this.nameTarget(node, describe);
      node.classList.toggle("over", pointerType !== "touch");
    };
    node.addEventListener("pointermove", enter);
    if (moves) node.addEventListener("pointerenter", enter);
    node.addEventListener("pointerdown", () => this.nameTarget(node, describe));
    node.addEventListener("pointerleave", (event) => {
      node.classList.remove("over");
      this.leave(event, moves ? NAME_WHILE_MOVING_MS : 0);
    });
    node.addEventListener("focus", () => {
      if (node.matches(":focus-visible")) this.nameTarget(node, describe);
    });
    node.addEventListener("blur", () => {
      if (this.target === node) this.forgetTarget();
    });
  }

  leave({ pointerType }: PointerEvent, ms = 0) {
    this.leaveTimer = window.setTimeout(
      () => this.forgetTarget(),
      pointerType === "mouse" ? ms : NAME_AFTER_TOUCH_MS,
    );
  }

  /** Safari does not blur what a tap never focused. */
  forgetGoneTarget() {
    if (this.target && isGone(this.target)) this.forgetTarget();
  }

  rewrite() {
    this.shownSubject = undefined;
    this.update();
  }

  update() {
    const { node } = this;
    const local = this.message || this.describe?.();
    const text = local || this.resting;
    const subject = this.message || (local ? this.target : text && node);
    const isNew = subject && subject !== this.shownSubject;
    if (isNew && !reducedMotion.matches)
      node.animate({ clipPath: ["inset(0 100% 0 0)", "inset(0 0 0 0)"] }, 160);
    this.shownSubject = subject;
    const wasEmpty = !node.textContent;
    if (node.textContent !== text) node.textContent = text;
    this.place(local ? this.target : undefined, wasEmpty);
  }

  private setTarget(node?: HTMLElement, describe?: Describe) {
    clearTimeout(this.leaveTimer);
    if (node !== this.target) this.target?.classList.remove("over");
    this.target = node;
    this.describe = describe;
    this.update();
  }

  private place(target: HTMLElement | undefined, wasEmpty: boolean) {
    const { node, panel } = this;
    const { page } = panel.dataset;
    const right = panel.offsetWidth - node.offsetWidth - MARGIN;
    let x = page === "closed" || page === "race" ? right : MARGIN;
    if (target) {
      const box = target.getBoundingClientRect();
      const isStillNamedWhereItWas = !box.width;
      if (isStillNamedWhereItWas) return;
      const middle = box.left + box.width / 2 - panel.getBoundingClientRect().left;
      x = middle - node.offsetWidth / 2;
    }
    const high = page === "fly" && !!target?.closest("#closeup");
    const changesLine = high !== node.classList.contains("high");
    node.classList.toggle("high", high);
    node.style.transition = wasEmpty || changesLine ? "none" : "";
    node.style.transform = `translateX(${Math.round(Math.max(MARGIN, Math.min(right, x)))}px)`;
  }
}

export const caption = new Caption();
