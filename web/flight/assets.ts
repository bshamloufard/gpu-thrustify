declare global {
  /** The single-file build provides its files as blobs, also inside the worker. */
  var flightAssets: Record<string, string> | undefined;
}

export function assetUrl(name: string) {
  return globalThis.flightAssets?.[name] ?? "./" + name;
}
