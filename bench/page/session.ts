const query = new URLSearchParams(location.search);
export const [mode, ...nextModes] = query.get("mode")!.split(",");
export const requestedBackends = query.get("variants")!.split(",").filter(Boolean);
let seed = Number(query.get("seed"));

export const epochSeconds = () => Date.now() / 1000;

export async function log(type: string, data: object = {}, label = "") {
  const visible = !document.hidden;
  const response = await fetch("/" + query.get("token"), {
    method: "POST",
    body: JSON.stringify({ type, mode, label, t: epochSeconds(), visible, ...data }),
  });
  if (!response.ok) throw new Error("Local results receiver failed");
  document.querySelector("p")!.textContent = `Thrustify · ${type} ${label}`;
}

export function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = Math.floor((seed / 2 ** 32) * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function openNextMode() {
  if (!nextModes.length) return;
  query.set("mode", nextModes.join(","));
  location.replace("bench.html?" + query);
}
