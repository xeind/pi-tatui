// tui-bridge's API: a pi widget drawn with Vercel Labs' tui (cells, canvas, springs, meters).
//
// pi owns the screen through pi-tui; tui only paints into an off-screen cell buffer, which this
// turns into styled lines and hands to pi-tui like any other component. Rules every widget gets:
// - Colours come from pi's theme and its colour mode (truecolor or 256 colours).
// - Frames run on the shared frame clock (frame-clock.ts), never an interval of their own, and only while
//   the drawing asks for another frame (`frame.animate()`, which tui's springs and transitions
//   call while they move). A still widget costs nothing.
// - Each line is measured again with pi-tui and cut to the width, since the two libraries keep
//   their own width tables.
// - A throw while drawing closes the widget and says so: a widget render throw crashes all of pi.
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, colorToRgb, foregroundAnsi, rgbColor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { TerminalColorMode } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { runFrames, stopFrames } from "./frame-clock.ts";

import { type Frame, type Tui, loadTui, paintFrame } from "./paint-frame.ts";
export { type Frame, type Tui, loadTui } from "./paint-frame.ts";
import { type ExactInks, cellsToLines } from "./line.ts";
import { DEBUG_RED, tuiDebugMarks } from "./debug-marks.ts";
export { cellsToLines } from "./line.ts";

const TOKENS = ["accent", "text", "dim", "muted", "border", "success", "warning", "error"] as const;

/**
 * pi's theme colours as 0xrrggbb, for tui's text, canvas and shaders. A token whose code 0xrrggbb
 * can't write (a palette index, the terminal's default colour, a faint grey) gets a value of its own
 * that the bridge writes back with the token's exact codes, as theme.fg does.
 */
export type ThemeColors = Record<(typeof TOKENS)[number], number>;

type ThemeInk = { colors: ThemeColors; inks: ExactInks; mode: TerminalColorMode };
const themeInks = new WeakMap<object, ThemeInk>();
/** The values that stand for exact codes, in the theme drawn last: mix() steps between them instead of mixing. */
let stepped: ReadonlySet<number> = new Set();

function themeInk(theme: Theme): ThemeInk {
  const mode = theme.getColorMode();
  const cached = themeInks.get(theme.colors);
  if (cached?.mode === mode) {
    stepped = new Set(cached.inks.keys());
    return cached;
  }
  const rgbOf = (token: (typeof TOKENS)[number]): number => {
    const { r, g, b } = colorToRgb(theme.colors[token]);
    return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
  };
  const exact = new Set(TOKENS.filter((token) => {
    const rgb = rgbOf(token);
    return theme.getFgAnsi(token) !== foregroundAnsi(rgbColor(rgb >> 16, (rgb >> 8) & 255, rgb & 255), mode);
  }));
  // A stand-in value never equals another token's colour, so each cell maps back to one token.
  const used = new Set(TOKENS.filter((token) => !exact.has(token)).map(rgbOf));
  const inks = new Map<number, { fg: string; bg: string }>();
  const colors = {} as ThemeColors;
  for (const token of TOKENS) {
    let value = rgbOf(token);
    if (exact.has(token)) {
      while (used.has(value)) value = (value + 1) & 0xffffff;
      inks.set(value, { fg: theme.getFgAnsi(token), bg: backgroundAnsi(theme.colors[token], mode) });
    }
    used.add(value);
    colors[token] = value;
  }
  const ink = { colors, inks, mode };
  themeInks.set(theme.colors, ink);
  stepped = new Set(inks.keys());
  return ink;
}

export function themeColors(theme: Theme): ThemeColors {
  return themeInk(theme).colors;
}

const hex = (color: number): `#${string}` => `#${color.toString(16).padStart(6, "0")}`;

/** What a widget's draw gets each frame. `frame.time` is milliseconds since the widget opened. */
export type Paint = { tui: Tui; frame: Frame; columns: number; rows: number; colors: ThemeColors; theme: Theme };

export type TuiWidgetOptions = {
  /** Rows of the widget, at the width pi gives it. */
  rows: number | ((width: number) => number);
  /** Columns to draw, at most the width; all of it by default. */
  columns?: (width: number) => number;
  placement?: "aboveEditor" | "belowEditor";
  /** Called once when the widget closes: by close(), or by itself after a throw while drawing. */
  onClose?: () => void;
};

export type TuiWidget = {
  /** Draw again: after a change the drawing shows, such as a spring's new target. */
  redraw(): void;
  close(): void;
};

/**
 * Show a widget that `draw` paints with tui, under `key`. Undefined when tui cannot load (the
 * caller decides whether to say so). Showing a key again replaces the widget.
 */
