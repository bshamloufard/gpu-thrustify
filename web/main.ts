import { App } from "./app";
import { caption } from "./panel/caption";

App.start().catch((error) => {
  caption.say("Flight could not start. Reload to retry.", Infinity);
  console.error(error);
});
