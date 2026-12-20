// The confetti drawing particles.ts had before the paper flakes, kept unchanged as the cost baseline
// check_confetti.ts measures the new drawing against. Not shipped; nothing else imports it.
//
// Confetti for chat animations: seeded flakes drawn on Stage layers, so the layers below show through.
// Two cannons in the bottom corners fire across the stage and a radial burst scatters every way; each
// flake brakes under air drag, curls sideways, then sinks. Most flakes are braille pixel shapes (2 x 4
// dots a cell) that tumble; the rest are quadrant and half-block chunks that catch the light when flat.
// Positions are worked out in a stage of 1 x 1, so the burst fills a 6-row ribbon and a full screen
// alike. Pure and seeded (mulberry32): the same seed draws the same frames. Never automatic.
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Color } from "@earendil-works/pi-tui";
import { brailleGlyphs } from "../../compact-tool-rows/braille-dots.ts";
import { blend } from "../../compact-tool-rows/drawing.ts";
import { type Layer, Stage } from "../../compact-tool-rows/chat-animation/stage.ts";

/** From this time on there are no flakes: the final frame is the drawing under them. */
export const CONFETTI_MS = 2_500;
export const CONFETTI_ROWS = 6;
const TOKENS = ["accent", "mdLink", "success", "warning", "error"] as const;
type Token = (typeof TOKENS)[number];
/** A lit braille dot: column x of 2 per cell, row y of 4 per cell, and its flake's theme colour. */
export type Dot = { x: number; y: number; token: Token };
/** A chunk flake: one cell, its quadrant or half-block glyph, bold when flat, dimmed edge-on or fading. */
export type Pixel = { x: number; y: number; glyph: string; token: Token; bold: boolean; dim: boolean };

