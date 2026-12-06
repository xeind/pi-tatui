// The timing of a band of brightness that crosses a line of text. No imports, so code that runs
// before tui loads, or without it, can use it.

/** Brightness steps of the shimmer above the resting colour; the band is 2 * SHIMMER_STEPS - 1 characters wide. */
export const SHIMMER_STEPS = 4;
/** The band crosses about 45 characters a second, then rests before the next pass. */
const SHIMMER_MS_PER_CHARACTER = 22;
const SHIMMER_REST_MS = 300;

/**
 * Brightness (0 to SHIMMER_STEPS) of one character of a running line, `ms` into the animation.
 * The band enters from the left, leaves on the right, rests SHIMMER_REST_MS, and starts again.
 */
export function shimmerLevel(index: number, length: number, ms: number): number {
  const passMs = (length + 2 * SHIMMER_STEPS) * SHIMMER_MS_PER_CHARACTER;
  const center = (ms % (passMs + SHIMMER_REST_MS)) / SHIMMER_MS_PER_CHARACTER - SHIMMER_STEPS;
  return Math.max(0, SHIMMER_STEPS - Math.round(Math.abs(index - center)));
}
