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

/**
 * Whether the clock runs at the motion setting's pace. slowed: the terminal lost focus; the pane may
 * still be on screen (Rex sends a focus-out when another pane takes focus), so timers and spinners
 * step once a second and nothing glides. held: a pi overlay covers the whole transcript; nothing on
 * the clock draws but the owners that run while held.
 */
export type Hold = { state: "running" } | { state: "slowed"; cause: "focus lost" } | { state: "held"; cause: "overlay covers the transcript" };

type Clock = {
  frames: Map<object, Frame>;
  timer: ReturnType<typeof setInterval> | undefined;
  /** The timer's period; unset on a clock made by an older copy of this module. */
  timerMs?: number;
  /** Unset on a clock made by an older copy of this module: full. */
  motion?: Motion;
  /** Unset means on. */
  holdWhenHidden?: boolean;
  /** The terminal reported focus out, and no focus in or other input since. */
  focusLost?: boolean;
  /** pi's overlays cover every cell of the transcript in the frame it last drew. */
  covered?: boolean;
  /** Owners whose frames run while the clock is slowed or held: they draw above pi's overlays. */
  whileHeld?: WeakSet<object>;
  /** When the slowed clock last drew the owners that are not in whileHeld. */
  slowedAt?: number;
  /** Told after each motion change: for views that left the clock under one motion and move again under another. */
  motionListeners?: Set<() => void>;
  /** Reads pi's screen mode, "regular" or "fullscreen"; unset until an extension has the TUI. */
  readMode?: () => string | undefined;
  /** Reads what pi last wrote in regular mode: every line, and the index of the first one in the window. */
  readScreen?: () => Screen | undefined;
};

/** The transcript as pi last wrote it: all its lines, and the index of the first line inside the terminal window. */
export type Screen = { lines: readonly string[]; top: number };

const CLOCK = Symbol.for("pi-animations.frame-clock");
const clock: Clock = ((globalThis as Record<symbol, Clock | undefined>)[CLOCK] ??= { frames: new Map(), timer: undefined });

const runsWhileHeld = (owner: object) => clock.whileHeld?.has(owner) === true;

/** The one decision of whether the clock is slowed or held, and why. */
export function holdState(): Hold {
  if (clock.holdWhenHidden === false) return { state: "running" };
  if (clock.covered) return { state: "held", cause: "overlay covers the transcript" };
  if (clock.focusLost) return { state: "slowed", cause: "focus lost" };
  return { state: "running" };
}

/** The motion animations draw at: the setting, at most reduced while the clock is slowed or held. */
function drawnMotion(): Motion {
  const motion = currentMotion();
  return motion === "full" && holdState().state !== "running" ? "reduced" : motion;
}

function timerPeriod(): number | undefined {
  const motion = currentMotion();
  if (clock.frames.size === 0 || motion === "off") return undefined;
  const pace = motion === "reduced" ? REDUCED_FRAME_MS : FRAME_MS;
  const hold = holdState().state;
  if (hold === "running" || [...clock.frames.keys()].some(runsWhileHeld)) return pace;
  return hold === "slowed" ? REDUCED_FRAME_MS : undefined;
}

function syncTimer(): void {
  const period = timerPeriod();
  if (clock.timer !== undefined && clock.timerMs === period) return;
  // A timer of unknown period (an older copy of this module, or a harness that draws by hand) stays until no frame is left.
  if (clock.timer !== undefined && clock.timerMs === undefined && period !== undefined) return;
  if (clock.timer !== undefined) clearInterval(clock.timer);
  clock.timer = period === undefined ? undefined : setInterval(tick, period);
  clock.timerMs = period;
}

/**
 * Draw one tick: every frame in `frames` that `skip` does not name, each dropped when it returns
 * false or throws. A frame that throws does not stop the others; the errors come back so the caller
 * can raise them.
 */