/** Braille pixel shapes, as dot offsets: a speck, bars, a diagonal pair, an L and a 2 x 2 block. */
const SHAPES: Record<string, [number, number][]> = {
  speck: [[0, 0]],
  across: [
    [0, 0],
    [1, 0],
  ],
  down: [
    [0, 0],
    [0, 1],
  ],
  diagonal: [
    [0, 0],
    [1, 1],
  ],
  ell: [
    [0, 0],
    [0, 1],
    [1, 1],
  ],
  block: [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
};
const SHAPE_NAMES = Object.keys(SHAPES);
/** Chunk glyphs facing the viewer (a flat flake) and seen edge-on. */
const FLAT_GLYPHS = ["▀", "▄", "▌", "▐", "▪", "▛", "▜", "▙", "▟"];
const EDGE_GLYPHS = ["▘", "▝", "▖", "▗", "▚", "▞"];
export const PIXEL_GLYPHS = [...FLAT_GLYPHS, ...EDGE_GLYPHS];

/**
 * One flake's launch, in a stage of 1 x 1 with y down. vx and vy in stage widths and heights a
 * second, drag k a second, delay and life in ms.
 */
export type Particle = {
  origin: "left" | "right" | "radial";
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  drag: number;
  gravity: number;
  swirl: number;
  spin: number;
  phase: number;
  delay: number;
  life: number;
  token: Token;
  /** A quadrant or half-block chunk instead of a braille shape. */
  chunk: boolean;
  shape: string;
};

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

/** The flakes `seed` launches on a stage of `columns` x `rows` cells: a third from each corner, the rest radial. */
export function confettiParticles(seed: number, columns: number, rows: number): Particle[] {
  const next = random(seed);
  const between = (low: number, high: number) => low + next() * (high - low);
  const count = Math.min(120, Math.max(8, Math.round(columns * rows * 0.15)));
  return Array.from({ length: count }, (_, i): Particle => {
    // Draw every number for every flake, in one order, so a flake never depends on the time asked.
    const origin = i % 3 === 0 ? "left" : i % 3 === 1 ? "right" : "radial";
    const drag = between(1.6, 2.4);
    const angle = between(0, 2 * Math.PI);
    const reach = between(0.5, 1);
    const rise = between(0.6, 1.25);
    const spread = between(0.15, 0.45);
    const delay = Math.round(between(0, origin === "radial" ? 100 : 150));
    const life = Math.min(Math.round(between(1_800, 2_450)), CONFETTI_MS - 1 - delay);
    const shared = {
      drag,
      gravity: between(0.5, 0.9),
      swirl: between(0.01, 0.04),
      spin: between(5, 9),
      phase: between(0, 2 * Math.PI),
      delay,
      life,
      token: TOKENS[Math.floor(next() * TOKENS.length)],
      chunk: next() < 0.3,
      shape: SHAPE_NAMES[Math.floor(next() * SHAPE_NAMES.length)],
    };
    if (origin === "radial") return { origin, x0: 0.5, y0: 0.55, vx: Math.cos(angle) * spread * drag, vy: Math.sin(angle) * spread * drag, ...shared };
    // A cannon: across `reach` of the width and up `rise` of the height, before drag stops it.
    return { origin, x0: origin === "left" ? 0 : 1, y0: 1, vx: (origin === "left" ? 1 : -1) * reach * drag, vy: -rise * drag, ...shared };
  });
}

/**
 * Where `p` is `t` ms after launch, in the 1 x 1 stage: undefined before its delay, after its life,
 * and (unless `unbounded`) off the stage. Drag brakes the launch speed exponentially; gravity pulls
 * toward a terminal speed of gravity / drag; a swirl curls it sideways as it slows.
 */
export function particleAt(p: Particle, t: number, unbounded = false): { x: number; y: number; s: number } | undefined {
  const s = (t - p.delay) / 1000;
  if (s < 0 || t - p.delay >= p.life) return undefined;
  const braked = (1 - Math.exp(-p.drag * s)) / p.drag;
  const curl = p.swirl * (1 - Math.exp(-p.drag * s));
  const x = p.x0 + p.vx * braked + curl * Math.sin(p.spin * s + p.phase);
  const y = p.y0 + p.vy * braked + (p.gravity / p.drag) * (s - braked) + curl * 0.5 * Math.cos(p.spin * s + p.phase);
  if (!unbounded && !(x >= 0 && x < 1 && y >= 0 && y < 1)) return undefined;
  return { x, y, s };
}

/** The braille dots lit `t` ms after launch on a stage of `columns` x `rows` cells. None from CONFETTI_MS on. */
export function confettiDots(seed: number, t: number, columns: number, rows: number): Dot[] {
  return t >= 0 && t < CONFETTI_MS ? dotsOf(confettiParticles(seed, columns, rows), t, columns, rows) : [];
}

function dotsOf(particles: readonly Particle[], t: number, columns: number, rows: number): Dot[] {
  const width = 2 * columns;
  const height = 4 * rows;
  const dots: Dot[] = [];
  for (const p of particles) {
    if (p.chunk) continue;
    const at = particleAt(p, t);
    if (!at) continue;
    // The shape tumbles: a quarter turn at a time, `spin` times a second.
    const turns = Math.floor(at.s * p.spin + p.phase) % 4;
    for (let [dx, dy] of SHAPES[p.shape]) {
      for (let turn = 0; turn < turns; turn++) [dx, dy] = [-dy, dx];
      const x = Math.floor(at.x * width) + dx;
      const y = Math.floor(at.y * height) + dy;
      if (x >= 0 && x < width && y >= 0 && y < height) dots.push({ x, y, token: p.token });
    }
  }
  return dots;
}

/** The chunk flakes `t` ms after launch, one cell each. None from CONFETTI_MS on. */
export function confettiPixels(seed: number, t: number, columns: number, rows: number): Pixel[] {
  return t >= 0 && t < CONFETTI_MS ? pixelsOf(confettiParticles(seed, columns, rows), t, columns, rows) : [];
}

function pixelsOf(particles: readonly Particle[], t: number, columns: number, rows: number): Pixel[] {
  const pixels: Pixel[] = [];
  particles.forEach((p, i) => {
    if (!p.chunk) return;
    const at = particleAt(p, t);
    if (!at) return;
    // The flake wobbles: flat-on while |cos| is high, edge-on near 0.
    const face = Math.cos(at.s * p.spin + p.phase);
    const flat = Math.abs(face) > 0.6;
    const glyphs = flat ? FLAT_GLYPHS : EDGE_GLYPHS;
    const glyph = glyphs[(i + Math.floor(at.s * p.spin)) % glyphs.length];
    const fading = t - p.delay > p.life - 350;
    pixels.push({ x: Math.floor(at.x * columns), y: Math.floor(at.y * rows), glyph, token: p.token, bold: flat && !fading, dim: Math.abs(face) < 0.3 || fading });
  });
  return pixels;
}

/** A new top layer of `stage` with `dots` packed into braille glyphs; each cell takes its last dot's colour. */
export function fxLayer(stage: Stage, dots: readonly Dot[], theme: Theme): Layer {
  const layer = stage.layer();
  const masks = new Map<number, number[]>();
  const tokens = new Map<number, Dot["token"]>();
  for (const { x, y, token } of dots) {
    const row = y >> 2;
    let mask = masks.get(row);
    if (!mask) masks.set(row, (mask = new Array<number>(2 * stage.columns).fill(0)));
    mask[x] |= 1 << (y & 3);
    tokens.set(row * stage.columns + (x >> 1), token);
  }
  const colors = theme.colors as Record<string, Color | undefined>;
  const glyphs = new Map([...masks].map(([row, mask]) => [row, brailleGlyphs(mask)]));
  for (const [cell, token] of tokens) {
    const row = Math.floor(cell / stage.columns);
    const column = cell % stage.columns;
    layer.put(column, row, glyphs.get(row)![column], { fg: colors[token] ?? theme.colors.accent });
  }
  return layer;
}

/** A new top layer of `stage` with the chunk flakes; a dimmed one is blended halfway to the dim colour. */
export function pixelLayer(stage: Stage, pixels: readonly Pixel[], theme: Theme): Layer {
  const layer = stage.layer();
  const colors = theme.colors as Record<string, Color | undefined>;
  for (const { x, y, glyph, token, bold, dim } of pixels) {
    const fg = colors[token] ?? theme.colors.accent;
    layer.put(x, y, glyph, { fg: dim ? blend(fg, theme.colors.dim, 0.5) : fg, bold });
  }
  return layer;
}

/** Both confetti layers over what `stage` already holds: the chunks, then the braille flakes on top. */
export function confettiLayers(stage: Stage, seed: number, t: number, theme: Theme): void {
  if (!(t >= 0 && t < CONFETTI_MS)) return;
  const particles = confettiParticles(seed, stage.columns, stage.rows);
  pixelLayer(stage, pixelsOf(particles, t, stage.columns, stage.rows), theme);
  fxLayer(stage, dotsOf(particles, t, stage.columns, stage.rows), theme);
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
