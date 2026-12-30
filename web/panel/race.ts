import { element } from "../dom";
import { DEADLINE, DT, PX } from "../flight/engine";
import { loadRace, pull, type Race, type Throw } from "../flight/race";
import { Lane, seconds } from "./lane";

function verdict({ full, tiny }: Race) {
  if (!full.finish && !tiny.finish) return "Neither made it in 5 seconds";
  if (!full.finish) return "Only Tiny AI made it";
  if (!tiny.finish) return "Only Full AI made it";
  if (full.finish === tiny.finish) return "A perfect tie";
  const gap = Math.abs(full.finish - tiny.finish);
  const winner = full.finish < tiny.finish ? "Full AI" : "Tiny AI";
  const margin = gap < 3 ? Math.round(gap * DT) + " ms" : seconds(gap);
  return winner + " wins by " + margin;
}

function randomThrow(): Throw {
  const angle = Math.random() * Math.PI * 2;
  return pull(2.2 * Math.cos(angle), 1.25 * Math.sin(angle));
}

export function racePanel() {
  const full = new Lane("full");
  const tiny = new Lane("tiny");
  const result = element("race-result");
  const launch = element<HTMLButtonElement>("new-throw");
  const replay = element<HTMLButtonElement>("replay-race");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let simulate: Awaited<ReturnType<typeof loadRace>> | undefined;
  let race: Race | undefined;
  let frame = 0;
  let active = false;
  let drag: number | undefined;

  function play(run: Race, slow = false, delay = 0) {
    cancelAnimationFrame(frame);
    race = run;
    replay.disabled = false;
    result.textContent = slow ? "Replay at half speed" : "Who gets back first?";
    const end = Math.max(run.full.finish || DEADLINE, run.tiny.finish || DEADLINE);
    const start = performance.now() + delay;
    const interval = slow ? 2 * DT : DT;
    const instant = reduced.matches && !slow;
    function draw(now: number) {
      const elapsed = Math.max(0, now - start);
      const tick = instant ? end : Math.min(end, Math.floor(elapsed / interval));
      full.draw(run.full, tick);
      tiny.draw(run.tiny, tick);
      if (tick < end) frame = requestAnimationFrame(draw);
      else result.textContent = verdict(run);
    }
    draw(start);
  }

  async function start(shot: Throw, delay = 0) {
    if (launch.disabled || drag !== undefined) return;
    if (!simulate) {
      launch.disabled = replay.disabled = true;
      result.textContent = "Loading both pilots…";
      try {
        simulate = await loadRace(full.canvas.width, full.canvas.height);
      } catch {
        result.textContent = "Couldn’t load the race";
        launch.textContent = "Retry";
        return;
      } finally {
        launch.disabled = false;
      }
    }
    if (!active) return;
    launch.textContent = "New throw";
    play(simulate(shot), false, delay);
  }

  function position(canvas: HTMLCanvasElement, e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = 0.5 - (e.clientY - rect.top) / rect.height;
    const bound = (v: number, limit: number) => Math.min(limit, Math.max(-limit, v));
    return pull(bound((x * canvas.width) / PX, 2.4), bound((y * canvas.height) / PX, 1.4));
  }

  for (const { canvas } of [full, tiny]) {
    function aim(e: PointerEvent) {
      if (e.pointerId !== drag) return;
      const shot = position(canvas, e);
      full.aim(shot);
      tiny.aim(shot);
    }
    canvas.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary || !simulate || drag !== undefined) return;
      canvas.setPointerCapture(e.pointerId);
      drag = e.pointerId;
      cancelAnimationFrame(frame);
      result.textContent = "Release to launch";
      aim(e);
    };
    canvas.onpointermove = aim;
    canvas.onpointerup = (e) => {
      if (e.pointerId !== drag) return;
      drag = undefined;
      const shot = position(canvas, e);
      start(shot.power < 0.05 ? randomThrow() : shot);
    };
    canvas.onlostpointercapture = (e) => {
      if (e.pointerId !== drag) return;
      drag = undefined;
      if (race && active) play(race);
    };
  }

  launch.onclick = () => start(randomThrow());
  replay.onclick = () => {
    if (race && drag === undefined) play(race, true);
  };

  return (visible: boolean) => {
    active = visible;
    drag = undefined;
    cancelAnimationFrame(frame);
    if (visible) start(pull(-2.1, 1.1), 450);
  };
}
