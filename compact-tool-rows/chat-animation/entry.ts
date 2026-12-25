// Chat animations as transcript entries: chatAnimation(pi, spec) appends one, and the renderer pi-tatui
// registers draws it. An entry plays once from its landing time, then holds its final frame: in
// scrollback, in a reopened session, and in regular mode once it is above the window. The shared frame
// clock runs for it only while it plays. Public pi API only (appendEntry, registerEntryRenderer).
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { FRAME_MS, landsAtOnce, probeLine, runFrames, scrolledAway, stopFrames } from "../frame-clock.ts";
import { badgeMoves, selectTableRow, tableRowAt } from "./dashboard.ts";
import { loaderPack, loaderStyle } from "../matrix-loaders.ts";
import { describeAnimation, drawAnimation, playMs } from "./draw.ts";
import { CONFETTI_MS, drawConfetti } from "./particles.ts";
import { installScreenFx, playScreenConfetti, stopScreenConfetti } from "./screen-fx.ts";
import { attachScreenLayers, refuseScreenLayers, stopScreenLayers } from "./screen-layer.ts";
import { pluginEnabled } from "../plugins.ts";
import { type DashboardSpec, validateSpec } from "./spec.ts";

export const CHAT_ANIMATION_ENTRY = "pi-tatui.chat-animation";
/** A /confetti ribbon. Not a kind of the model's tool: confetti runs only when the user asks. */
export const CONFETTI_ENTRY = "pi-tatui.confetti";
const CLOCK_WIDGET = "chat-animation-clock";

/**
 * What pi's TUI offers for keyboard focus; set while a session runs. Its TUI interface leaves out
 * getFocusedComponent, which every pi-tui screen class has (pi 1.10.0): without it, no focus is taken.
 */
type FocusHost = { getFocusedComponent?(): Component | null; setFocus(component: Component | null): void };

/**
 * On globalThis: pi loads each extension with its own copy of this module, and /replay and a row
 * click must reach every copy's rows.
 */
