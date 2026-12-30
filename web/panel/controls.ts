import { instruments } from "./instruments";
import type { navigation } from "./navigation";
import { arrowDirection, element } from "../dom";
import { clampToButton, Field, Kind, type Send } from "../flight/engine";
import { jets } from "../flight/jets";
import type { FlightSession } from "../flight/session";

const panel = element("panel");
const weight = element<HTMLInputElement>("weight");
const mount = element("mount");

interface Actions {
  send: Send;
  restart(): void;
  step(): void;
}

export function controls(
  menu: ReturnType<typeof navigation>,
  flight: FlightSession,
  { send, restart, step }: Actions,
) {
  const { state } = flight;
  const data = instruments(state);
  const refresh = () => data.update(flight.grabbed);
  const reset = element("reset");
  const buttons = jets.map(({ angle, corner }, i) => {
    const jet = document.createElement("button");
    const name = corner + (i < 4 ? " vertical jet" : " side jet");
    jet.title = `${i + 1} · ${name}`;
    jet.setAttribute("aria-label", name);
    jet.innerHTML = `<svg aria-hidden="true" viewBox="0 0 20 20">
      <path d="M10 16V4m-5 5 5-5 5 5"/><path d="m5 5 10 10M5 15 15 5"/>
    </svg>`;
    jet.style.setProperty("--angle", angle + "deg");
    jet.onclick = () => send([Kind.Mask, state[Field.Broken] ^ (1 << i)]);
    element("rig").append(jet);
    return jet;
  });

  function update() {
    const { x, y, mass } = flight.payload;
    const power = state[Field.Powered] ? "Turn off AI" : "Turn on AI";
    element("power").textContent = power;
    element("ai-state").textContent = state[Field.Powered] ? "AI on" : "AI off";
    element("gravity").setAttribute("aria-checked", String(state[Field.Gravity] > 0));
    let working = 0;
    buttons.forEach((jet, i) => {
      const on = !(state[Field.Broken] & (1 << i));
      if (on) working++;
      jet.setAttribute("aria-pressed", String(on));
    });
    element("healthy").textContent = `${working} of ${jets.length} working`;
    const percent = Math.round(100 * mass);
    weight.value = String(percent);
    weight.style.setProperty("--fill", (100 * percent) / Number(weight.max) + "%");
    element("payload").textContent = percent ? "+" + percent + "%" : "0%";
    element("ai-state").hidden = !!mass;
    element("placement").hidden = mount.hidden = !mass;
    const marker = mount.querySelector("i")!;
    marker.style.left = (x + 0.5) * 100 + "%";
    marker.style.top = (0.5 - y * 3) * 100 + "%";
  }

  function pause(on: boolean) {
    flight.paused = on;
    element("pause").textContent = on ? "Resume" : "Pause";
    element("step").hidden = !on;
  }

  menu.ready((inspecting) => {
    if (!inspecting) pause(false);
    refresh();
  });
  reset.onclick = () => {
    menu.close();
    restart();
  };
  element("restart").onclick = restart;
  element("pause").onclick = () => pause(!flight.paused);
  element("step").onclick = step;
  window.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog[open]")) return;
    if (event.key.toLowerCase() === "r" && !event.ctrlKey && !event.metaKey && !event.altKey)
      reset.click();
  });
  element("gravity").onclick = () => send([Kind.Gravity]);
  element("surprise").onclick = () => {
    if (!state[Field.Powered]) send([Kind.Power]);
    const jet = Math.floor(Math.random() * jets.length);
    const mass = (1 + Math.floor(Math.random() * 5)) * 0.05;
    const direction = Math.random() * Math.PI * 2;
    send([Kind.Mask, 1 << jet]);
    send([Kind.Load, Math.random() < 0.5 ? -0.5 : 0.5, 0, mass]);
    send([Kind.Throw, 5.5 * Math.cos(direction), 5.5 * Math.sin(direction)]);
  };
  weightControl(send, flight);

  return {
    sample() {
      data.sample();
      refresh();
    },
    reset() {
      data.reset();
      reset.hidden = true;
      pause(false);
      update();
      refresh();
    },
    changed(kind: Kind) {
      if (kind !== Kind.Resize) reset.hidden = false;
      if (kind === Kind.Grab) return;
      update();
      if (kind === Kind.Power && !state[Field.Powered] && panel.offsetWidth > flight.width / 2)
        menu.close();
      refresh();
    },
  };
}

function weightControl(send: Send, flight: FlightSession) {
  weight.oninput = () => {
    const { x, y } = flight.payload;
    send([Kind.Load, x, y, weight.valueAsNumber / 100]);
  };
  function moveMass(x: number, y: number) {
    const at = clampToButton(x, y);
    send([Kind.Load, at.x, at.y, flight.payload.mass]);
  }
  mount.onpointerdown = (e) => {
    mount.setPointerCapture(e.pointerId);
    place(e);
  };
  function place(e: PointerEvent) {
    if (!mount.hasPointerCapture(e.pointerId)) return;
    const rect = mount.getBoundingClientRect();
    moveMass(
      (e.clientX - rect.left) / rect.width - 0.5,
      (0.5 - (e.clientY - rect.top) / rect.height) / 3,
    );
  }
  mount.onpointermove = place;
  mount.onkeydown = (e) => {
    const direction = arrowDirection(e.key);
    if (!direction) return;
    e.preventDefault();
    const { x, y } = flight.payload;
    moveMass(x + direction.x * 0.05, y + direction.y * 0.05);
  };
}
