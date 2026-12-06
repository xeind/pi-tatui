// Runs of styled text painted into tui cells as one line: what pi-display's finish settle draws
// (the landing glyph, changed text, the green pass, the duration) while a row settles. It imports no
// pi-display drawing code, so pi-display's drawing.ts can call it.
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Color, TerminalColorMode } from "@earendil-works/pi-tui";
import { cellsToLines, tuiColor } from "./line.ts";
import { type Tui, loadTui, loadedTui, paintFrame } from "./paint-frame.ts";

/** One run of text in one style; a run with no colour takes the terminal's own. */
export type Run = { text: string; fg?: Color; bold?: boolean; underline?: boolean };

let styles: ReturnType<Tui["createStyles"]> | undefined;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `runs` as one line. Undefined while tui is loading (the first call starts it), when it cannot load,
 * and when a run starts with a mark that joins the character before it: a cell holds one grapheme in
 * one style, so the caller draws that line with theme.style().
 */
export function tuiRuns(runs: readonly Run[], mode: TerminalColorMode): string | undefined {
  const tui = loadedTui();
  if (!tui) {
    void loadTui();
    return undefined;
  }
  const split = runs.map((run) => [...graphemes.segment(run.text)].map(({ segment }) => segment));
  if (split.some((parts) => parts.some((part) => visibleWidth(part) === 0))) return undefined;
  const width = runs.reduce((sum, run) => sum + visibleWidth(run.text), 0);
  if (width === 0) return runs.map((run) => run.text).join("");
  styles ??= tui.createStyles();
  const cells = tui.createCells(width, 1);
  const frame = paintFrame(tui, cells, styles);
  let x = 0;
  for (const [i, run] of runs.entries()) {
    const style = styles.style({ fg: run.fg ? tuiColor(run.fg) : "default", bold: run.bold, underline: run.underline });
    // One grapheme at a time, placed by pi-tui's width, so the line measures as pi-tui measures it.
    for (const segment of split[i]) {
      tui.text(frame, x, 0, segment, style);
      x += visibleWidth(segment);
    }
  }
  return cellsToLines(cells, styles, mode)[0];
}
