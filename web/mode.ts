import type { App } from "./app";
import type { Flight } from "./flight/state";

export abstract class Mode {
  abstract readonly flight: Flight;
  paused = false;

  constructor(protected readonly app: App) {}

  abstract enter(): void;
  abstract leave(): void;
  abstract animate(seconds: number, time: number): boolean;

  pause(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    this.app.update();
  }

  togglePause() {
    this.pause(!this.paused);
  }

  toggleJet(_jet: number) {}

  resize() {}
}