type SharedRows = { focusHost?: FocusHost; /** The newest animation's row, for /replay. */ newest?: { landedAt: number; playback: Playback; redraw: () => void } };
const SHARED_ROWS = Symbol.for("pi-tatui.animation-rows");
const sharedRows: SharedRows = ((globalThis as Record<symbol, SharedRows | undefined>)[SHARED_ROWS] ??= {});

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
export function animationView(
  spec: unknown,
  landedAt: number,
  theme: Theme,
  redraw: () => void,
  playing: Set<object>,
  expanded = false,
  playback: Playback = {},
): Component {
  const owner = {};
  /** The badge's frame owner is the row's, not the view's: a view pi built anew stops the frames of the one before. */
  const liveOwner = playback;
  let plays = playback.plays;
  let folded = false;
  let foldTimer: ReturnType<typeof setTimeout> | undefined;
  let drawn: string[] | undefined;
  /** The final frame, kept for its width, selection and loaders; drawn again on each render while a dashboard's badge moves. */
  let still: { width: number; selected?: number; loaders: string; /** Its badge was moving. */ moves: boolean; lines: string[] } | undefined;
  /** The dashboard last drawn in full and its width, for a click to find its table rows. */
  let dashboard: { spec: DashboardSpec; width: number } | undefined;
  /** What had keyboard focus (pi's editor) before a row click took it; any key but ↑ ↓ gives it back. */
  let focusBefore: Component | undefined;
  const giveBack = (): Component | undefined => {
    const back = focusBefore;
    focusBefore = undefined;
    if (sharedRows.focusHost?.getFocusedComponent?.() === view) sharedRows.focusHost.setFocus(back ?? null);
    return back;
  };
  const view: Component = {
    render(width: number): string[] {
      try {
        const checked = validateSpec(spec);
        if ("errors" in checked) return [truncateToWidth(theme.fg("dim", ` animation not shown: ${checked.errors[0]}`), width, "…")];
        const selected = playback.selected;
        const shown = checked.spec.kind === "dashboard" && selected !== undefined ? selectTableRow(checked.spec, selected) : checked.spec;
        const play = playMs(checked.spec);
        const start = playback.start ?? landedAt;
        // Replayed (perhaps through a view pi has since replaced): play again even if scrolled away.
        if (playback.plays !== plays) {
          plays = playback.plays;
          drawn = undefined;
        }
        const elapsed = playedFor(start, play, drawn);
        dashboard = checked.spec.kind === "dashboard" ? { spec: checked.spec, width } : undefined;
        if (elapsed < play) {
          playFrames(owner, start, play, redraw, playing);
          return (drawn = drawAnimation(shown, elapsed, width, theme));
        }
        const dashboardSpec = checked.spec.kind === "dashboard" ? checked.spec : undefined;
        const moves = dashboardSpec !== undefined && badgeMoves(dashboardSpec);
        const loaders = `${loaderStyle()}:${loaderPack()}`;
        const drawStill = () => ({ width, selected, loaders, moves, lines: drawAnimation(shown, play, width, theme) });
        const cached = still?.width === width && still.selected === selected && still.loaders === loaders ? still : undefined;
        still = cached ?? drawStill();
        // Above the window in regular mode, history holds still: folded or not, it stays as it was.
        const above = drawn !== undefined && scrolledAway(probeLine(drawn));
        if (!above) {
          const tall = !expanded && !playback.open && still.lines.length > FOLD_ROWS;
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
        // A dashboard's subagents badge moves while they work: a fresh frame on each tick of the shared
        // clock, until none work. Folded, or above the window in regular mode, it holds still.
        if (dashboardSpec && moves && !folded && !above) badgeFrames(liveOwner, dashboardSpec, redraw, playing);
        else if (playing.delete(liveOwner)) stopFrames(liveOwner);
        if (cached && (moves || cached.moves) && !folded && !above) still = drawStill();
        return (drawn = folded ? [truncateToWidth(theme.fg("dim", ` ▸ ${describeAnimation(checked.spec)}`), width, "…")] : still.lines);
      } catch {
        // A throw inside pi's render would end pi: the animation draws a plain word instead.
        return [truncateToWidth(" animation", width, "")];
      }
    },
    invalidate() {
      still = undefined;
    },
    /**
     * Fullscreen: a left click unfolds a folded line, selects the dashboard table row under it, and
     * plays a full animation again anywhere else. Selecting draws once: nothing replays.
     */
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left") return undefined;
      const row = !folded && dashboard ? tableRowAt(dashboard.spec, dashboard.width, theme, event.x, event.y) : undefined;
      if (folded) {
        playback.open = true;
        redraw();
      } else if (row !== undefined) {
        playback.selected = row;
        redraw();
        // The arrows then move the selection: the view takes keyboard focus until another key.
        const before = sharedRows.focusHost?.getFocusedComponent?.();
        if (before && before !== view) focusBefore = before;
        return { handled: true, focus: focusBefore !== undefined };
      } else replay(playback, redraw);
      giveBack();
      return { handled: true };
    },
    /** After a row click: ↑ and ↓ move the selection; any other key goes back to what had focus. */
    handleInput(data: string) {
      const rows = dashboard?.spec.table?.rows.length ?? 0;
      const step = matchesKey(data, "up") ? -1 : matchesKey(data, "down") ? 1 : 0;
      if (step && rows) {
        const from = playback.selected ?? dashboard?.spec.table?.highlight ?? 0;
        playback.selected = Math.max(0, Math.min(rows - 1, from + step));
        redraw();
        return;
      }
      const back = giveBack();
      // Esc only hands focus back; every other key does what it would have done there.
      if (!matchesKey(data, "escape")) back?.handleInput?.(data);
    },
  };
  track(landedAt, playback, redraw);
  return view;
}

/**
 * What a click or /replay changed for one row. pi builds a new view each time it invalidates a row (a
 * tool row on every redraw, an entry on Ctrl+O), so this lives with the row, not the view: a tool row's
 * context.state, or the entry's slot in registerChatAnimations.
 */
export type Playback = { start?: number; open?: boolean; plays?: number; /** The dashboard table row a click selected. */ selected?: number };

/** Play a row again from now; a click had unfolded it, so it folds again after its hold. */
function replay(playback: Playback, redraw: () => void): void {
  playback.start = Date.now();
  playback.open = false;
  playback.plays = (playback.plays ?? 0) + 1;
  redraw();
}

/** A tall animation (over FOLD_ROWS rows at rest) folds to one summary line this long after it plays. */
export const FOLD_AFTER_MS = 4_000;
const FOLD_ROWS = 3;

function track(landedAt: number, playback: Playback, redraw: () => void): void {
  if (!sharedRows.newest || landedAt >= sharedRows.newest.landedAt) sharedRows.newest = { landedAt, playback, redraw };
}

/**
 * How long a view landed at `landedAt` has played, or `play` when it holds still: played out, or in
 * regular mode above the window (history holds still there). Asked only once drawn: before its first
 * frame an entry is nowhere on screen yet.
 */
