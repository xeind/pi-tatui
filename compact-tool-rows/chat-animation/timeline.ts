// Choreography for chat animations: named clips that run from 0 to 1, put in sequence, in parallel or
// staggered. A timeline is a pure function of the time since the animation landed, and from its end
// on every clip is exactly 1, so the final frame never moves. Pure.

/** How far each named clip has got at a moment, 0 to 1 (a spring may pass 1 on its way). */
export type Progress = Record<string, number>;
/** `ms` long; `at(t)` gives each clip's progress `t` ms after the start. Clip names are unique. */
export type Timeline = { ms: number; at(t: number): Progress };

export const easeOut = (u: number) => 1 - (1 - u) ** 3;
/** An ease that overshoots by about a fifth, swings back, and ends exactly at 1. */
export const spring = (u: number) => 1 - Math.exp(-5 * u) * Math.cos(3 * Math.PI * u) * (1 - u);

const clamp = (u: number) => Math.min(1, Math.max(0, u));

/** `from` springing to `to`, `u` (0 to 1) of the way through; `to` from 1 on. */
export function springTo(from: number, to: number, u: number): number {
  return u >= 1 ? to : from + (to - from) * spring(clamp(u));
}

/** One clip: 0 before it starts, `ease` of its share while it runs, 1 once it ends. */
export function clip(name: string, ms: number, ease: (u: number) => number = easeOut): Timeline {
  return { ms, at: (t) => ({ [name]: t >= ms ? 1 : t <= 0 ? 0 : ease(t / ms) }) };
}

/** `part` started `delayMs` late. */
function delayed(delayMs: number, part: Timeline): Timeline {
  return { ms: delayMs + part.ms, at: (t) => part.at(t - delayMs) };
}

/** Parts that start together; it lasts as long as the longest. */
export function parallel(...parts: Timeline[]): Timeline {
  return { ms: Math.max(0, ...parts.map((part) => part.ms)), at: (t) => Object.assign({}, ...parts.map((part) => part.at(t))) };
}

/** Parts one after another. */
export function sequence(...parts: Timeline[]): Timeline {
  let start = 0;
  return parallel(
    ...parts.map((part) => {
      const shifted = delayed(start, part);
      start += part.ms;
      return shifted;
    }),
  );
}

/** Parts that each start `gapMs` after the one before. */
export function stagger(gapMs: number, parts: Timeline[]): Timeline {
  return parallel(...parts.map((part, i) => delayed(i * gapMs, part)));
}
