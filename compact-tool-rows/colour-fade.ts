// A colour that moves to the next state's colour: the editor border's phase, a tool row's glyph
// and timer as the call ends. It eases in and out over FADE_MS and jumps at once unless motion is
// full. Pure and clock-free: the view that draws it redraws on the frames it already runs.
import { landsAtOnce } from "./frame-clock.ts";

/** How long a colour takes to reach the next state's. */
export const FADE_MS = 400;

/** How far a fade begun `sinceMs` ago has gone: 0 to 1, ease-in-out cubic; 1 at once unless motion is full. */
export function fadeAmount(sinceMs: number): number {
  if (landsAtOnce() || sinceMs >= FADE_MS) return 1;
  if (sinceMs <= 0) return 0;
  const t = sinceMs / FADE_MS;
  return t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
}

/** A colour (or a list of them, as a wave's ramp) on its way from `from` to `to`, begun at `at`. */
export type Fade<C> = { from: C; to: C; at: number };
/** Mixes `amount` of the way from one colour to another. */
export type Mix<C> = (from: C, to: C, amount: number) => C;

/** The colour `fade` shows at `now`: `to` itself once it has arrived, so a view at rest draws its own colour. */
export function fadeColour<C>(fade: Fade<C>, now: number, mix: Mix<C>): C {
  const amount = fadeAmount(now - fade.at);
  return amount >= 1 ? fade.to : mix(fade.from, fade.to, amount);
}

/**
 * `fade` heading for `to`. A new target starts from the colour shown at `now`, not from the old
 * start, so a second change within FADE_MS does not jump back. Without a fade the colour rests at `to`.
 */
export function fadeToward<C>(fade: Fade<C> | undefined, to: C, now: number, mix: Mix<C>): Fade<C> {
  if (!fade) return { from: to, to, at: now - FADE_MS };
  if (fade.to === to) return fade;
  return { from: fadeColour(fade, now, mix), to, at: now };
}
