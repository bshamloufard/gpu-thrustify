import { arrowDirection, element } from "../dom";
import { racePanel } from "./race";

const panel = element("panel");
export function navigation() {
  const showRace = racePanel();
  const screen = element("screen");
  const tools = element("tools");
  const pages = element("pages");
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>("#tabs button"));
  let update: ((inspecting: boolean) => void) | undefined;
  pages.hidden = true;
  panel.setAttribute("aria-busy", "true");
  function expand(on: boolean) {
    panel.classList.toggle("expanded", on);
    element("expand").setAttribute("aria-expanded", String(on));
    element("expand").setAttribute("aria-label", on ? "Shrink panel" : "Expand panel");
  }
  function open(on: boolean) {
    panel.hidden = !on;
    tools.setAttribute("aria-expanded", String(on));
    screen.classList.toggle("panel-open", on);
    if (on) {
      switchTab(tabs[0]);
      tabs[0].focus({ preventScroll: true });
    } else {
      screen.classList.remove("racing");
      showRace(false);
      expand(false);
      update?.(false);
      if (panel.contains(document.activeElement)) tools.focus({ preventScroll: true });
    }
  }
  function switchTab(selected: HTMLButtonElement) {
    for (const tab of tabs) {
      const active = selected === tab;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      element(tab.getAttribute("aria-controls")!).hidden = !active;
    }
    pages.scrollTop = 0;

    const racing = selected.id === "race-tab";
    screen.classList.toggle("racing", racing);
    if (!pages.hidden) showRace(racing);
    expand(racing);
    update?.(selected.id === "inspect-tab");
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => switchTab(tab);
    tab.onkeydown = (e) => {
      const delta = arrowDirection(e.key)?.x;
      if (!delta) return;
      e.preventDefault();
      const next = tabs[(index + delta + tabs.length) % tabs.length];
      next.focus();
      switchTab(next);
    };
  });
  pages.addEventListener(
    "toggle",
    (e) => {
      const item = e.target;
      if (!(item instanceof HTMLDetailsElement) || !item.open) return;
      expand(true);
      update?.(true);
      item.scrollIntoView({ block: "start" });
    },
    true,
  );
  tools.onclick = () => open(panel.hidden);
  element("expand").onclick = () => expand(!panel.classList.contains("expanded"));
  element("close").onclick = () => open(false);

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) open(false);
  });
  return {
    close: () => open(false),
    ready(onChange: typeof update) {
      update = onChange;
      pages.hidden = false;
      panel.removeAttribute("aria-busy");
      if (screen.classList.contains("racing")) showRace(true);
    },
  };
}
