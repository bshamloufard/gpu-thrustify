export async function requestAppleAdapter() {
  const adapter = await navigator.gpu?.requestAdapter({ forceFallbackAdapter: false });
  if (!adapter) throw new Error("WebGPU unavailable");
  const { vendor, architecture, device, description, isFallbackAdapter } = adapter.info;
  const features = Array.from(adapter.features).sort();
  const info = { vendor, architecture, name: device, description, isFallbackAdapter, features };
  const isApple = vendor.toLowerCase() === "apple" && isFallbackAdapter === false;
  if (!isApple || /swiftshader|llvmpipe|software|emulat/i.test(JSON.stringify(info))) {
    throw new Error("Rejected unverified Apple GPU " + JSON.stringify(info));
  }
  return { adapter, info };
}

export class AppleGPU {
  private error?: Error;

  constructor(readonly device: GPUDevice) {
    device.addEventListener("uncapturederror", (event) => {
      this.error = Error(event.error.message);
    });
    device.lost.then(({ reason, message }) => {
      if (reason !== "destroyed") this.error = Error("GPU lost: " + message);
    });
  }

  async finished() {
    await this.device.queue.onSubmittedWorkDone();
    if (this.error) throw this.error;
  }
}
