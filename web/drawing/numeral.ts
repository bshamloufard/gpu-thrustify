import { approach } from "../animation";
import { clamp, type Point } from "../geometry";
import { type Context, drawSquare, type Reveal } from "./marks";

const ROWS = 7;
const DIGITS = 4;
const COLUMNS = 6 * DIGITS - 1;
const SECONDS_PER_READING = 1 / 12;

const glyphs: Record<string, { columns: number; rows: number[] }> = {
  "0": { columns: 5, rows: [14, 17, 17, 17, 17, 17, 14] },
  "1": { columns: 5, rows: [4, 12, 4, 4, 4, 4, 14] },
  "2": { columns: 5, rows: [30, 1, 1, 14, 16, 16, 31] },
  "3": { columns: 5, rows: [30, 1, 1, 14, 1, 1, 30] },
  "4": { columns: 5, rows: [17, 17, 17, 15, 1, 1, 1] },
  "5": { columns: 5, rows: [31, 16, 16, 30, 1, 1, 30] },
  "6": { columns: 5, rows: [14, 16, 16, 30, 17, 17, 14] },
  "7": { columns: 5, rows: [31, 1, 1, 2, 4, 4, 4] },
  "8": { columns: 5, rows: [14, 17, 17, 14, 17, 17, 14] },
  "9": { columns: 5, rows: [14, 17, 17, 15, 1, 1, 14] },
  ".": { columns: 1, rows: [0, 0, 0, 0, 0, 0, 1] },
};

type Placement = Point & { pitch: number };

export class Numeral {
  private readonly sizes = new Float32Array(COLUMNS * ROWS);
  private text = "";
  private age = Infinity;

  draw(
    ctx: Context,
    text: string,
    { x: left, y: top, pitch }: Placement,
    seconds: number,
    reveal: Reveal,
  ) {
    this.age += seconds;
    if (this.age > SECONDS_PER_READING) {
      this.text = text;
      this.age = 0;
    }
    const lit = this.litCells();
    const ease = approach(22, seconds);
    this.sizes.forEach((size, cell) => {
      this.sizes[cell] = size + (Number(lit.has(cell)) - size) * ease;
      const x = left + ((cell % COLUMNS) + 0.5) * pitch;
      const y = top + (Math.floor(cell / COLUMNS) + 0.5) * pitch;
      const share = clamp(0.13 + 0.87 * this.sizes[cell]);
      drawSquare(ctx, x, y, share * (pitch - 1) * reveal(x, y));
    });
  }

  private litCells() {
    const lit = new Set<number>();
    let left = 0;
    for (const character of this.text) {
      const { columns, rows } = glyphs[character];
      rows.forEach((bits, row) => {
        for (let column = 0; column < columns; column++)
          if (bits & (1 << (columns - 1 - column))) lit.add(row * COLUMNS + left + column);
      });
      left += columns + 1;
    }
    return lit;
  }
}
