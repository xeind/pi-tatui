// A stage for chat animations: a grid of layers, drawn bottom first (background, content, fx). A cell
// a layer leaves empty shows the layers below it, and a glyph with no background keeps the background
// below it. lines() flattens the layers once into rows pi-tui prints, through line.ts.
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Color, TerminalColorMode } from "@earendil-works/pi-tui";
import { type Glyph, glyphsToLine } from "../../tui-bridge/line.ts";

export type Ink = { fg?: Color; bg?: Color; bold?: boolean };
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

  /** Every row, the layers flattened: no wider than the stage, nothing after its last glyph. */
  lines(mode: TerminalColorMode): string[] {
    return Array.from({ length: this.rows }, (_, y) => glyphsToLine(this.row(y), mode));
  }

  private row(y: number): Glyph[] {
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
    const glyphs: Glyph[] = [];
    for (let x = 0; x < end; x++) {
      const here = top[x];
      if (!here) {
        glyphs.push({ char: " " });
        continue;
      }
      const { cell, layer, bg } = here;
      // A wide glyph whose other half lies under a higher layer's cell would show only in part: a space instead.
      const whole = cell.width === 2 ? top[x + 1]?.layer === layer : cell.width === 0 ? top[x - 1]?.layer === layer && top[x - 1]?.cell.width === 2 : true;
      if (cell.width === 0 && whole) continue;
      glyphs.push({ char: whole ? cell.char : " ", fg: cell.ink.fg, bg, bold: cell.ink.bold });
    }
    return glyphs;
  }
}
