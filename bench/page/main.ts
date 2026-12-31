import { type Backends, loadBackends } from "./backends";
import { recordClock } from "./clock";
import { measureBaseline } from "./modes/baseline";
import { compareVariants, confirmVariants, measureCore, measureSerialWasm } from "./modes/compute";
import { measureFrames, measureSustainedFrames } from "./modes/frames";
import { checkIntegration } from "./modes/integration";
import { measurePower } from "./modes/power";
import { measureSite } from "./modes/site";
import { log, mode, openNextMode } from "./session";

const SITE_MODES: Record<string, () => Promise<void>> = {
  baseline: measureBaseline,
  integration: checkIntegration,
  ui: measureSite,
};

const BACKEND_MODES: Record<string, (backends: Backends, displayHz: number) => Promise<void>> = {
  tune: compareVariants,
  confirm: confirmVariants,
  core: measureCore,
  serial: measureSerialWasm,
  frames: measureFrames,
  sustained: measureSustainedFrames,
  power: measurePower,
};

async function runMode() {
  const displayHz = await recordClock();
  if (mode in SITE_MODES) return SITE_MODES[mode]();
  const backends = await loadBackends();
  try {
    await BACKEND_MODES[mode](backends, displayHz);
  } finally {
    backends.batch.destroy();
  }
}

try {
  await runMode();
  await log("done");
  openNextMode();
} catch (error) {
  await log("error", { error: String(error), stack: (error as Error).stack });
}
