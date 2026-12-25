// Confetti for chat animations: seeded paper flakes drawn on Stage layers, so the layers below show
// through. Each flake is a scrap of paper on a pixel grid: most are quadrant pixels (2 x 2 a cell), the
// rest braille specks (2 x 4 a cell), smaller and finer. A flake pops from a bottom corner cannon or a
// burst near the middle, brakes under air drag, then falls at its own terminal speed while a seeded wind
// and a sway carry it sideways. It tumbles: flat it shows its shape in its front colour, edge-on one
// pixel, then the shape a quarter turn on in its darker back colour. Every flake falls off the bottom
// before CONFETTI_MS. Positions are worked out in a stage of 1 x 1, so the burst fills a 6-row ribbon
// and a full screen alike. Pure and seeded (mulberry32): the same seed draws the same frames.
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Color } from "@earendil-works/pi-tui";
import { brailleGlyphs } from "../braille-dots.ts";
import { blend } from "../drawing.ts";
import { FRAME_MS } from "../frame-clock.ts";
import { type Layer, Stage } from "./stage.ts";

/** From this time on there are no flakes: the final frame is the drawing under them. */
export const CONFETTI_MS = 2_500;
export const CONFETTI_ROWS = 6;
/** Every flake is below the bottom edge this long before CONFETTI_MS: two frames of empty stage. */
export const CONFETTI_CLEAR_MS = 2 * FRAME_MS;
const TOKENS = ["accent", "mdLink", "success", "warning", "error"] as const;
type Token = (typeof TOKENS)[number];
/** Which side of a tumbling flake faces the viewer: front colour, back colour, or the edge between. */
export type Face = "front" | "back" | "edge";
/** A lit braille dot: column x of 2 per cell, row y of 4 per cell, its flake's colour and face. */
export type Dot = { x: number; y: number; token: Token; face?: Face };
/** A cell of quadrant paper: its glyph, the colour and face of the last flake on it; dim when not front-on. */
export type Pixel = { x: number; y: number; glyph: string; token: Token; bold: boolean; dim: boolean; face?: Face };

