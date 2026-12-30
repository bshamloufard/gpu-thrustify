export function element<T extends HTMLElement = HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw Error(`Missing element #${id}`);
  return node as T;
}

const arrows = new Map([
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
  ["ArrowDown", { x: 0, y: -1 }],
  ["ArrowUp", { x: 0, y: 1 }],
]);

export function arrowDirection(key: string) {
  return arrows.get(key);
}

let noticeTimer: number;
export function notify(message: string) {
  const notice = element("notice");
  notice.hidden = false;
  notice.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => (notice.hidden = true), 3000);
}
