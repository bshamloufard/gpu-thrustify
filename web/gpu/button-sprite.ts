import { BUTTON_HEIGHT, BUTTON_WIDTH } from "../flight/units";

export function drawButtonSprite(scale: number) {
  const canvas = document.createElement("canvas");
  canvas.width = BUTTON_WIDTH * scale;
  canvas.height = BUTTON_HEIGHT * scale;
  const context = canvas.getContext("2d")!;
  context.scale(scale, scale);
  context.fillStyle = "#0c0c0c";
  context.fillRect(0, 0, BUTTON_WIDTH, BUTTON_HEIGHT);
  context.fillStyle = "white";
  context.font = '500 16px "Helvetica Neue", Helvetica, Arial, sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("Turn off AI", BUTTON_WIDTH / 2, BUTTON_HEIGHT / 2);
  return canvas;
}

export function createButtonTexture(device: GPUDevice) {
  const sprite = drawButtonSprite(2);
  const size = [sprite.width, sprite.height];
  const texture = device.createTexture({
    size,
    format: "rgba8unorm",
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture(
    { source: sprite },
    { texture, premultipliedAlpha: true },
    size,
  );
  return texture;
}
