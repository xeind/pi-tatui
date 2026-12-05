// tui's cells as lines pi-tui prints. Imports only pi-tui, so pi-display's drawing code can use it
// without loading tui-bridge's widget.
import { backgroundAnsi, foregroundAnsi, indexedColor, rgbColor } from "@earendil-works/pi-tui";
import type { TerminalColorMode } from "@earendil-works/pi-tui";
import type { Tui } from "./paint-frame.ts";

type Cells = ReturnType<Tui["createCells"]>;
type Styles = ReturnType<Tui["createStyles"]>;

const PACKED = 0x80000000;
const RGB = 0x1000000;
const CLUSTER = 0x80000000;
/** tui's attribute bit for bold. */
const BOLD = 1;

/** A packed style id's colour, 0xrrggbb: 5 bits a channel, as tui's own `packedColor` unpacks it. */
function packedColor(id: number, background: boolean): number {
  const value = background ? id & 0x7fff : (id >>> 15) & 0x7fff;
  const channel = (bits: number) => (bits << 3) | (bits >> 2);
  return (channel((value >> 10) & 0x1f) << 16) | (channel((value >> 5) & 0x1f) << 8) | channel(value & 0x1f);
}

/** The SGR sequence for style `id`'s text or background colour, in pi's colour mode. */
function colorCode(id: number, styles: Styles, background: boolean, mode: TerminalColorMode): string {
  const value = (id & PACKED) !== 0 ? RGB + packedColor(id, background) : ((background ? styles.backgrounds : styles.foregrounds)[id] ?? -1);
  if (value < 0) return background ? "\x1b[49m" : "\x1b[39m";
  const color = value < RGB ? indexedColor(value) : rgbColor(((value - RGB) >> 16) & 255, ((value - RGB) >> 8) & 255, (value - RGB) & 255);
  return background ? backgroundAnsi(color, mode) : foregroundAnsi(color, mode);
}

/** Each row of a tui cell buffer as a line pi-tui can print: runs of one style, text and background colours, bold. */
export function cellsToLines(cells: Cells, styles: Styles, mode: TerminalColorMode = "truecolor"): string[] {
  const lines: string[] = [];
  for (let y = 0; y < cells.rows; y++) {
    let line = "";
    let current = -1;
    let bold = false;
    for (let x = 0; x < cells.columns; x++) {
      const index = y * cells.columns + x;
      if (cells.widths[index] === 0) continue;
      const code = cells.chars[index];
      const char = (code & CLUSTER) !== 0 ? (cells.clusters[code & ~CLUSTER] ?? " ") : String.fromCodePoint(code);
      const style = cells.styles[index];
      if (style !== current) {
        // A packed style is two colours and no attributes.
        const styleBold = (style & PACKED) === 0 && ((styles.attributes[style] ?? 0) & BOLD) !== 0;
        if (styleBold !== bold) line += styleBold ? "\x1b[1m" : "\x1b[22m";
        bold = styleBold;
        line += colorCode(style, styles, false, mode) + colorCode(style, styles, true, mode);
        current = style;
      }
      line += char;
    }
    lines.push(`${line}${bold ? "\x1b[22m" : ""}\x1b[39;49m`);
  }
  return lines;
}
