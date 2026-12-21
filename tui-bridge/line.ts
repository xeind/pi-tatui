// tui's cells as lines pi-tui prints. Imports only pi-tui, so pi-tatui's drawing code can use it
// without loading tui-bridge's widget.
import { backgroundAnsi, colorToRgb, foregroundAnsi, indexedColor, rgbColor } from "@earendil-works/pi-tui";
import type { Color, TerminalColorMode } from "@earendil-works/pi-tui";
import type { Tui } from "./paint-frame.ts";
import { tuiMarkCodes } from "./debug-marks.ts";

type Cells = ReturnType<Tui["createCells"]>;
type Styles = ReturnType<Tui["createStyles"]>;

const PACKED = 0x80000000;
const RGB = 0x1000000;
const CLUSTER = 0x80000000;
/** tui's attribute bits for bold and underline. */
const BOLD = 1;
const UNDERLINE = 8;

/** A pi colour as tui takes it: a palette index stays an index, so the terminal draws its own colour. */
export function tuiColor(color: Color): number | `#${string}` {
  if (color.kind === "indexed") return color.index;
  const { r, g, b } = colorToRgb(color);
  return `#${((Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).padStart(6, "0")}`;
}

/** A packed style id's colour, 0xrrggbb: 5 bits a channel, as tui's own `packedColor` unpacks it. */
function packedColor(id: number, background: boolean): number {
  const value = background ? id & 0x7fff : (id >>> 15) & 0x7fff;
  const channel = (bits: number) => (bits << 3) | (bits >> 2);
  return (channel((value >> 10) & 0x1f) << 16) | (channel((value >> 5) & 0x1f) << 8) | channel(value & 0x1f);
}

/**
 * The exact codes of a colour that 0xrrggbb can't name (a palette index, the terminal's default
 * colour, a faint grey), keyed by the 0xrrggbb value that stands for it in the cells.
 */
export type ExactInks = ReadonlyMap<number, { fg: string; bg: string }>;

/** The SGR sequence for style `id`'s text or background colour, in pi's colour mode. */
function colorCode(id: number, styles: Styles, background: boolean, mode: TerminalColorMode, inks?: ExactInks): string {
  const value = (id & PACKED) !== 0 ? RGB + packedColor(id, background) : ((background ? styles.backgrounds : styles.foregrounds)[id] ?? -1);
  if (value < 0) return background ? "\x1b[49m" : "\x1b[39m";
  const ink = value >= RGB ? inks?.get(value - RGB) : undefined;
  if (ink) return background ? ink.bg : ink.fg;
  const color = value < RGB ? indexedColor(value) : rgbColor(((value - RGB) >> 16) & 255, ((value - RGB) >> 8) & 255, (value - RGB) & 255);
  return background ? backgroundAnsi(color, mode) : foregroundAnsi(color, mode);
}

/**
 * Each row of a tui cell buffer as a line pi-tui can print: runs of one style, text and background
 * colours, bold, underline. A colour in `inks` is written with its exact codes, faint included.
 */
export function cellsToLines(cells: Cells, styles: Styles, mode: TerminalColorMode = "truecolor", inks?: ExactInks): string[] {
  const lines: string[] = [];
  // With PI_TATUI_DEBUG_TUI=1 the whole line is underlined in red (debug-marks.ts).
  const mark = tuiMarkCodes();
  for (let y = 0; y < cells.rows; y++) {
    let line = mark.on;
    let current = -1;
    let bold = false;
    let faint = false;
    let underline = mark.on !== "";
    for (let x = 0; x < cells.columns; x++) {
      const index = y * cells.columns + x;
      if (cells.widths[index] === 0) continue;
      const code = cells.chars[index];
      const char = (code & CLUSTER) !== 0 ? (cells.clusters[code & ~CLUSTER] ?? " ") : String.fromCodePoint(code);
      const style = cells.styles[index];
      if (style !== current) {
        // A packed style is two colours and no attributes.
        const attributes = (style & PACKED) === 0 ? (styles.attributes[style] ?? 0) : 0;
        const styleBold = (attributes & BOLD) !== 0;
        const styleUnderline = (attributes & UNDERLINE) !== 0;
        const fg = colorCode(style, styles, false, mode, inks);
        const styleFaint = fg.includes("\x1b[2m");
        // SGR 22 ends bold and faint together, so bold is set again after it when it stays.
        if ((bold && !styleBold) || (faint && !styleFaint)) {
          line += "\x1b[22m";
          bold = false;
        }
        if (styleBold && !bold) line += "\x1b[1m";
        if (!mark.on && styleUnderline !== underline) line += styleUnderline ? "\x1b[4m" : "\x1b[24m";
        bold = styleBold;
        faint = styleFaint;
        underline = mark.on !== "" || styleUnderline;
        line += fg + colorCode(style, styles, true, mode, inks);
        current = style;
      }
      line += char;
    }
    lines.push(`${line}${bold || faint ? "\x1b[22m" : ""}${mark.on ? mark.off : underline ? "\x1b[24m" : ""}\x1b[39;49m`);
  }
  return lines;
}

/** A glyph in one column (two for a wide one), with its colours and weight; no colour is the terminal's own. */
export type Glyph = { char: string; fg?: Color; bg?: Color; bold?: boolean; underline?: boolean };

/**
 * Glyphs as a line pi-tui can print, in pi's colour mode, ending with colours and bold reset, and
 * underline too when a glyph had it. Empty for none.
 */
export function glyphsToLine(glyphs: readonly Glyph[], mode: TerminalColorMode): string {
  if (!glyphs.length) return "";
  let line = "";
  let bold = false;
  let underline = false;
  let underlined = false;
  let colors = "";
  for (const glyph of glyphs) {
    const glyphBold = glyph.bold === true;
    if (glyphBold !== bold) line += glyphBold ? "\x1b[1m" : "\x1b[22m";
    bold = glyphBold;
    const glyphUnderline = glyph.underline === true;
    if (glyphUnderline !== underline) line += glyphUnderline ? "\x1b[4m" : "\x1b[24m";
    underline = glyphUnderline;
    underlined ||= glyphUnderline;
    const glyphColors = (glyph.fg ? foregroundAnsi(glyph.fg, mode) : "\x1b[39m") + (glyph.bg ? backgroundAnsi(glyph.bg, mode) : "\x1b[49m");
    if (glyphColors !== colors) line += glyphColors;
    colors = glyphColors;
    line += glyph.char;
  }
  return `${line}${underlined ? "\x1b[22;24;39;49m" : "\x1b[22;39;49m"}`;
}
