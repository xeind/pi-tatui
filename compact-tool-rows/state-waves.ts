// The 6-cell waves of the working states on the editor border and of the waiting row. Pure.
// Ported from the border preview the user approved (spark-settings-samples wave_gallery.py,
// 2026-12-06): comet and ribbon are wave-format.ts's shapes; comet wake and ekg are new. Every wave
// holds each cell 0.25 s, staggered across the cells, so a cell changes at most 4 times a second.
import { type BreathingWave, breathingGlyphs } from "./breathing-waves.ts";
import { WAVE_SHAPES } from "./wave-format.ts";

export const STATE_CELLS = 6;
const HOLD = 0.25;
/** Radians a wave-format.ts shape advances in a second, as there. */
const WAVE_SPEED = 5;

/** A dot column lighting `rowsFromBottom`, 0 the bottom row, as a mask of rows from the top. */
const up = (...rowsFromBottom: number[]): number => rowsFromBottom.reduce((mask, row) => (row >= 0 && row <= 3 ? mask | (1 << (3 - row)) : mask), 0);
/** `a` modulo `b`, never negative. */
const mod = (a: number, b: number): number => ((a % b) + b) % b;

/** A wave-format.ts shape (by index), held like the other state waves. */
export function shapeWave(shape: number, reverse = false): BreathingWave {
  const { name, rows } = WAVE_SHAPES[shape];
  return {
    name,
    period: 1,
    hold: HOLD,
    draw: (t, n) => Array.from({ length: n }, (_, column) => rows(reverse ? n - 1 - column : column, t * WAVE_SPEED, n).reduce((mask, row) => mask | (1 << row), 0)),
  };
}

/** One crest that crosses every 1.6 s and leaves a fading wake: writing. */
export const COMET_WAKE: BreathingWave = {
  name: "comet wake",
  period: 1.6,
  hold: HOLD,
  draw: (t, n) => {
    const head = (mod(t, 1.6) / 1.6) * (n + 8) - 2;
    return Array.from({ length: n }, (_, column) => {
      const behind = head - column;
      if (behind < -1.5 || behind > 9) return up(0);
      const strength = Math.exp(-Math.max(0, behind) / 3.2) * (behind >= 0 ? 1 : Math.max(0, 1 + behind / 1.5));
      const top = Math.min(3, Math.max(0, Math.round(strength * 3)));
      return top >= 2 ? up(top, top - 1) : up(top);
    });
  },
};

/** The heights of the ekg trace, repeated along the strip. */
const TRACE = [1, 1, 1, 2, 1, 0, 3, 2, 0, 1, 1, 2, 2, 1, 1, 1, 1, 1, 1, 1];
/** A still trace that a light sweeps every 1.8 s: waiting for the user. */
export const EKG: BreathingWave = { name: "ekg", period: 1.8, hold: HOLD, draw: (_t, n) => Array.from({ length: n }, (_, column) => up(TRACE[column % TRACE.length])) };

/** How lit each dot column of the ekg is at `t`, 0 to 1: the light, not the trace, moves. */
export function ekgGlow(t: number, n: number): number[] {
  const head = (mod(t, 1.8) / 1.8) * n;
  return Array.from({ length: n }, (_, column) => Math.exp(-mod(head - column, n) / 5.5));
}

/**
 * The cells of `wave` at `t` seconds, each with how lit it is, 0 to 1: how high it reaches, or for
 * the ekg how near the sweeping light is.
 */
export function stateGlyphs(wave: BreathingWave, t: number, cells = STATE_CELLS): { glyph: string; level: number }[] {
  const glyphs = breathingGlyphs(wave, t, cells);
  if (wave !== EKG) return glyphs.map(({ glyph, crest }) => ({ glyph, level: crest }));
  const glow = ekgGlow(t, cells * 2);
  return glyphs.map(({ glyph }, i) => ({ glyph, level: Math.max(glow[2 * i], glow[2 * i + 1]) }));
}
