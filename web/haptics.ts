import { element } from "./dom";
import { clamp } from "./geometry";

/** A tick that waits longer than this for the finger to move no longer fits what is seen. */
const STALE_MS = 150;
const HARD_HIT = 0.5;
/** Far enough that no finger on a phone can cross the middle of the switch by itself. */
const FAR_PX = 5000;

interface Haptics {
  /** A light one, for something the hand does. */
  tick(): void;
  /** Something has struck the button, with a power from 0 to 1. */
  hit(power: number): void;
  /** Makes taps on a button felt. */
  cover(button: HTMLElement): void;
  /** Whether touches on the stage can be felt. */
  setStage(isLive: boolean): void;
}

class Vibration implements Haptics {
  tick() {
    this.vibrate(10);
  }

  hit(power: number) {
    const ms = Math.round(18 + 32 * clamp(power));
    this.vibrate(power > HARD_HIT ? [ms, 40, 14] : ms);
  }

  cover() {}
  setStage() {}

  private vibrate(pattern: number | number[]) {
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(pattern);
  }
}

/**
 * Safari on an iPhone has no vibrate(), but the phone ticks whenever a finger flips a native
 * switch. An invisible one covers the stage and passes touches on to what is below it.
 *
 * - A tap flips it by itself. The end of a drag or of a long press is not felt.
 * - While a finger moves, a jump of the switch to its other side counts as a flip.
 * - With no finger down nothing can be felt. iOS 26.5 has put an end to flips by a script.
 */
class SwitchHaptics implements Haptics {
  private readonly pad = document.createElement("input");
  private side = -1;
  private waiting = 0;
  private waitingSince = 0;

  constructor() {
    const { pad } = this;
    pad.type = "checkbox";
    pad.id = "haptic-pad";
    pad.tabIndex = -1;
    pad.setAttribute("switch", "");
    pad.setAttribute("aria-hidden", "true");
    element("panel").before(pad);

    /** Its labels would give it the focus, which belongs to the button. */
    pad.addEventListener("focus", () => pad.blur());
    pad.addEventListener("pointerdown", (event) => this.passOn(event));
    pad.addEventListener("touchstart", () => this.start(), { passive: true });
    pad.addEventListener("touchmove", () => this.flip(), { passive: true });
    pad.addEventListener("touchend", () => this.end());
    pad.addEventListener("touchcancel", () => this.end());
  }

  tick() {
    this.wait(1);
  }

  hit(power: number) {
    this.wait(power > HARD_HIT ? 2 : 1);
  }

  cover(button: HTMLElement) {
    const label = document.createElement("label");
    label.className = "haptic-label";
    label.htmlFor = this.pad.id;
    button.append(label);
  }

  setStage(isLive: boolean) {
    this.pad.hidden = !isLive;
  }

  private wait(ticks: number) {
    this.waiting = ticks;
    this.waitingSince = performance.now();
  }

  private passOn(event: PointerEvent) {
    const [, below] = document.elementsFromPoint(event.clientX, event.clientY);
    below?.dispatchEvent(new PointerEvent(event.type, event));
  }

  private start() {
    this.pad.checked = true;
    this.moveTo(-1);
  }

  /** WebKit compares the finger with the switch right after this listener. */
  private flip() {
    if (!this.waiting || performance.now() - this.waitingSince > STALE_MS) return;
    this.waiting--;
    this.moveTo(-this.side);
    this.pad.getBoundingClientRect();
  }

  private end() {
    this.pad.style.translate = "";
  }

  private moveTo(side: number) {
    this.side = side;
    this.pad.style.translate = `${side * FAR_PX}px`;
  }
}

const isIPhone = /iPhone/.test(navigator.userAgent);

export const haptics: Haptics = isIPhone ? new SwitchHaptics() : new Vibration();