export async function tuiWidget(ctx: ExtensionContext, key: string, draw: (paint: Paint) => void, options: TuiWidgetOptions): Promise<TuiWidget | undefined> {
  const tui = await loadTui();
  if (!tui) return undefined;
  const owner = {};
  const styles = tui.createStyles();
  const started = Date.now();
  let requestRender: (() => void) | undefined;
  let moving = false;
  let lastTime = 0;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    stopFrames(owner);
    requestRender = undefined;
    ctx.ui.setWidget(key, undefined);
    options.onClose?.();
  };
  const keepDrawing = () => {
    if (closed || !moving) return;
    // Each tick asks pi-tui for a render, which draws and says whether it still moves. The render
    // comes after the tick, so the tick reads the answer of the render before.
    runFrames(owner, () => {
      if (!moving || closed) return false;
      requestRender?.();
      return true;
    });
  };

  const render = (width: number, theme: Theme): string[] => {
    const rows = typeof options.rows === "function" ? options.rows(width) : options.rows;
    const columns = Math.min(width, options.columns?.(width) ?? width);
    if (rows <= 0 || columns <= 0) return [];
    const { colors, inks } = themeInk(theme);
    const time = Date.now() - started;
    const cells = tui.createCells(columns, rows);
    let asked = false;
    const frame = paintFrame(tui, cells, styles, {
      theme: { ...tui.defaultTheme, primary: { fg: hex(colors.accent) }, muted: { fg: hex(colors.border) }, success: { fg: hex(colors.success) }, destructive: { fg: hex(colors.error) } },
      time,
      delta: lastTime === 0 ? 0 : time - lastTime,
      animate: () => {
        asked = true;
      },
    });
    lastTime = time;
    draw({ tui, frame, columns, rows, colors, theme });
    const wasMoving = moving;
    moving = asked;
    if (moving && !wasMoving) keepDrawing();
    const lines = cellsToLines(cells, styles, theme.getColorMode(), inks);
    // PI_TATUI_DEBUG_TUI=1: a red frame where it fits inside the width (debug-marks.ts).
    const framed = tuiDebugMarks() && columns + 2 <= width ? lines.map((line) => `${DEBUG_RED}▕\x1b[39m${line}${DEBUG_RED}▏\x1b[39m`) : lines;
    return framed.map((line) => (visibleWidth(line) > width ? truncateToWidth(line, width, "") : line));
  };

  ctx.ui.setWidget(
    key,
    (piTui, theme) => {
      requestRender = () => piTui.requestRender();
      return {
        invalidate() {},
        render(width: number): string[] {
          if (closed) return [];
          try {
            return render(width, theme);
          } catch (error) {
            queueMicrotask(() => {
              close();
              ctx.ui.notify(`tui-bridge: the ${key} widget stopped: ${(error as Error).message}`, "warning");
            });
            return [];
          }
        },
        dispose() {
          stopFrames(owner);
        },
      };
    },
    { placement: options.placement },
  );

  return {
    redraw() {
      requestRender?.();
    },
    close,
  };
}

/** A pixel buffer as Codixel keeps one: `w` by `h`, each pixel 0xAABBGGRR, clear when alpha is 0. */
export type Pixels = { w: number; h: number; px: Uint32Array };

/** `a` toward `b` by `t`, 0 to 1, each 0xrrggbb. */
export function mix(a: number, b: number, t: number): number {
  // A palette, default or faint colour has no RGB to mix: the drawing steps from one exact colour to the other halfway.
  if (stepped.has(a) || stepped.has(b)) return t < 0.5 ? a : b;
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/**
 * Put `pixels` on the frame at cell `x`, `y` with tui's canvas: `blocks` is 1 by 2 pixels a cell in
 * two colours, `braille` 2 by 4 dots a cell in one colour. With `tint`, a pixel's grey level picks
 * its colour between the two, black the first and white the second: a sprite drawn in greys takes
 * the theme's colours.
 */
export function drawPixels(paint: Paint, pixels: Pixels, mode: "blocks" | "braille", options: { x?: number; y?: number; tint?: [number, number] } = {}): void {
  const canvas = paint.tui.createCanvas(mode);
  const columns = mode === "blocks" ? pixels.w : Math.ceil(pixels.w / 2);
  const rows = mode === "blocks" ? Math.ceil(pixels.h / 2) : Math.ceil(pixels.h / 4);
  canvas.resize(columns, rows);
  for (let py = 0; py < pixels.h; py++) {
    for (let px = 0; px < pixels.w; px++) {
      const c = pixels.px[py * pixels.w + px];
      if (c >>> 24 === 0) continue;
      const color = ((c & 0xff) << 16) | (c & 0xff00) | ((c >>> 16) & 0xff);
      canvas.set(px, py, options.tint ? mix(options.tint[0], options.tint[1], (c & 0xff) / 255) : color);
    }
  }
  paint.tui.drawCanvas(paint.frame, { x: options.x ?? 0, y: options.y ?? 0, columns, rows }, canvas);
}

/** Paeth's predictor, PNG filter 4. */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * The frames of a sprite sheet PNG, as Codixel's `P.pack` lays them out: one row of frames, each
 * `frameWidth` pixels wide. Reads 8-bit RGBA without interlacing, which is what Codixel writes;
 * anything else throws.
 */
export function readSheet(file: string, frameWidth: number): Pixels[] {
  const data = readFileSync(file);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: number[] = [];
  while (at < data.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    const body = data.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error(`${file}: only 8-bit RGBA PNGs without interlacing are read`);
    } else if (type === "IDAT") idat.push(...body);
    at += 12 + length;
  }
  const raw = inflateSync(Uint8Array.from(idat));
  const stride = width * 4;
  const rgba = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i];
      const left = i >= 4 ? rgba[y * stride + i - 4] : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + i] : 0;
      const corner = i >= 4 && y > 0 ? rgba[(y - 1) * stride + i - 4] : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter] ?? 0;
      rgba[y * stride + i] = (value + predicted) & 255;
    }
  }
  const all = new Uint32Array(rgba.buffer);
  return Array.from({ length: Math.floor(width / frameWidth) }, (_, n) => {
    const px = new Uint32Array(frameWidth * height);
    for (let y = 0; y < height; y++) px.set(all.subarray(y * width + n * frameWidth, y * width + (n + 1) * frameWidth), y * frameWidth);
    return { w: frameWidth, h: height, px };
  });
}
