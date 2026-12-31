import { distanceBetween, type Point } from "./geometry";

const arrows: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowDown: { x: 0, y: -1 },
  ArrowUp: { x: 0, y: 1 },
};

export function arrowDirection(key: string) {
  return arrows[key];
}

export function hasModifier(event: KeyboardEvent) {
  return event.ctrlKey || event.metaKey || event.altKey;
}

export function isShortcut(event: KeyboardEvent, letter: string) {
  return event.key.toLowerCase() === letter && !event.repeat && !hasModifier(event);
}

export function dragSlop({ pointerType }: PointerEvent) {
  return pointerType === "mouse" ? 6 : 11;
}

export abstract class PointerDrag<T extends HTMLElement = HTMLElement> {
  protected dragged = false;
  private pointer?: number;
  private from = { x: 0, y: 0 };

  constructor(readonly node: T) {
    node.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      this.dragged = false;
      this.from = { x: event.clientX, y: event.clientY };
      const isAccepted = this.start(event);
      if (!isAccepted) return;
      this.pointer = event.pointerId;
      node.setPointerCapture(event.pointerId);
    });
    node.addEventListener("pointermove", (event) => {
      if (event.pointerId !== this.pointer) return;
      const { clientX: x, clientY: y } = event;
      this.dragged ||= distanceBetween({ x, y }, this.from) > dragSlop(event);
      this.move(event);
    });
    node.addEventListener("pointerup", (event) => {
      if (event.pointerId !== this.pointer) return;
      this.pointer = undefined;
      this.drop(event);
    });
    node.addEventListener("lostpointercapture", (event) => {
      if (event.pointerId === this.pointer) this.cancel();
    });
  }

  get holding() {
    return this.pointer !== undefined;
  }

  protected abstract start(event: PointerEvent): boolean;
  protected abstract move(event: PointerEvent): void;
  protected abstract drop(event: PointerEvent): void;

  cancel() {
    this.pointer = undefined;
  }
}
