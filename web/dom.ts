import type { Box } from "./geometry";

export function element<T extends HTMLElement = HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

export function onClick(id: string, act: () => void) {
  element(id).addEventListener("click", act);
}

export function layoutBox(node: HTMLElement): Box {
  const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = node;
  return { x, y, width, height };
}

export function isGone(node: Element) {
  return getComputedStyle(node).visibility === "hidden" || !!node.closest("[inert]");
}
