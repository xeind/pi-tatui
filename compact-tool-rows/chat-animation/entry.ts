// Chat animations as transcript entries: chatAnimation(pi, spec) appends one, and the renderer pi-tatui
// registers draws it. An entry plays once from its landing time, then holds its final frame: in
// scrollback, in a reopened session, and in regular mode once it is above the window. The shared frame
// clock runs for it only while it plays. Public pi API only (appendEntry, registerEntryRenderer).
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { FRAME_MS, probeLine, runFrames, scrolledAway, stopFrames } from "../frame-clock.ts";
import { drawAnimation, playMs } from "./draw.ts";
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
export function animationView(spec: unknown, landedAt: number, theme: Theme, redraw: () => void, playing: Set<object>): Component {
  const owner = {};
  let drawn: string[] | undefined;
  let still: { width: number; lines: string[] } | undefined;
  return {
    render(width: number): string[] {
      try {
        const checked = validateSpec(spec);
        if ("errors" in checked) return [truncateToWidth(theme.fg("dim", ` animation not shown: ${checked.errors[0]}`), width, "…")];
        const play = playMs(checked.spec);
        const elapsed = playedFor(landedAt, play, drawn);
        if (elapsed >= play) {
          if (still?.width !== width) still = { width, lines: drawAnimation(checked.spec, play, width, theme) };
          return (drawn = still.lines);
        }
        playFrames(owner, landedAt, play, redraw, playing);
        return (drawn = drawAnimation(checked.spec, elapsed, width, theme));
      } catch {
        // A throw inside pi's render would end pi: the animation draws a plain word instead.
        return [truncateToWidth(" animation", width, "")];
      }
    },
    invalidate() {
      still = undefined;
    },
  };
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
  let drawn: string[] | undefined;
  return {
    render(width: number): string[] {
      try {
        const elapsed = playedFor(landedAt, CONFETTI_MS, drawn);
        if (elapsed < CONFETTI_MS) playFrames(owner, landedAt, CONFETTI_MS, redraw, playing);
        return (drawn = drawConfetti(fixed, elapsed, width, theme));
      } catch {
        return [truncateToWidth(" confetti", width, "")];
      }
    },
    invalidate() {},
  };
}

/** Draw chat animation entries and add /confetti. pi-tatui calls this once. */
export function registerChatAnimations(pi: ExtensionAPI): void {
  let requestRender: (() => void) | undefined;
  const playing = new Set<object>();

  pi.registerEntryRenderer<{ spec?: unknown }>(CHAT_ANIMATION_ENTRY, (entry, _options, theme) =>
    animationView(entry.data?.spec, Date.parse(entry.timestamp), theme, () => requestRender?.(), playing),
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
  });
}
