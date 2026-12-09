// Chat animations as transcript entries: chatAnimation(pi, spec) appends one, and the renderer pi-tatui
// registers draws it. An entry plays once from its landing time, then holds its final frame: in
// scrollback, in a reopened session, and in regular mode once it is above the window. The shared frame
// clock runs for it only while it plays. Public pi API only (appendEntry, registerEntryRenderer).
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { FRAME_MS, probeLine, runFrames, scrolledAway, stopFrames } from "../frame-clock.ts";
import { describeAnimation, drawAnimation, playMs } from "./draw.ts";
import { CONFETTI_MS, drawConfetti } from "./particles.ts";
import { validateSpec } from "./spec.ts";

export const CHAT_ANIMATION_ENTRY = "pi-tatui.chat-animation";
/** A /confetti ribbon. Not a kind of the model's tool: confetti runs only when the user asks. */
export const CONFETTI_ENTRY = "pi-tatui.confetti";
const CLOCK_WIDGET = "chat-animation-clock";

/**
 * Append an animation to the transcript, from any extension. The entry plays as it lands. Refused,
 * with one sentence per bad field, when `spec` is not valid; nothing is appended then.
 */
export function chatAnimation(pi: ExtensionAPI, spec: unknown): { ok: true } | { errors: string[] } {
  const checked = validateSpec(spec);
  if ("errors" in checked) return checked;
  pi.appendEntry(CHAT_ANIMATION_ENTRY, { spec: checked.spec });
  return { ok: true };
}

/**
 * A component that draws `spec` landed at `landedAt`: it plays, asking `redraw` for each frame on the
 * shared frame clock, then holds its final frame. Its frame owner sits in `playing` while it plays.
 */
export function animationView(spec: unknown, landedAt: number, theme: Theme, redraw: () => void, playing: Set<object>, expanded = false): Component {
  const owner = {};
  let start = landedAt;
  /** Unfolded by a click; a replay folds it again after its hold. */
  let open = false;
  let folded = false;
  let foldTimer: ReturnType<typeof setTimeout> | undefined;
  let drawn: string[] | undefined;
  let still: { width: number; lines: string[] } | undefined;
  const view = {
    landedAt,
    render(width: number): string[] {
      try {
        const checked = validateSpec(spec);
        if ("errors" in checked) return [truncateToWidth(theme.fg("dim", ` animation not shown: ${checked.errors[0]}`), width, "…")];
        const play = playMs(checked.spec);
        const elapsed = playedFor(start, play, drawn);
        if (elapsed < play) {
          playFrames(owner, start, play, redraw, playing);
          return (drawn = drawAnimation(checked.spec, elapsed, width, theme));
        }
        if (still?.width !== width) still = { width, lines: drawAnimation(checked.spec, play, width, theme) };
        // Above the window in regular mode, history holds still: folded or not, it stays as it was.
        if (drawn === undefined || !scrolledAway(probeLine(drawn))) {
          const tall = !expanded && !open && still.lines.length > FOLD_ROWS;
          const holdLeft = start + play + FOLD_AFTER_MS - Date.now();
          folded = tall && holdLeft <= 0;
          if (tall && holdLeft > 0 && !foldTimer) {
            foldTimer = setTimeout(() => {
              foldTimer = undefined;
              redraw();
            }, holdLeft);
            foldTimer.unref?.();
          }
        }
        return (drawn = folded ? [truncateToWidth(theme.fg("dim", ` ▸ ${describeAnimation(checked.spec)}`), width, "…")] : still.lines);
      } catch {
        // A throw inside pi's render would end pi: the animation draws a plain word instead.
        return [truncateToWidth(" animation", width, "")];
      }
    },
    invalidate() {
      still = undefined;
    },
    replay() {
      start = Date.now();
      open = false;
      drawn = undefined;
      redraw();
    },
    /** Fullscreen: a left click unfolds a folded line, and plays a full animation again. */
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left") return undefined;
      if (folded) {
        open = true;
        redraw();
      } else view.replay();
      return { handled: true };
    },
  };
  return track(view);
}

