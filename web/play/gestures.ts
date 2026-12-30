import { arrowDirection } from "../dom";
import { clampToButton, Field, type Flight, Kind, PX, type Send } from "../flight/engine";
import { drawAim, drawBall, launchPoint, keyboardShot, type Point, pull, type Shot } from "./aim";

type Sample = Point & { time: number };
type Drag = {
  id: number;
  start: Point;
  at: Point;
  moved: boolean;
  samples: Sample[];
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function releaseVelocity(samples: Sample[], end: Sample): Point | undefined {
  const last = samples.at(-1)!;
  if (end.time - last.time > 32) return;
  let start = last;
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i];
    const age = end.time - sample.time;
    if (age > 64) break;
    start = sample;
    if (age >= 24) break;
  }
  const ms = end.time - start.time;
  const span = distance(start, end);
  if (ms < 4 || span * PX < 3 || (span * 1000) / ms < 0.75) return;
  const scale = Math.min(1000 / ms, 6 / span);
  return { x: (end.x - start.x) * scale, y: (end.y - start.y) * scale };
}

function sample(e: PointerEvent): Sample {
  const v = visualViewport;
  return {
    x: (e.clientX - (v?.offsetLeft ?? 0) - (v?.width ?? innerWidth) / 2) / PX,
    y: ((v?.height ?? innerHeight) / 2 - e.clientY + (v?.offsetTop ?? 0)) / PX,
    time: e.timeStamp,
  };
}

const slop = (e: PointerEvent) => (e.pointerType === "mouse" ? 6 : 11) / PX;

function localGrip(start: Point, pose: Float32Array) {
  const dx = start.x - pose[Field.X];
  const dy = start.y - pose[Field.Y];
  const c = Math.cos(pose[Field.Angle]);
  const s = Math.sin(pose[Field.Angle]);
  return clampToButton(c * dx + s * dy, -s * dx + c * dy);
}

export function gestures(
  power: HTMLElement,
  surface: HTMLCanvasElement,
  pose: Float32Array,
  send: Send,
  notify: (s: string) => void,
) {
  let grip: Drag | undefined;
  let sling: { id: number; shot: Shot } | undefined;
  let aim: Point | undefined;
  let wasm: Flight;

  function release(e?: PointerEvent) {
    if (!grip) return;
    if (grip.moved) {
      const v = e && releaseVelocity(grip.samples, sample(e));
      if (v) send([Kind.Fling, v.x, v.y], e.timeStamp);
      else send([Kind.Release]);
    } else if (e) send([Kind.Power], e.timeStamp);
    grip = undefined;
  }

  function cancel() {
    release();
    sling = aim = undefined;
    surface.classList.remove("aiming");
  }

  function launch({ from, velocity }: Shot, time: number) {
    cancel();
    if (pose[Field.Ball] || (!velocity.x && !velocity.y)) return;
    const p = launchPoint(wasm, from);
    if (p) send([Kind.Shot, p.x, p.y, velocity.x, velocity.y], time);
  }

  window.addEventListener("blur", cancel);
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || aim) cancel();
    },
    true,
  );
  power.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    power.setPointerCapture(e.pointerId);
    const start = sample(e);
    grip = {
      id: e.pointerId,
      start,
      moved: false,
      samples: [start],
      at: localGrip(start, pose),
    };
  };
  power.onpointermove = (e) => {
    if (grip?.id !== e.pointerId) return;
    const samples = grip.samples;
    for (const event of e.getCoalescedEvents?.() ?? []) samples.push(sample(event));
    const p = sample(e);
    samples.push(p);
    if (samples.length > 64) samples.splice(0, samples.length - 64);
    grip.moved ||= distance(p, grip.start) > slop(e);
    if (grip.moved) send([Kind.Grab, p.x, p.y, grip.at.x, grip.at.y], e.timeStamp);
  };
  power.onpointerup = (e) => {
    if (grip?.id === e.pointerId) release(e);
  };
  power.onlostpointercapture = power.onpointercancel = (e) => {
    if (grip?.id === e.pointerId) release();
  };
  power.onclick = (e) => {
    if (e.detail === 0) send([Kind.Power], e.timeStamp);
  };

  surface.onpointerdown = (e) => {
    if (!wasm || grip || sling || pose[Field.Ball] || !e.isPrimary || e.button !== 0) return;
    surface.setPointerCapture(e.pointerId);
    const start = sample(e);
    sling = {
      id: e.pointerId,
      shot: pull(start, start, slop(e)),
    };
    surface.classList.add("aiming");
  };
  surface.onpointermove = (e) => {
    if (sling?.id !== e.pointerId) return;
    sling.shot = pull(sling.shot.from, sample(e), slop(e));
  };
  surface.onpointerup = (e) => {
    if (sling?.id !== e.pointerId) return;
    const shot = pull(sling.shot.from, sample(e), slop(e));
    launch(shot, e.timeStamp);
  };
  surface.onlostpointercapture = surface.onpointercancel = (e) => {
    if (sling?.id === e.pointerId) cancel();
  };
  power.oncontextmenu = surface.oncontextmenu = (e) => e.preventDefault();

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      cancel();
      return;
    }
    const stage = e.target === power || e.target === document.body || e.target === surface;
    if (
      stage &&
      e.key.toLowerCase() === "b" &&
      !e.repeat &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey
    ) {
      if (!wasm || pose[Field.Ball] || grip || sling) return;
      e.preventDefault();
      aim = { x: 0, y: 0 };
      notify("Aim with arrows. Enter shoots. Esc cancels.");
      return;
    }
    if (aim && e.key === "Enter") {
      e.preventDefault();
      launch(keyboardShot(aim), e.timeStamp);
      return;
    }
    const direction = arrowDirection(e.key);
    if (!direction) return;
    if (!aim && (!stage || e.repeat)) return;
    e.preventDefault();
    const { x, y } = direction;
    if (aim) {
      aim.x += x / 5;
      aim.y += y / 5;
    } else send([Kind.Throw, x * 4, y * 4], e.timeStamp);
  });
  return {
    cancel,
    connect(flight: Flight) {
      wasm = flight;
    },
    get aiming() {
      return !!sling || !!aim;
    },
    draw(ctx: CanvasRenderingContext2D) {
      if (pose[Field.Ball]) {
        drawBall(ctx, pose[Field.BallX], pose[Field.BallY]);
      } else if (sling) {
        drawAim(ctx, wasm, sling.shot);
      } else if (aim) {
        drawAim(ctx, wasm, keyboardShot(aim));
      }
    },
  };
}
