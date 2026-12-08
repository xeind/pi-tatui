// Braille glyphs from lit dots, drawn with tui's braille canvas (tui-bridge) once tui has loaded,
// and packed by hand until then or when it cannot load: both give the same glyphs.
import { loadTui, loadedTui, paintFrame } from "../tui-bridge/paint-frame.ts";
import { markTui } from "../tui-bridge/debug-marks.ts";

const LEFT_DOTS = [0x01, 0x02, 0x04, 0x40];
const RIGHT_DOTS = [0x08, 0x10, 0x20, 0x80];
const BLANK = "⠀";

/** Start loading tui, so waves draw through its canvas from the next frame on. Never throws. */
export function loadBrailleCanvas(): Promise<unknown> {
  return loadTui();
}

/**
 * One braille glyph for each pair of dot columns. `dots[x]` is the mask of the rows lit in dot
 * column x: bit 0 the top row, bit 3 the bottom. A cell with no dots is a blank braille glyph.
 */
export function brailleGlyphs(dots: readonly number[]): string[] {
  const cells = Math.ceil(dots.length / 2);
  const tui = loadedTui();
  if (!tui) {
    return Array.from({ length: cells }, (_, cell) => {
      let bits = 0;
      for (let row = 0; row < 4; row++) {
        if ((dots[2 * cell] ?? 0) & (1 << row)) bits |= LEFT_DOTS[row];
        if ((dots[2 * cell + 1] ?? 0) & (1 << row)) bits |= RIGHT_DOTS[row];
      }
      return String.fromCodePoint(0x2800 | bits);
    });
  }
  const canvas = tui.createCanvas("braille");
  canvas.resize(cells, 1);
  dots.forEach((rows, x) => {
    for (let row = 0; row < 4; row++) if (rows & (1 << row)) canvas.set(x, row, 0);
  });
  const buffer = tui.createCells(cells, 1);
  tui.drawCanvas(paintFrame(tui, buffer, tui.createStyles()), { x: 0, y: 0, columns: cells, rows: 1 }, canvas);
  // drawCanvas leaves a cell with no dots as it was, so anything outside the braille block is blank.
  // With PI_TATUI_DEBUG_TUI=1 each glyph tui drew is marked (debug-marks.ts); the hand-packed ones are not.
  return Array.from(buffer.chars, (code) => markTui(code >= 0x2800 && code <= 0x28ff ? String.fromCodePoint(code) : BLANK));
}
