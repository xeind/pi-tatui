// A stage for chat animations: a grid of layers, drawn bottom first (background, content, fx). A cell
// a layer leaves empty shows the layers below it, and a glyph with no background keeps the background
// below it. lines() flattens the layers once into rows pi-tui prints, through line.ts.
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Color, TerminalColorMode } from "@earendil-works/pi-tui";
import { type Glyph, glyphsToLine } from "../../tui-bridge/line.ts";

export type Ink = { fg?: Color; bg?: Color; bold?: boolean; underline?: boolean };
/** A glyph's first column (width 1 or 2), or the second column of a wide glyph (width 0). */
type Cell = { char: string; width: 0 | 1 | 2; ink: Ink };

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export class Layer {
  /** Row by row; undefined is an empty, see-through cell. */
  readonly cells: (Cell | undefined)[];
  readonly columns: number;
  readonly rows: number;
  constructor(columns: number, rows: number) {
    this.columns = columns;
    this.rows = rows;
    this.cells = new Array(columns * rows).fill(undefined);
  }

  /** Writes `text` from column `x` of row `y`, cut at the right edge; returns the column after it. */
  put(x: number, y: number, text: string, ink: Ink = {}): number {
    if (y < 0 || y >= this.rows) return x;
    for (const { segment } of graphemes.segment(text)) {
      const width = Math.min(2, visibleWidth(segment)) as 0 | 1 | 2;
      if (width === 0) continue;
      if (x + width > this.columns) break;
      if (x >= 0) {
        this.split(x, y);
        if (width === 2) this.split(x + 1, y);
        this.cells[y * this.columns + x] = { char: segment, width, ink };
        if (width === 2) this.cells[y * this.columns + x + 1] = { char: "", width: 0, ink };
      }
      x += width;
    }
    return x;
  }

  /** Before column `x` is written: the other half of a wide glyph there becomes a space. */
  private split(x: number, y: number): void {
    const i = y * this.columns + x;
    const cell = this.cells[i];
    if (cell?.width === 0) this.cells[i - 1] = { char: " ", width: 1, ink: cell.ink };
    if (cell?.width === 2) this.cells[i + 1] = { char: " ", width: 1, ink: cell.ink };
  }
}

export class Stage {
  private readonly layers: Layer[] = [];
  readonly columns: number;
  readonly rows: number;
  constructor(columns: number, rows: number) {
    this.columns = columns;
    this.rows = rows;
  }

  /** A new layer on top of the ones made before it. */
  layer(): Layer {
    const layer = new Layer(this.columns, this.rows);
    this.layers.push(layer);
    return layer;
  }

  /**
   * Adds `source`'s layers on top of this stage's, each cell moved right by `x` and down by `y`.
   * Cells that land outside this stage are dropped. Returns the layers it added.
   */
  place(source: Stage, x: number, y: number): Layer[] {
    return source.layers.map((from) => {
      const to = this.layer();
      for (let sy = 0; sy < from.rows; sy++) {
        const ty = y + sy;
        if (ty < 0 || ty >= this.rows) continue;
        for (let sx = 0; sx < from.columns; sx++) {
          const tx = x + sx;
          const cell = from.cells[sy * from.columns + sx];
          if (cell && tx >= 0 && tx < this.columns) to.cells[ty * this.columns + tx] = cell;
        }
      }
      return to;
    });
  }

  /** Whether some layer has a cell at column `x` of row `y`. */
  covers(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.columns || y >= this.rows) return false;
    return this.layers.some((layer) => layer.cells[y * this.columns + x] !== undefined);
  }

  /** Every row, the layers flattened: no wider than the stage, nothing after its last glyph. */
  lines(mode: TerminalColorMode): string[] {
    return Array.from({ length: this.rows }, (_, y) => glyphsToLine(this.row(y).map(({ glyph }) => glyph ?? { char: " " }), mode));
  }

  /**
   * Row `y`'s covered stretches: where each run of cells some layer covers starts, how many columns it
   * spans, and its text. What lies between runs is see-through, for drawing over another screen.
   */
  runs(y: number, mode: TerminalColorMode): { x: number; width: number; text: string }[] {
    const runs: { x: number; width: number; glyphs: Glyph[] }[] = [];
    for (const { x, glyph } of this.row(y)) {
      if (!glyph) continue;
      const last = runs.at(-1);
      const width = Math.max(1, visibleWidth(glyph.char));
      if (last && last.x + last.width === x) {
        last.glyphs.push(glyph);
        last.width += width;
      } else runs.push({ x, width, glyphs: [glyph] });
    }
    return runs.map(({ x, width, glyphs }) => ({ x, width, text: glyphsToLine(glyphs, mode) }));
  }

  /** Row `y` up to its last glyph: each glyph with its column, or a see-through column with none. */
  private row(y: number): { x: number; glyph?: Glyph }[] {
    // The top cell of each column, which layer it came from, and the top background under it.
    const top = Array.from({ length: this.columns }, (_, x) => {
      let found: { cell: Cell; layer: number } | undefined;
      let bg: Color | undefined;
      for (let l = this.layers.length - 1; l >= 0 && bg === undefined; l--) {
        const cell = this.layers[l].cells[y * this.columns + x];
        if (!cell) continue;
        found ??= { cell, layer: l };
        bg = cell.ink.bg;
      }
      return found && { ...found, bg };
    });
    let end = top.length;
    while (end > 0 && !top[end - 1]) end--;
    const glyphs: { x: number; glyph?: Glyph }[] = [];
    for (let x = 0; x < end; x++) {
      const here = top[x];
      if (!here) {
        glyphs.push({ x });
        continue;
      }
      const { cell, layer, bg } = here;
      // A wide glyph whose other half lies under a higher layer's cell would show only in part: a space instead.
      const whole = cell.width === 2 ? top[x + 1]?.layer === layer : cell.width === 0 ? top[x - 1]?.layer === layer && top[x - 1]?.cell.width === 2 : true;
      if (cell.width === 0 && whole) continue;
      glyphs.push({ x, glyph: { char: whole ? cell.char : " ", fg: cell.ink.fg, bg, bold: cell.ink.bold, underline: cell.ink.underline } });
    }
    return glyphs;
  }
}
