import { element } from "../dom";
import { Field, HZ, model, PX } from "../flight/engine";
import { jets } from "../flight/jets";

const seconds = 5;

export function instruments(state: Float32Array) {
  element("model").textContent = model;
  const bars = jets.map(({ name: label }, i) => {
    const row = document.createElement("div");
    const name = document.createElement("span");
    const meter = document.createElement("i");
    const fill = document.createElement("b");
    const output = document.createElement("span");
    name.textContent = `${i + 1} · ${label}`;
    meter.append(fill);
    row.append(name, meter, output);
    element("bars").append(row);
    return { row, fill, output };
  });
  const memory = Array.from({ length: 32 }, () => {
    const cell = document.createElement("i");
    element("memory").append(cell);
    return cell;
  });

  const points: { tick: number; error: number }[] = [];
  function sample() {
    const tick = state[Field.Tick];
    if (points.length && tick <= points.at(-1)!.tick) points.pop();
    const error = PX * Math.hypot(state[Field.X], state[Field.Y]);
    points.push({ tick, error });
    while (points[0].tick < tick - seconds * HZ) points.shift();
  }

  function plot() {
    const last = points.at(-1)!;
    const peak = Math.max(...points.map((p) => p.error));
    const y = (value: number) => 80 - (76 * value) / Math.max(peak, 1);
    const x = (tick: number) => 296 - ((last.tick - tick) * 292) / (seconds * HZ);
    const path = points.map((p) => x(p.tick).toFixed(1) + " " + y(p.error).toFixed(1)).join(" L");
    element("line").setAttribute("d", "M" + path);
    element("area").setAttribute("d", `M${path} V80 H${x(points[0].tick)} Z`);
    element("now").setAttribute("cx", "296");
    element("now").setAttribute("cy", String(y(last.error)));
    element("error").textContent = last.error.toFixed(2) + " px";
    element("peak").textContent = "Peak " + peak.toFixed(1) + " px";
  }

  function update(grabbed: boolean) {
    if (element("panel").hidden || element("inspect").hidden) return;
    plot();
    const speed = PX * Math.hypot(state[Field.VelocityX], state[Field.VelocityY]);
    const degrees = 180 / Math.PI;
    const a = state[Field.Angle];
    const tilt = Math.atan2(Math.sin(a), Math.cos(a)) * degrees;
    const spin = state[Field.Spin] * degrees;
    const powered = state[Field.Powered];
    const centered =
      points.at(-1)!.error <= 1 && speed <= 2 && Math.abs(tilt) <= 1 && Math.abs(spin) <= 2;
    let status = "Returning to center";
    if (grabbed) status = "In your hand";
    else if (!powered) status = "AI off";
    else if (state[Field.Contact]) status = "Touching a wall";
    else if (centered) status = state[Field.Held] ? "Holding center" : "Stabilizing";
    else if (
      Math.hypot(state[Field.X], state[Field.Y]) > 0 &&
      state[Field.X] * state[Field.VelocityX] + state[Field.Y] * state[Field.VelocityY] > 0
    )
      status = "Moving away";
    element("status").textContent = status;
    element("status").classList.toggle("steady", !!powered && centered && !grabbed);
    element("speed").textContent = Math.round(speed) + " px/s";
    element("tilt").textContent = tilt.toFixed(1) + "°";
    element("spin").textContent = Math.round(spin) + "°/s";
    element("elapsed").textContent =
      ((state[Field.Tick] - state[Field.Boundary]) / HZ).toFixed(2) + " s";
    element("power-note").textContent = state[Field.Broken]
      ? "Stripes show commands to broken jets. They produce no thrust."
      : "Each bar shows how hard the AI is firing a jet.";
    bars.forEach(({ row, fill, output }, i) => {
      const broken = !!(state[Field.Broken] & (1 << i));
      const request = 100 * state[Field.Requested + i];
      const delivered = broken ? 0 : request;
      row.classList.toggle("broken", broken);
      fill.style.width = request + "%";
      output.textContent = broken ? "Off" : Math.round(delivered) + "%";
      row.title = `Requested ${request.toFixed(1)}% · Delivered ${delivered.toFixed(1)}%`;
      row.setAttribute("aria-label", jets[i].name + " · " + row.title);
    });
    if (element<HTMLDetailsElement>("technical").open) {
      memory.forEach((cell, i) => {
        const value = state[Field.Hidden + i];
        cell.style.background = `rgba(${value < 0 ? "46,99,180" : "226,63,34"},${Math.abs(value)})`;
        cell.title = `h[${i}] = ${value.toFixed(4)}`;
      });
    }
  }
  return {
    sample,
    update,
    reset() {
      points.length = 0;
      sample();
    },
  };
}