/** Flat shapes as pixel offsets: a bar across, a bar down, a diagonal pair, an L, a square. */
const SHAPES: [number, number][][] = [
  [
    [0, 0],
    [1, 0],
  ],
  [
    [0, 0],
    [0, 1],
  ],
  [
    [0, 0],
    [1, 1],
  ],
  [
    [0, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
];
export const SHAPE_COUNT = SHAPES.length;
/** A quadrant glyph by its mask: 1 top left, 2 top right, 4 bottom left, 8 bottom right. */
const QUADRANTS = [" ", "▘", "▝", "▀", "▖", "▌", "▞", "▛", "▗", "▚", "▐", "▜", "▄", "▙", "▟", "█"];
export const PIXEL_GLYPHS = QUADRANTS.slice(1);

/** One flake, in a stage of 1 x 1 with y down: speeds a second, drag k a second, delay in ms. */
export type Flake = {
  origin: "left" | "right" | "middle";
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  drag: number;
  gravity: number;
  /** Sideways flutter: amplitude in stage widths and angular speed; the tumble's angular speed. */
  sway: number;
  swayRate: number;
  spin: number;
  phase: number;
  delay: number;
  token: Token;
  /** Quadrant paper (2 x 2 pixels a cell) or a braille speck (2 x 4). */
  look: "paper" | "speck";
  shape: number;
};
/** A seed's flakes on one stage size, its wind in stage widths a second, and when the last flake has left the bottom. */
export type Burst = { flakes: Flake[]; wind: number; end: number };

/** A seeded PRNG (mulberry32): the same seed gives the same numbers in [0, 1). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Where `f` is `s` seconds after its launch, with `wind` in stage widths a second. */
export function flakeAt(f: Flake, wind: number, s: number): { x: number; y: number } {
  const slowed = 1 - Math.exp(-f.drag * s);
  const braked = slowed / f.drag;
  return {
    x: f.x0 + f.vx * braked + wind * s + f.sway * slowed * Math.sin(f.swayRate * s + f.phase),
    y: f.y0 + f.vy * braked + (f.gravity / f.drag) * (s - braked),
  };
}

/** When `f` is wholly below a stage of `rows` rows, in ms after the start; Infinity if not by CONFETTI_MS. */
function exitMs(f: Flake, wind: number, rows: number): number {
  // A tumbled shape reaches one quadrant pixel above its anchor.
  const below = 1 + 1 / (2 * rows);
  for (let t = f.delay; t < CONFETTI_MS; t += 5) if (flakeAt(f, wind, (t - f.delay) / 1000).y >= below) return t;
  return Number.POSITIVE_INFINITY;
}

const bursts = new Map<string, Burst>();

/** The flakes `seed` launches on `columns` x `rows` cells: two thirds from the corners, the rest from the middle. */
export function confettiBurst(seed: number, columns: number, rows: number): Burst {
  const key = `${seed}:${columns}:${rows}`;
  const known = bursts.get(key);
  if (known) return known;
  const next = random(seed);
  const between = (low: number, high: number) => low + next() * (high - low);
  const wind = between(-0.08, 0.08);
  const count = Math.min(140, Math.max(12, Math.round(columns * rows * 0.12)));
  const flakes = Array.from({ length: count }, (_, i): Flake => {
    // Every number for every flake, in one order, so a flake never depends on the time asked.
    const origin = i % 3 === 0 ? "left" : i % 3 === 1 ? "right" : "middle";
    const drag = between(2.2, 3);
    const reach = between(0.15, 0.75);
    const rise = between(1, 1.7);
    const angle = between(-Math.PI, 0);
    const spread = between(0.25, 0.6);
    const flake: Flake = {
      origin,
      x0: origin === "left" ? 0 : origin === "right" ? 1 : 0.5,
      y0: origin === "middle" ? 0.5 : 1,
      vx: (origin === "left" ? reach : origin === "right" ? -reach : Math.cos(angle) * spread) * drag,
      vy: (origin === "middle" ? Math.sin(angle) * spread : -rise) * drag,
      drag,
      // Terminal speed gravity / drag: 0.6 to 1 stage heights a second.
      gravity: drag * between(0.6, 1),
      sway: between(0.004, 0.015),
      swayRate: 2 * Math.PI * between(0.8, 1.6),
      spin: 2 * Math.PI * between(1.2, 3),
      phase: between(0, 2 * Math.PI),
      delay: Math.round(between(0, 150)),
      token: TOKENS[Math.floor(next() * TOKENS.length)],
      look: next() < 0.65 ? "paper" : "speck",
      shape: Math.floor(next() * SHAPES.length),
    };
    // A flake still on the stage near CONFETTI_MS falls faster until it is gone in time.
    for (let n = 0; n < 40 && exitMs(flake, wind, rows) > CONFETTI_MS - CONFETTI_CLEAR_MS; n++) flake.gravity *= 1.1;
    return flake;
  });
  const end = Math.max(...flakes.map((f) => exitMs(f, wind, rows)));
  const made = { flakes, wind, end };
  // Bounded: a resize sweep or many seeds never grow it past 33 bursts.
  if (bursts.size > 32) bursts.clear();
  bursts.set(key, made);
  return made;
}

/** The quadrant paper cells and braille speck dots `t` ms after the start, in the order the flakes fall. */
function scatter(seed: number, t: number, columns: number, rows: number): { pixels: Pixel[]; dots: Dot[] } {
  if (!(t >= 0 && t < CONFETTI_MS)) return { pixels: [], dots: [] };
  const { flakes, wind } = confettiBurst(seed, columns, rows);
  const paper = new Map<number, { mask: number; token: Token; face: Face }>();
  const dots: Dot[] = [];
  for (const f of flakes) {
    if (t < f.delay) continue;
    const s = (t - f.delay) / 1000;
    const at = flakeAt(f, wind, s);
    const turn = f.spin * s + f.phase;
    const cos = Math.cos(turn);
    // Edge-on: one pixel between the two faces. Each flip turns the shape a quarter.
    const face: Face = Math.abs(cos) < 0.35 ? "edge" : cos > 0 ? "front" : "back";
    const quarters = Math.floor(turn / Math.PI) % 4;
    const down = f.look === "paper" ? 2 : 4;
    const px = Math.floor(at.x * columns * 2);
    const py = Math.floor(at.y * rows * down);
    for (let [dx, dy] of face === "edge" ? [[0, 0]] : SHAPES[f.shape]) {
      for (let q = 0; q < quarters; q++) [dx, dy] = [-dy, dx];
      const x = px + dx;
      const y = py + dy;
      if (x < 0 || x >= columns * 2 || y < 0 || y >= rows * down) continue;
      if (f.look === "speck") {
        dots.push({ x, y, token: f.token, face });
        continue;
      }
      const cell = (y >> 1) * columns + (x >> 1);
      const mask = (paper.get(cell)?.mask ?? 0) | (1 << ((y & 1) * 2 + (x & 1)));
      paper.set(cell, { mask, token: f.token, face });
    }
  }
  const pixels = [...paper].map(([cell, { mask, token, face }]): Pixel => ({
    x: cell % columns,
    y: Math.floor(cell / columns),
    glyph: QUADRANTS[mask],
    token,
    bold: false,
    dim: face !== "front",
    face,
  }));
  return { pixels, dots };
}

/** The braille speck dots lit `t` ms after launch on a stage of `columns` x `rows` cells. None from CONFETTI_MS on. */
export function confettiDots(seed: number, t: number, columns: number, rows: number): Dot[] {
  return scatter(seed, t, columns, rows).dots;
}

/** The quadrant paper cells `t` ms after launch, one per cell. None from CONFETTI_MS on. */
export function confettiPixels(seed: number, t: number, columns: number, rows: number): Pixel[] {
  return scatter(seed, t, columns, rows).pixels;
}

const shades = new WeakMap<Theme["colors"], Map<string, Color>>();

/** A flake's colour: its token in front, pushed toward the dim colour on its back, halfway between edge-on. */
function shade(theme: Theme, token: string, face: Face): Color {
  let known = shades.get(theme.colors);
  if (!known) shades.set(theme.colors, (known = new Map()));
  const key = `${token}:${face}`;
  let color = known.get(key);
  if (!color) {
    const front = (theme.colors as Record<string, Color | undefined>)[token] ?? theme.colors.accent;
    const back = blend(front, theme.colors.dim, 0.45);
    color = face === "front" ? front : face === "back" ? back : blend(front, back, 0.5);
    known.set(key, color);
  }
  return color;
}

/** A new top layer of `stage` with `dots` packed into braille glyphs; each cell takes its last dot's colour. */
export function fxLayer(stage: Stage, dots: readonly Dot[], theme: Theme): Layer {
  const layer = stage.layer();
  paintDots(layer, dots, theme);
  return layer;
}

function paintDots(layer: Layer, dots: readonly Dot[], theme: Theme): void {
  // Each touched row's dot columns, and the first and last cell it touches.
  const masks = new Map<number, { dots: number[]; first: number; last: number }>();
  const inks = new Map<number, { token: Token; face: Face }>();
  for (const { x, y, token, face = "front" } of dots) {
    const row = y >> 2;
    let mask = masks.get(row);
    if (!mask) masks.set(row, (mask = { dots: new Array<number>(2 * layer.columns).fill(0), first: x >> 1, last: x >> 1 }));
    mask.dots[x] |= 1 << (y & 3);
    mask.first = Math.min(mask.first, x >> 1);
    mask.last = Math.max(mask.last, x >> 1);
    inks.set(row * layer.columns + (x >> 1), { token, face });
  }
  const spans = new Map<number, { from: number; glyphs: string[] }>();
  // Pack only the row's touched cells: a full 160-column row costs more than every speck on it.
  for (const [row, { dots, first, last }] of masks) spans.set(row, { from: first, glyphs: brailleGlyphs(dots.slice(2 * first, 2 * last + 2)) });
  for (const [cell, { token, face }] of inks) {
    const row = Math.floor(cell / layer.columns);
    const column = cell % layer.columns;
    const span = spans.get(row)!;
    layer.put(column, row, span.glyphs[column - span.from], { fg: shade(theme, token, face) });
  }
}

/** A new top layer of `stage` with paper cells; a dim one without a face is blended halfway to the dim colour. */
export function pixelLayer(stage: Stage, pixels: readonly Pixel[], theme: Theme): Layer {
  const layer = stage.layer();
  paintPixels(layer, pixels, theme);
  return layer;
}

function paintPixels(layer: Layer, pixels: readonly Pixel[], theme: Theme): void {
  for (const { x, y, glyph, token, bold, dim, face } of pixels) {
    const front = shade(theme, token, "front");
    const fg = face ? shade(theme, token, face) : dim ? blend(front, theme.colors.dim, 0.5) : front;
    layer.put(x, y, glyph, { fg, bold });
  }
}

/** The confetti over what `stage` already holds: the paper, then the braille specks over it. */
export function confettiLayers(stage: Stage, seed: number, t: number, theme: Theme): void {
  if (!(t >= 0 && t < CONFETTI_MS)) return;
  const { pixels, dots } = scatter(seed, t, stage.columns, stage.rows);
  // One layer for both: a speck put after the paper covers it, and the stage composites one layer fewer.
  const layer = stage.layer();
  paintPixels(layer, pixels, theme);
  paintDots(layer, dots, theme);
}

/**
 * The /confetti ribbon `elapsed` ms after it landed: CONFETTI_ROWS rows of confetti over a dim caption,
 * then from CONFETTI_MS on the caption row alone.
 */
export function drawConfetti(seed: number, elapsed: number, width: number, theme: Theme): string[] {
  const stage = new Stage(width, CONFETTI_ROWS);
  stage.layer().put(0, CONFETTI_ROWS - 1, " ✦ confetti", { fg: theme.colors.dim });
  confettiLayers(stage, seed, elapsed, theme);
  const lines = stage.lines(theme.getColorMode());
  return elapsed >= CONFETTI_MS ? lines.slice(-1) : lines;
}
