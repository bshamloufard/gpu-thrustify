import { clamp } from "./geometry";

export const FRAME_SECONDS = 1 / 60;
export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

export function smooth(progress: number) {
  const share = clamp(progress);
  return share ** 2 * (3 - 2 * share);
}

export function approach(rate: number, seconds: number) {
  return 1 - Math.exp(-rate * seconds);
}

export function secondsSince(moment: number) {
  return (performance.now() - moment) / 1000;
}

abstract class Animated {
  value = 0;
  target = 0;

  get moving() {
    return this.value !== this.target;
  }

  jump(value: number) {
    this.value = this.target = value;
  }

  abstract step(seconds: number): number;
}

/** The exact solution of a critically damped spring. */
export class Spring extends Animated {
  private velocity = 0;

  constructor(private readonly rate: number) {
    super();
  }

  override jump(value: number) {
    super.jump(value);
    this.velocity = 0;
  }

  step(seconds: number) {
    const offset = this.value - this.target;
    const drive = this.velocity + this.rate * offset;
    const decay = Math.exp(-this.rate * seconds);
    this.value = this.target + (offset + drive * seconds) * decay;
    this.velocity = (this.velocity - this.rate * drive * seconds) * decay;
    const still = Math.abs(this.value - this.target) + Math.abs(this.velocity) / 60 < 5e-4;
    if (still || reducedMotion.matches) this.jump(this.target);
    return this.value;
  }
}

type Departure = {
  target: number;
  seconds: number;
  wait: number;
  launchSpeed: number;
};

export class Glide extends Animated {
  private next?: Departure;
  private start = 0;
  private speed = 0;
  private age = 0;
  private duration = 0;

  override get moving() {
    return super.moving || !!this.next;
  }

  override jump(value: number) {
    super.jump(value);
    this.start = value;
    this.next = undefined;
    this.duration = this.age = this.speed = 0;
  }

  moveTo(target: number, seconds: number, { wait = 0, launchSpeed = 0 } = {}) {
    if (target === (this.next?.target ?? this.target)) return;
    this.next = { target, seconds, wait, launchSpeed };
    if (reducedMotion.matches) this.jump(target);
  }

  step(seconds: number) {
    if (this.next) {
      this.next.wait -= seconds;
      if (this.next.wait <= 0) this.depart(this.next, seconds);
    }
    this.age += seconds;
    if (this.age >= this.duration) this.value = this.target;
    else this.value = this.at(this.age / this.duration).value;
    return this.value;
  }

  private depart({ target, seconds, wait, launchSpeed }: Departure, sinceLastStep: number) {
    const way = target - this.value;
    const limit = 2 * Math.abs(way);
    const speed = this.currentSpeed();
    this.speed = Math.abs(speed) > 0.01 ? clamp(speed * seconds, -limit, limit) : launchSpeed * way;
    const turnsAround = this.speed * way < 0;
    if (turnsAround) this.speed *= 0.3;
    this.start = this.value;
    this.target = target;
    this.duration = seconds;
    this.age = Math.max(0, -wait - sinceLastStep);
    this.next = undefined;
  }

  private currentSpeed() {
    if (!this.duration) return 0;
    return this.at(Math.min(1, this.age / this.duration)).slope / this.duration;
  }

  /** A quintic that begins with the given speed and ends at rest. */
  private at(progress: number) {
    const way = this.target - this.start;
    const cubic = 10 * way - 6 * this.speed;
    const quartic = 8 * this.speed - 15 * way;
    const quintic = 6 * way - 3 * this.speed;
    const squared = progress * progress;
    return {
      value:
        this.start +
        progress * (this.speed + squared * (cubic + progress * (quartic + progress * quintic))),
      slope: this.speed + squared * (3 * cubic + progress * (4 * quartic + progress * 5 * quintic)),
    };
  }
}
