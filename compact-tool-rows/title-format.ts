// The terminal title's run state: a slow spinner while a turn runs, > on the user's turn, ! while
// pi waits on the user. Pure: no pi imports, so node:test can load it.
import type { Motion } from "../tui-bridge/frame-clock.ts";

/** Whether a turn runs, the user has the turn, or pi waits on the user (a question, an approval). */
export type RunState = "working" | "yours" | "asking";

/** pi's title prefix (APP_TITLE in pi's config.js; pi does not export it). */
export const TITLE_PREFIX = "π";
/** The spinner steps once in this many ms: slow enough for a tab title. */
export const TITLE_FRAME_MS = 250;
export const TITLE_SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** The mark for `state` at `now`. Unless motion is full the spinner is a still `:`. */
export function titleMark(state: RunState, now: number, motion: Motion): string {
  if (state === "yours") return ">";
  if (state === "asking") return "!";
  if (motion !== "full") return ":";
  return TITLE_SPINNER[Math.floor(now / TITLE_FRAME_MS) % TITLE_SPINNER.length];
}

/**
 * `text` without control characters. pi-tui's setTitle takes them out as well; taken out first, the
 * title is measured as the terminal shows it (visibleWidth counts an escape sequence as no columns).
 */
export const withoutControls = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");

/** The title pi sets itself (interactive-mode.js `updateTerminalTitle`). */
export function piTitle(sessionName: string | undefined, cwdName: string): string {
  return sessionName ? `${TITLE_PREFIX} - ${sessionName} - ${cwdName}` : `${TITLE_PREFIX} - ${cwdName}`;
}
