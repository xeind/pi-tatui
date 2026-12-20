// One 40 ms clock for every pi animation. Each extension used to run its own interval; on
// unaligned phases their redraws asked pi-tui for a frame every few milliseconds, and pi-tui
// draws up to every 16 ms. On one clock, every frame of a tick runs in the same turn, so pi-tui
// merges their redraws into one render: 25 a second at most, whatever is animating.
//
// The clock lives on globalThis, so every extension and every copy of this module shares it.

/** One frame every 40 ms: 25 a second. */
export const FRAME_MS = 40;

/** In reduced motion the clock ticks once a second: timers and spinners step, nothing glides. */
export const REDUCED_FRAME_MS = 1_000;

/**
 * How much the screen may move. full: every animation. reduced: no waves, sweeps, breathing or
 * transitions; the clock ticks once a second. off: the clock never ticks.
 */
export const MOTIONS = ["full", "reduced", "off"] as const;
export type Motion = (typeof MOTIONS)[number];

/** Draws one frame; returns whether it wants the next one. */
export type Frame = (now: number) => boolean;

type Clock = {
  frames: Map<object, Frame>;
  timer: ReturnType<typeof setInterval> | undefined;
  /** Unset on a clock made by an older copy of this module: full. */
  motion?: Motion;
  /** Reads pi's screen mode, "regular" or "fullscreen"; unset until an extension has the TUI. */
  readMode?: () => string | undefined;
  /** Reads what pi last wrote in regular mode: every line, and the index of the first one in the window. */
  readScreen?: () => Screen | undefined;
};

/** The transcript as pi last wrote it: all its lines, and the index of the first line inside the terminal window. */
export type Screen = { lines: readonly string[]; top: number };

const CLOCK = Symbol.for("pi-animations.frame-clock");
const clock: Clock = ((globalThis as Record<symbol, Clock | undefined>)[CLOCK] ??= { frames: new Map(), timer: undefined });

function stopIfIdle(): void {
  if (clock.frames.size > 0 || clock.timer === undefined) return;
  clearInterval(clock.timer);
  clock.timer = undefined;
}

/**
 * Draw one tick: every frame in `frames`, each dropped when it returns false or throws. A frame
 * that throws does not stop the others; the errors come back so the caller can raise them.
 */
export function drawFrames(frames: Map<object, Frame>, now: number): unknown[] {
  const errors: unknown[] = [];
  for (const [owner, frame] of [...frames]) {
    // An owner stopped or replaced by an earlier frame of this tick is skipped.
    if (frames.get(owner) !== frame) continue;
    let more = false;
    try {
      more = frame(now);
    } catch (error) {
      errors.push(error);
    }
    if (!more && frames.get(owner) === frame) frames.delete(owner);
  }
  return errors;
}

function tick(): void {
  const errors = drawFrames(clock.frames, Date.now());
  stopIfIdle();
  // A broken frame surfaces as it did on its own interval, after every other frame has drawn.
  if (errors.length > 0) throw errors[0];
}

/**
 * Run `frame` on every tick until it returns false or `stopFrames(owner)`. Calling it again for
 * the same owner replaces its frame. The owner is an object made once per extension instance, so
 * one instance never stops another's frames.
 */
export function runFrames(owner: object, frame: Frame): void {
  clock.frames.set(owner, frame);
  startClock();
}

function startClock(): void {
  const motion = currentMotion();
  // Off keeps the frames, without a timer, so they run again if motion comes back.
  if (clock.timer !== undefined || clock.frames.size === 0 || motion === "off") return;
  clock.timer = setInterval(tick, motion === "reduced" ? REDUCED_FRAME_MS : FRAME_MS);
}

/** The motion every animation on this clock follows, in every extension. */
export function currentMotion(): Motion {
  return clock.motion ?? "full";
}

/** Set the motion; a running clock restarts at the new pace, or stops for off. */
export function setMotion(motion: Motion): void {
  if (currentMotion() === motion) return;
  clock.motion = motion;
  if (clock.timer !== undefined) clearInterval(clock.timer);
  clock.timer = undefined;
  startClock();
}

/** The time a looping animation (wave, sweep, breathing) is drawn at: still at 0 unless motion is full. */
export function loopMs(ms: number): number {
  return currentMotion() === "full" ? ms : 0;
}

/** The time a spinner is drawn at: it steps at most once a second in reduced motion, and holds in off. */
export function spinnerMs(ms: number): number {
  const motion = currentMotion();
  return motion === "full" ? ms : motion === "reduced" ? Math.floor(ms / REDUCED_FRAME_MS) * REDUCED_FRAME_MS : 0;
}

/** Whether a transition (landing, fade, ease, chat animation) draws its last frame at once. */
export function landsAtOnce(): boolean {
  return currentMotion() !== "full";
}

/** Stop the owner's frames. The clock stops when no owner is left. */
export function stopFrames(owner: object): void {
  clock.frames.delete(owner);
  stopIfIdle();
}

/** Tell the clock how to read pi's screen mode. The mode can change in a session, so it is read on each use. */
export function setScreenModeSource(readMode: () => string | undefined): void {
  clock.readMode = readMode;
}

/**
 * Whether lines that are already in the transcript must not change any more. In regular mode pi
 * writes into the terminal's own scrollback, and a change to a line above the window makes
 * pi-tui clear the scrollback and write the whole transcript again: an animation there is a
 * redraw of everything 25 times a second, and the terminal's scrollbar flickers. Rows that are
 * still running stay near the bottom and may animate; an earlier turn's rows may not.
 */
export function historyIsStill(): boolean {
  return clock.readMode?.() === "regular";
}

/** Tell the clock how to read what pi last wrote to the terminal. */
export function setScreenSource(readScreen: () => Screen | undefined): void {
  clock.readScreen = readScreen;
}

/** The first line of `lines` that has something on it: what a view is looked up by. */
export function probeLine(lines: readonly string[]): string | undefined {
  return lines.find((line) => line.trim() !== "");
}

/**
 * Whether a view must hold still because it has scrolled out of the window in regular mode (see
 * historyIsStill for why a change there is costly). `firstLine` is the view's first line as it
 * was last drawn. A view that cannot be found on the screen holds still too: a missed animation
 * costs nothing, a redraw of everything 25 times a second flickers.
 */
export function scrolledAway(firstLine: string | undefined): boolean {
  if (!historyIsStill()) return false;
  const screen = clock.readScreen?.();
  if (!screen || !firstLine) return true;
  // Pi appends its own reset codes to a line, so the line is known by how it starts. The newest match counts.
  for (let index = screen.lines.length - 1; index >= 0; index--) {
    if (screen.lines[index].startsWith(firstLine)) return index < screen.top;
  }
  return true;
}

/** Whether the owner's frames are running. */
export function runsFrames(owner: object): boolean {
  return clock.frames.has(owner);
}