export function drawFrames(frames: Map<object, Frame>, now: number, skip?: (owner: object) => boolean): unknown[] {
  const errors: unknown[] = [];
  for (const [owner, frame] of [...frames]) {
    // An owner stopped or replaced by an earlier frame of this tick is skipped.
    if (frames.get(owner) !== frame || skip?.(owner)) continue;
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
  const now = Date.now();
  const hold = holdState().state;
  // Slowed at full motion, the owners not in whileHeld draw about once a second, also while
  // whileHeld owners keep the timer at FRAME_MS; held, they never draw.
  const throttled = hold === "slowed" && currentMotion() === "full";
  let skip: ((owner: object) => boolean) | undefined;
  if (hold === "held" || (throttled && now - (clock.slowedAt ?? -Infinity) < REDUCED_FRAME_MS - FRAME_MS)) skip = (owner) => !runsWhileHeld(owner);
  else if (throttled) clock.slowedAt = now;
  const errors = drawFrames(clock.frames, now, skip);
  syncTimer();
  // A broken frame surfaces as it did on its own interval, after every other frame has drawn.
  if (errors.length > 0) throw errors[0];
}

/**
 * Run `frame` on every tick until it returns false or `stopFrames(owner)`. Calling it again for
 * the same owner replaces its frame. The owner is an object made once per extension instance, so
 * one instance never stops another's frames. `whileHeld` keeps the frames at full pace while the
 * clock is slowed or held: for what draws above pi's overlays, which the user still sees.
 */
export function runFrames(owner: object, frame: Frame, options?: { whileHeld?: boolean }): void {
  clock.frames.set(owner, frame);
  if (options?.whileHeld) (clock.whileHeld ??= new WeakSet()).add(owner);
  else clock.whileHeld?.delete(owner);
  // Off keeps the frames, without a timer, so they run again if motion comes back.
  syncTimer();
}

/** The motion every animation on this clock follows, in every extension. */
export function currentMotion(): Motion {
  return clock.motion ?? "full";
}

/**
 * Set the motion. Every owner draws once at the new motion, so none keeps a moving frame under off
 * and one that stops for it leaves the clock; then every motion listener hears it, and the clock
 * restarts at the new pace, or stops for off.
 */
export function setMotion(motion: Motion): void {
  if (currentMotion() === motion) return;
  clock.motion = motion;
  const held = holdState().state === "held";
  const errors = drawFrames(clock.frames, Date.now(), held ? (owner) => !runsWhileHeld(owner) : undefined);
  for (const listener of [...(clock.motionListeners ?? [])]) {
    try {
      listener();
    } catch (error) {
      errors.push(error);
    }
  }
  syncTimer();
  if (errors.length > 0) throw errors[0];
}

/**
 * Hear each motion change, after every owner on the clock has drawn at the new motion: for a view
 * that is off the clock because the old motion held it still. Returns the function that stops it.
 */
export function onMotionChange(listener: () => void): () => void {
  const listeners = (clock.motionListeners ??= new Set());
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Set `holdWhenHidden`: false keeps the clock running whatever the terminal and pi's overlays report. */
export function setHoldWhenHidden(on: boolean): void {
  clock.holdWhenHidden = on;
  syncTimer();
}

/** Focus out (true) or in (false). Callers pass false on any other input too, so a lost CSI I cannot leave the clock slowed. */
export function setFocusLost(lost: boolean): void {
  if ((clock.focusLost ?? false) === lost) return;
  clock.focusLost = lost;
  syncTimer();
}

export function setTranscriptCovered(covered: boolean): void {
  if ((clock.covered ?? false) === covered) return;
  clock.covered = covered;
  syncTimer();
}

/** The time a looping animation (wave, sweep, breathing) is drawn at: still at 0 unless motion is full. */
export function loopMs(ms: number): number {
  return drawnMotion() === "full" ? ms : 0;
}

/** The time a spinner is drawn at: it steps at most once a second in reduced motion, and holds in off. */
export function spinnerMs(ms: number): number {
  const motion = drawnMotion();
  return motion === "full" ? ms : motion === "reduced" ? Math.floor(ms / REDUCED_FRAME_MS) * REDUCED_FRAME_MS : 0;
}

/** Whether a transition (landing, fade, ease, chat animation) draws its last frame at once. */
export function landsAtOnce(): boolean {
  return drawnMotion() !== "full";
}

/** Stop the owner's frames. The clock stops when no owner is left. */
export function stopFrames(owner: object): void {
  clock.frames.delete(owner);
  syncTimer();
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
