// A running row's sweep painted into tui cells: the band pi-display's shimmer() draws, through
// tui-bridge. It imports no pi-display drawing code, so pi-display's drawing.ts can call it.
import { colorToRgb, visibleWidth } from "@earendil-works/pi-tui";
import type { Color, TerminalColorMode } from "@earendil-works/pi-tui";
import { SHIMMER_STEPS, shimmerLevel } from "../pi-display/compact-tool-rows/format.ts";
import { cellsToLines } from "./line.ts";
import { type Tui, loadTui, loadedTui, paintFrame } from "./paint-frame.ts";

type Styles = ReturnType<Tui["createStyles"]>;

let styles: Styles | undefined;
/** The style id of each band level, per array of level colours. */
const levelStyles = new WeakMap<readonly Color[], number[]>();

/** A pi colour as tui takes it: a palette index stays an index, so the terminal draws its own colour. */
const tuiColor = (color: Color): number | `#${string}` => {
  if (color.kind === "indexed") return color.index;
  const { r, g, b } = colorToRgb(color);
  return `#${((Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).padStart(6, "0")}`;
};

/**
 * `text` (already cut to its width) with the band at `now`, as one line. `colors[level]` is each
 * band level's colour, 0 the resting one; the top two levels are bold, as in shimmer(). Undefined
 * while tui is loading (the first call starts it), when it cannot load, and for text with a mark
 * that joins the character before it (a cell holds one grapheme in one style): the caller draws
 * with shimmer() then.
 */
export function tuiSweep(text: string, now: number, colors: readonly Color[], mode: TerminalColorMode): string | undefined {
  const tui = loadedTui();
  if (!tui) {
    void loadTui();
    return undefined;
  }
  if (text === "") return "";
  const chars = [...text];
  if (chars.some((char) => visibleWidth(char) === 0)) return undefined;
  styles ??= tui.createStyles();
  let ids = levelStyles.get(colors);
  if (!ids) {
    const all = styles;
    ids = colors.map((color, level) => all.style({ fg: tuiColor(color), bold: level >= SHIMMER_STEPS - 1 }));
    levelStyles.set(colors, ids);
  }
  const cells = tui.createCells(Math.max(1, visibleWidth(text)), 1);
  const frame = paintFrame(tui, cells, styles);
  let x = 0;
  chars.forEach((char, index) => {
    tui.text(frame, x, 0, char, ids[shimmerLevel(index, chars.length, now)]);
    x += visibleWidth(char);
  });
  return cellsToLines(cells, styles, mode)[0];
}
