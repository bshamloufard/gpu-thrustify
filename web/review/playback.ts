import { element } from "../dom";
import { DEADLINE, DT, HZ, PX } from "../flight/engine";
import { TRACK_SIZE } from "./protocol";

const canvas = element<HTMLCanvasElement>("paths");
const ctx = canvas.getContext("2d")!;
const scrub = element<HTMLInputElement>("scrub");
const play = element<HTMLButtonElement>("playPath");
const timecode = element("timecode");
const button: [number, number, number, number] = [-PX / 2, -PX / 6, PX, PX / 3];
let frame = 0;

function seek(tick: number) {
  scrub.value = String(tick);
  timecode.textContent = (tick / HZ).toFixed(2) + " / " + DEADLINE / HZ + " s";
}

function pause() {
  cancelAnimationFrame(frame);
  frame = 0;
  play.textContent = scrub.valueAsNumber === DEADLINE ? "Replay" : "Play";
}

scrub.onkeydown = (event) => {
  if (event.key.startsWith("Arrow") || ["Home", "End", "PageUp", "PageDown"].includes(event.key))
    pause();
};
scrub.onpointerdown = pause;

export function resetReplay() {
  seek(0);
  pause();
  scrub.disabled = play.disabled = true;
  play.onclick = scrub.oninput = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function drawTrack(path: Float32Array, tick: number, scale: number, rescue: boolean) {
  const end = tick * 3;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = rescue ? "#e93218" : "#171717";
  ctx.globalAlpha = 0.28;
  ctx.beginPath();
  for (let i = 0; i <= end; i += 3) {
    ctx.lineTo(path[i] * PX, -path[i + 1] * PX);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.translate(path[end] * PX, -path[end + 1] * PX);
  ctx.rotate(-path[end + 2]);
  ctx.beginPath();
  ctx.roundRect(...button, 8);
  if (rescue) {
    ctx.lineWidth = 5 / scale;
    ctx.stroke();
  } else {
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = "500 16px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Turn off AI", 0, 0);
  }
  ctx.restore();
}

export function replay(path: Float32Array, width: number, height: number) {
  pause();
  scrub.disabled = play.disabled = false;
  const scale = Math.min((canvas.width - 12) / width, (canvas.height - 12) / height);
  const pilot = path.subarray(0, TRACK_SIZE);
  const rescue = path.subarray(TRACK_SIZE);

  function draw(tick: number) {
    seek(tick);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(scale, scale);
    ctx.fillStyle = "white";
    ctx.fillRect(-width / 2, -height / 2, width, height);
    ctx.lineWidth = 2 / scale;
    ctx.strokeStyle = "#babab8";
    ctx.setLineDash([7 / scale, 5 / scale]);
    ctx.strokeRect(...button);
    ctx.setLineDash([]);
    drawTrack(pilot, tick, scale, false);
    if (rescue.length) drawTrack(rescue, tick, scale, true);
    ctx.restore();
  }

  function start() {
    const begin = performance.now() - (scrub.valueAsNumber % DEADLINE) * DT;
    play.textContent = "Pause";
    function advance(now: number) {
      const tick = Math.min(DEADLINE, Math.max(0, Math.floor((now - begin) / DT)));
      draw(tick);
      if (tick === DEADLINE) pause();
      else frame = requestAnimationFrame(advance);
    }
    advance(performance.now());
  }

  scrub.oninput = () => {
    pause();
    draw(scrub.valueAsNumber);
  };
  play.onclick = () => (frame ? pause() : start());
  draw(0);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) pause();
  else start();
}
