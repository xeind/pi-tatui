// Confetti for chat animations: seeded particles drawn as braille dots on a Stage layer, so the layers
// below show through. Each cell holds 2 x 4 dots. A particle launches from below the stage, rises,
// then drifts down slower, as paper does. Run only on request (/confetti); never automatic.
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Color } from "@earendil-works/pi-tui";
import { brailleGlyphs } from "../braille-dots.ts";
import { type Layer, Stage } from "./stage.ts";

/** From this time on there are no dots: the final frame is the drawing under them. */
export const CONFETTI_MS = 2_500;
export const CONFETTI_ROWS = 4;
const TOKENS = ["accent", "mdLink", "success", "warning", "error"] as const;
/** A lit dot: column x of 2 per cell, row y of 4 per cell, and the theme colour of its particle. */
export type Dot = { x: number; y: number; token: (typeof TOKENS)[number] };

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

/** The dots lit `t` ms after launch on a stage of `columns` x `rows` cells. None from CONFETTI_MS on. */
export function confettiDots(seed: number, t: number, columns: number, rows: number): Dot[] {
  if (!(t >= 0 && t < CONFETTI_MS)) return [];
  const width = 2 * columns;
  const height = 4 * rows;
  const next = random(seed);
  const count = Math.min(96, Math.max(6, Math.round(columns * rows * 0.15)));
  const dots: Dot[] = [];
  for (let i = 0; i < count; i++) {
    // Draw every number for every particle, in one order, so each particle is the same at any t.
    const x0 = next() * width;
    const drift = (next() - 0.5) * 12;
    const rise = 0.35 + next() * 0.3;
    const peak = height * (0.55 + next() * 0.45);
    const delay = next() * 0.5;
    const phase = next() * 2 * Math.PI;
    const token = TOKENS[Math.floor(next() * TOKENS.length)];
    const s = t / 1000 - delay;
    if (s < 0) continue;
    // Up under gravity g to `peak` in `rise` seconds, then down at a third of g, fluttering.
    const g = (2 * peak) / rise ** 2;
    const falling = s - rise;
    const y = falling < 0 ? height - g * rise * s + (g * s * s) / 2 : height - peak + (g / 3) * falling * falling * 0.5;
    const x = x0 + drift * s + (falling > 0 ? Math.sin(falling * 9 + phase) * 1.5 : 0);
    // A flake of two dots that tumbles: flat, then upright, 8 times a second.
    const upright = Math.floor(s * 8 + phase) % 2 === 1;
    for (const [dx, dy] of [[0, 0], upright ? [0, 1] : [1, 0]]) {
      const px = Math.floor(x) + dx;
      const py = Math.floor(y) + dy;
      if (px >= 0 && px < width && py >= 0 && py < height) dots.push({ x: px, y: py, token });
    }
  }
  return dots;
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

/**
 * The /confetti ribbon `elapsed` ms after it landed: 4 rows of confetti over a dim caption, then from
 * CONFETTI_MS on the caption row alone.
 */
export function drawConfetti(seed: number, elapsed: number, width: number, theme: Theme): string[] {
  const stage = new Stage(width, CONFETTI_ROWS);
  stage.layer().put(0, CONFETTI_ROWS - 1, " ✦ confetti", { fg: theme.colors.dim });
  fxLayer(stage, confettiDots(seed, elapsed, width, CONFETTI_ROWS), theme);
  const lines = stage.lines(theme.getColorMode());
  return elapsed >= CONFETTI_MS ? lines.slice(-1) : lines;
}
