/** Questions that only code inside the page can answer. Injected before the page's own scripts. */
window.probes = {
  buttonRests() {
    const { x, y, width, height } = boxOf("#power");
    const free = findFreeArea();
    return (
      isNear(x + width / 2, free.width / 2, 0.6) &&
      isNear(y + height / 2, free.height / 2, 0.6) &&
      isNear(width, 144, 0.1) &&
      isNear(height, 48, 0.1)
    );
  },

  buttonLiesOnFloor() {
    return ["#power", "#craft .foot"].every((part) => isNear(boxOf(part).bottom, innerHeight, 0.5));
  },

  buttonIsBelow(y) {
    return boxOf("#power").top > y;
  },

  buttonIsRightOf(x) {
    return boxOf("#power").left > x;
  },

  /** Something has pushed or turned it. */
  buttonIsJolted() {
    const { y, height } = boxOf("#power");
    return !isNear(y + height / 2, innerHeight / 2, 2) || height > 52;
  },

  ballFlies() {
    return document.querySelector("#screen").hasAttribute("data-shot");
  },

  /** The place counts from the top left corner of the half that each racer has for itself. */
  hullsAreAt(x, y) {
    return Array.from(document.querySelectorAll(".hull")).every((hull, half) => {
      const box = hull.getBoundingClientRect();
      const right = box.x + box.width / 2 - x;
      const down = box.y + box.height / 2 - (half * innerHeight) / 2 - y;
      return Math.hypot(right, down) < 2;
    });
  },

  isOnTop(selector, x, y) {
    return document.elementFromPoint(x, y).matches(selector);
  },

  /** Its box has changed since it was last fitted. */
  isStretched(selector) {
    const canvas = document.querySelector(selector);
    const box = canvas.getBoundingClientRect();
    return !isNear(canvas.width / box.width, canvas.height / box.height, 0.02);
  },

  captionGlides() {
    const animations = document.querySelector("#caption").getAnimations();
    return animations.some((animation) => animation instanceof CSSTransition);
  },

  drawnTick() {
    const [, , , tick] = window.flightTrace().frames.at(-1) ?? [];
    return tick;
  },

  showsColor(selector, [red, green, blue], box, minPixels = 61) {
    const data = readPixels(selector, box);
    let pixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      const isColor =
        isNear(data[i], red, 12) && isNear(data[i + 1], green, 12) && isNear(data[i + 2], blue, 12);
      if (isColor && data[i + 3] > 200) pixels++;
    }
    return pixels >= minPixels;
  },

  isPainted(selector, box) {
    const data = readPixels(selector, box);
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return true;
    return false;
  },

  /** Asks in every frame from now on, because some things are over before a test can look. */
  watch(probe, ...args) {
    const watched = { seen: false };
    function look() {
      watched.seen = window.probes[probe](...args);
      if (!watched.seen) requestAnimationFrame(look);
    }
    look();
    return watched;
  },
};

/** An open panel lies beside the stage, or below it on a phone. */
function findFreeArea() {
  const { dataset, offsetWidth, offsetHeight } = document.querySelector("#panel");
  const isOpen = ["fly", "review"].includes(dataset.page);
  if (!isOpen) return { width: innerWidth, height: innerHeight };
  if (offsetWidth < innerWidth) return { width: innerWidth - offsetWidth, height: innerHeight };
  return { width: innerWidth, height: innerHeight - offsetHeight };
}

/** Reads a copy, because a WebGL canvas cannot be read itself. */
function readPixels(selector, box) {
  const canvas = document.querySelector(selector);
  const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d");
  copy.drawImage(canvas, 0, 0);
  const whole = canvas.getBoundingClientRect();
  const { x, y, width, height } = box ?? whole;
  const scale = canvas.width / whole.width;
  const area = [x - whole.x, y - whole.y, width, height].map((length) => length * scale);
  return copy.getImageData(...area).data;
}

function boxOf(selector) {
  return document.querySelector(selector).getBoundingClientRect();
}

function isNear(value, target, tolerance) {
  return Math.abs(value - target) < tolerance;
}