function playedFor(landedAt: number, play: number, drawn: string[] | undefined): number {
  // Reduced or no motion: no playback; the last frame at once.
  const elapsed = Number.isFinite(landedAt) && !landsAtOnce() ? Date.now() - landedAt : Number.POSITIVE_INFINITY;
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

/** Run the shared frame clock for `owner` while `spec`'s badge moves, and redraw once more as it stops; it sits in `playing` meanwhile. */
function badgeFrames(owner: object, spec: DashboardSpec, redraw: () => void, playing: Set<object>): void {
  playing.add(owner);
  runFrames(owner, () => {
    const moves = badgeMoves(spec);
    if (!moves) playing.delete(owner);
    redraw();
    return moves;
  });
}

/** A /confetti ribbon landed at `landedAt`: it plays, then holds its caption row. */
function confettiView(seed: unknown, landedAt: number, theme: Theme, redraw: () => void, playing: Set<object>, playback: Playback): Component {
  const owner = {};
  const fixed = typeof seed === "number" && Number.isFinite(seed) ? seed : 0;
  let plays = playback.plays;
  let drawn: string[] | undefined;
  track(landedAt, playback, redraw);
  return {
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "click" || event.button !== "left") return undefined;
      replay(playback, redraw);
      return { handled: true };
    },
    render(width: number): string[] {
      try {
        const start = playback.start ?? landedAt;
        if (playback.plays !== plays) {
          plays = playback.plays;
          drawn = undefined;
        }
        const elapsed = playedFor(start, CONFETTI_MS, drawn);
        if (elapsed < CONFETTI_MS) playFrames(owner, start, CONFETTI_MS, redraw, playing);
        return (drawn = drawConfetti(fixed, elapsed, width, theme));
      } catch {
        return [truncateToWidth(" confetti", width, "")];
      }
    },
    invalidate() {},
  };
}

/** `view`, drawn one cell narrower: pi's full screen draws its scrollbar over the last cell of an entry's width. */
export function clearOfScrollbar(view: Component): Component {
  const render = view.render.bind(view);
  view.render = (width) => render(width - 1);
  return view;
}

/** Draw chat animation entries and add /confetti and /replay. pi-tatui calls this once. */
export function registerChatAnimations(pi: ExtensionAPI): void {
  let requestRender: (() => void) | undefined;
  const playing = new Set<object>();
  /** Each entry's Playback, by entry id, so it outlives the views pi rebuilds. */
  const playbacks = new Map<string, Playback>();
  const playbackOf = (id: string | undefined): Playback => {
    if (id === undefined) return {};
    let playback = playbacks.get(id);
    if (!playback) playbacks.set(id, (playback = {}));
    return playback;
  };

  pi.registerEntryRenderer<{ spec?: unknown }>(CHAT_ANIMATION_ENTRY, (entry, options, theme) =>
    clearOfScrollbar(animationView(entry.data?.spec, Date.parse(entry.timestamp), theme, () => requestRender?.(), playing, options.expanded, playbackOf(entry.id))),
  );
  pi.registerEntryRenderer<{ seed?: unknown }>(CONFETTI_ENTRY, (entry, _options, theme) =>
    clearOfScrollbar(confettiView(entry.data?.seed, Date.parse(entry.timestamp), theme, () => requestRender?.(), playing, playbackOf(entry.id))),
  );
  // Over the whole screen when the "screen fx" patch holds, leaving nothing in the transcript; else a chat entry.
  const screenFx = installScreenFx();
  if (pluginEnabled("confetti")) pi.registerCommand("confetti", {
    description: "Throw confetti over the screen",
    handler: async (_args, ctx) => {
      const seed = Date.now() >>> 0;
      if (requestRender && ctx.hasUI && playScreenConfetti(seed)) return;
      pi.appendEntry(CONFETTI_ENTRY, { seed });
    },
  });
  pi.registerCommand("replay", {
    description: "Play the newest chat animation again",
    handler: async (_args, ctx) => {
      if (sharedRows.newest) replay(sharedRows.newest.playback, sharedRows.newest.redraw);
      else ctx.ui.notify("No animation to replay", "info");
    },
  });

  pi.on("session_start", (_event, ctx: ExtensionContext) => {
    // Pi gives an extension its redraw only through a widget, so this one draws nothing.
    ctx.ui?.setWidget(CLOCK_WIDGET, (tui) => {
      requestRender = () => tui.requestRender();
      sharedRows.focusHost = tui;
      attachScreenLayers({ requestRender: () => tui.requestRender(), theme: ctx.ui.theme });
      return { render: () => [], invalidate: () => {} };
    });
    if (["rpc", "json", "print"].includes(ctx.mode)) refuseScreenLayers();
  });
  pi.on("session_shutdown", () => {
    for (const owner of playing) stopFrames(owner);
    playing.clear();
    requestRender = undefined;
    sharedRows.focusHost = undefined;
    sharedRows.newest = undefined;
    playbacks.clear();
    stopScreenConfetti();
    stopScreenLayers("pi-tatui's session ended");
    attachScreenLayers(undefined);
    screenFx?.restore();
  });
}
