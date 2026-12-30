// The single-file build supplies local blob URLs, including inside its worker.
export function asset(name: string): string {
  const host = globalThis as typeof globalThis & {
    flightAssets?: Record<string, string>;
  };
  return host.flightAssets?.[name] ?? "./" + name;
}
