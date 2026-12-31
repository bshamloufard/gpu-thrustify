import { element } from "../dom";
import { hasModifier } from "../input";

/** Once a key is down, Chrome cannot tell a focus by click from one by key, so remember it. */
export function pauseWithSpace(togglePause: () => void) {
  const panel = element("panel");
  let isFocusedByKey = false;
  panel.addEventListener("focusin", ({ target }) => {
    isFocusedByKey = (target as Element).matches(":focus-visible:not(#outcomes *, #load)");
  });
  panel.addEventListener("focusout", () => (isFocusedByKey = false));

  function press(event: KeyboardEvent) {
    if (event.key !== " " || isFocusedByKey || hasModifier(event)) return;
    event.preventDefault();
    if (event.type === "keydown" && !event.repeat) togglePause();
  }
  window.addEventListener("keydown", press);
  window.addEventListener("keyup", press);
}

export function hideFocusFromPointers() {
  const { classList } = document.documentElement;
  const hide = () => classList.add("pointing");
  const showAgain = ({ key }: KeyboardEvent) => {
    if (/^(Tab|Enter|Arrow)/.test(key)) classList.remove("pointing");
  };
  window.addEventListener("pointerdown", hide, true);
  window.addEventListener("keydown", showAgain, true);
}
