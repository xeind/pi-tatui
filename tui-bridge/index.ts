// tui-bridge: draws with Vercel Labs' tui (its cells, braille canvas and springs) inside pi.
//
// pi owns the screen through pi-tui; tui only paints into an off-screen cell buffer, which this
// turns into styled lines and hands to pi-tui like any other component. Each line is measured
// again with pi-tui and cut to its width, since the two libraries keep their own width tables.
// Colours come from pi's theme (accent), so the user's theme and colour settings apply.
//
// /tui-demo toggles a one-row breathing wave above the editor: a braille sine drawn on tui's
// canvas, its height following a tui spring that eases between a calm and a deep breath.
// If tui cannot load, the command says so and nothing else in pi changes.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Tui = typeof import("tui");
const WIDGET = "tui-bridge-demo";
const FRAME_MS = 40;
const PACKED = 0x80000000;
const RGB = 0x1000000;
const CLUSTER = 0x80000000;

/** A packed style id's text colour, 0xrrggbb: 5 bits a channel, as tui's own `packedColor` unpacks it. */
function packedForeground(id: number): number {
  const value = (id >>> 15) & 0x7fff;
  const channel = (bits: number) => (bits << 3) | (bits >> 2);
  return (channel((value >> 10) & 0x1f) << 16) | (channel((value >> 5) & 0x1f) << 8) | channel(value & 0x1f);
}

/** The colour of style `id` as 0xrrggbb, or -1 for the terminal's default. */
function foreground(id: number, styles: ReturnType<Tui["createStyles"]>): number {
  if ((id & PACKED) !== 0) return packedForeground(id);
  const value = styles.foregrounds[id] ?? -1;
  return value >= RGB ? value - RGB : -1;
}

/** Each row of a tui cell buffer as a line pi-tui can print: runs of one colour, truecolor SGR. */
export function cellsToLines(cells: ReturnType<Tui["createCells"]>, styles: ReturnType<Tui["createStyles"]>): string[] {
  const lines: string[] = [];
  for (let y = 0; y < cells.rows; y++) {
    let line = "";
    let current = -2;
    for (let x = 0; x < cells.columns; x++) {
      const index = y * cells.columns + x;
      if (cells.widths[index] === 0) continue;
      const code = cells.chars[index];
      const char = (code & CLUSTER) !== 0 ? (cells.clusters[code & ~CLUSTER] ?? " ") : String.fromCodePoint(code);
      const color = foreground(cells.styles[index], styles);
      if (color !== current) {
        line += color < 0 ? "\x1b[39m" : `\x1b[38;2;${(color >> 16) & 255};${(color >> 8) & 255};${color & 255}m`;
        current = color;
      }
      line += char;
    }
    lines.push(`${line}\x1b[39m`);
  }
  return lines;
}

/** The theme's accent as 0xrrggbb, read from the colour pi's theme writes for it. */
function accentOf(ctx: ExtensionContext): number {
  const sample = ctx.ui.theme.fg("accent", "x");
  const match = /38;2;(\d+);(\d+);(\d+)/.exec(sample);
  return match ? (Number(match[1]) << 16) | (Number(match[2]) << 8) | Number(match[3]) : 0x85a8da;
}

export default async function (pi: ExtensionAPI) {
  const lib = (await import("tui").catch(() => undefined)) as Tui | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let shownCtx: ExtensionContext | undefined;

  const hide = () => {
    clearInterval(timer);
    timer = undefined;
    shownCtx?.ui.setWidget(WIDGET, undefined);
    shownCtx = undefined;
  };

  const show = (ctx: ExtensionContext, tuiLib: Tui) => {
    const styles = tuiLib.createStyles();
    const canvas = tuiLib.createCanvas("braille");
    const spring = tuiLib.createSpring(0.3);
    const accent = accentOf(ctx);
    const started = Date.now();
    shownCtx = ctx;
    ctx.ui.setWidget(WIDGET, (tui) => {
      timer ??= setInterval(() => tui.requestRender(), FRAME_MS);
      return {
        invalidate() {},
        render(width: number): string[] {
          // A throw in a widget's render crashes all of pi (seen once: "frame.animate is not a function"),
          // so any tui failure takes down only this demo, and says so.
          try {
            return draw(width);
          } catch (error) {
            queueMicrotask(() => {
              hide();
              ctx.ui.notify(`tui-bridge: the demo stopped: ${(error as Error).message}`, "warning");
            });
            return [];
          }
        },
      };
      function draw(width: number): string[] {
          const columns = Math.max(4, Math.min(24, width - 4));
          const cells = tuiLib.createCells(columns, 1);
          canvas.resize(columns, 1);
          const now = Date.now();
          // A breath every 4 s: the spring eases the wave's height toward deep, then back to calm.
          const target = Math.sin(((now - started) / 4000) * 2 * Math.PI) > 0 ? 1 : 0.25;
          if (spring.target !== target) spring.to(target);
          // tui's spring asks its frame for the next one while it moves; pi's interval already redraws.
          spring.update({ time: now - started, animate: () => {} } as never);
          const mid = (canvas.height - 1) / 2;
          let previous: [number, number] | undefined;
          for (let x = 0; x < canvas.width; x++) {
            const y = mid - Math.sin(x / 3 - (now - started) / 450) * mid * spring.value;
            if (previous) canvas.line(previous[0], previous[1], x, Math.round(y), accent);
            previous = [x, Math.round(y)];
          }
          tuiLib.drawCanvas({ cells, styles } as never, { x: 0, y: 0, columns, rows: 1 }, canvas);
          const line = `  ${cellsToLines(cells, styles)[0]} ${ctx.ui.theme.fg("dim", "tui canvas · spring")}`;
          return [visibleWidth(line) > width ? truncateToWidth(line, width, "") : line];
      }
    });
  };

  pi.registerCommand("tui-demo", {
    description: "Toggle a breathing wave drawn with Vercel Labs' tui (canvas + spring), above the editor",
    handler: async (_args, ctx) => {
      if (!lib) {
        ctx.ui.notify("tui-bridge: the tui package did not load; nothing changed.", "warning");
        return;
      }
      if (timer || shownCtx) hide();
      else show(ctx, lib);
    },
  });
  pi.on("session_shutdown", hide);
}
