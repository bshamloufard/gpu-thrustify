export const GRID_SIDE = 16;
export const TILE_COUNT = GRID_SIDE ** 2;

export function brokenJetsAt(tile: number) {
  const column = tile % GRID_SIDE;
  const row = Math.floor(tile / GRID_SIDE);
  return grayCode(column) | (grayCode(row) << 4);
}

function grayCode(n: number) {
  return n ^ (n >> 1);
}
