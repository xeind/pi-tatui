// One 40 ms clock for every pi animation. Each extension used to run its own interval; on
// unaligned phases their redraws asked pi-tui for a frame every few milliseconds, and pi-tui
// draws up to every 16 ms. On one clock, every frame of a tick runs in the same turn, so pi-tui
// merges their redraws into one render: 25 a second at most, whatever is animating.
//
// The clock lives on globalThis, so every extension and every copy of this module shares it.

/** One frame every 40 ms: 25 a second. */
export const FRAME_MS = 40;

/** Draws one frame; returns whether it wants the next one. */
export type Frame = (now: number) => boolean;

type Clock = {
  frames: Map<object, Frame>;
  timer: ReturnType<typeof setInterval> | undefined;
  /** Reads pi's screen mode, "regular" or "fullscreen"; unset until an extension has the TUI. */
  readMode?: () => string | undefined;
};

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
  clock.timer ??= setInterval(tick, FRAME_MS);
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

/** Whether the owner's frames are running. */
export function runsFrames(owner: object): boolean {
  return clock.frames.has(owner);
}