/** A tall animation (over FOLD_ROWS rows at rest) folds to one summary line this long after it plays. */
export const FOLD_AFTER_MS = 4_000;
const FOLD_ROWS = 3;

type Replayable = Component & { landedAt: number; replay(): void };
/** The newest animation view, for /replay. A view pi rebuilds replaces the one before it. */
let newest: Replayable | undefined;

function track<T extends Replayable>(view: T): T {
  if (!newest || view.landedAt >= newest.landedAt) newest = view;
  return view;
}

/**
 * How long a view landed at `landedAt` has played, or `play` when it holds still: played out, or in
 * regular mode above the window (history holds still there). Asked only once drawn: before its first
 * frame an entry is nowhere on screen yet.
 */
function playedFor(landedAt: number, play: number, drawn: string[] | undefined): number {
  const elapsed = Number.isFinite(landedAt) ? Date.now() - landedAt : Number.POSITIVE_INFINITY;
  return elapsed >= play || (drawn !== undefined && scrolledAway(probeLine(drawn))) ? play : elapsed;
}

/** Run the shared frame clock for `owner` until `play` ms after `landedAt`; it sits in `playing` meanwhile. */
function playFrames(owner: object, landedAt: number, play: number, redraw: () => void, playing: Set<object>): void {
  playing.add(owner);
  runFrames(owner, (now) => {
    redraw();
    if (now - landedAt <= play + FRAME_MS) return true;
    playing.delete(owner);
    return false;
  });
}

/** A /confetti ribbon landed at `landedAt`: it plays, then holds its caption row. */
function confettiView(seed: unknown, landedAt: number, theme: Theme, redraw: () => void, playing: Set<object>): Component {
  const owner = {};
  const fixed = typeof seed === "number" && Number.isFinite(seed) ? seed : 0;
  let start = landedAt;
  let drawn: string[] | undefined;
  const view = {
    landedAt,
    replay() {
      start = Date.now();
      drawn = undefined;
      redraw();
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left") return undefined;
      view.replay();
      return { handled: true };
    },
    render(width: number): string[] {
      try {
        const elapsed = playedFor(start, CONFETTI_MS, drawn);
        if (elapsed < CONFETTI_MS) playFrames(owner, start, CONFETTI_MS, redraw, playing);
        return (drawn = drawConfetti(fixed, elapsed, width, theme));
      } catch {
        return [truncateToWidth(" confetti", width, "")];
      }
    },
    invalidate() {},
  };
  return track(view);
}

/** Draw chat animation entries and add /confetti and /replay. pi-tatui calls this once. */
export function registerChatAnimations(pi: ExtensionAPI): void {
  let requestRender: (() => void) | undefined;
  const playing = new Set<object>();

  pi.registerEntryRenderer<{ spec?: unknown }>(CHAT_ANIMATION_ENTRY, (entry, options, theme) =>
    animationView(entry.data?.spec, Date.parse(entry.timestamp), theme, () => requestRender?.(), playing, options.expanded),
  );
  pi.registerEntryRenderer<{ seed?: unknown }>(CONFETTI_ENTRY, (entry, _options, theme) =>
    confettiView(entry.data?.seed, Date.parse(entry.timestamp), theme, () => requestRender?.(), playing),
  );
  pi.registerCommand("confetti", {
    description: "Throw confetti in the chat",
    handler: async () => {
      pi.appendEntry(CONFETTI_ENTRY, { seed: Date.now() >>> 0 });
    },
  });
  pi.registerCommand("replay", {
    description: "Play the newest chat animation again",
    handler: async (_args, ctx) => {
      if (newest) newest.replay();
      else ctx.ui.notify("No animation to replay", "info");
    },
  });

  pi.on("session_start", (_event, ctx: ExtensionContext) => {
    // Pi gives an extension its redraw only through a widget, so this one draws nothing.
    ctx.ui?.setWidget(CLOCK_WIDGET, (tui) => {
      requestRender = () => tui.requestRender();
      return { render: () => [], invalidate: () => {} };
    });
  });
  pi.on("session_shutdown", () => {
    for (const owner of playing) stopFrames(owner);
    playing.clear();
    requestRender = undefined;
    newest = undefined;
  });
}
