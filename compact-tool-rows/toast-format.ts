// Toasts: small cards at the top right of pi's screen that say an event happened, then go. What one
// says for each event pi-tatui raises one for, how long it lives, and which events the settings
// turn off. Pure: no pi imports, so node:test can load it.
import { formatDuration } from "./format.ts";
import type { FinishRecord } from "./subagent-finish.ts";
import type { AgentState } from "./subagent-format.ts";
import type { SettingsObject } from "./settings-picker-format.ts";

export type ToastTone = "info" | "success" | "warning" | "error";
/** What a toast shows: a glyph by its tone, a title, and one line of text. */
export type ToastSpec = { title: string; text?: string; tone?: ToastTone };

/** The events pi-tatui raises a toast for; each is a switch in `"toasts"` in pi-tatui.json, on by default. */
export const TOAST_EVENTS = {
  callFinished: "A subagent call finished, ok or failed",
  question: "A subagent asks a question",
  workflowEnded: "A workflow of more than one call ended",
  toolFailed: "A tool call failed after running more than 10 s",
} as const;
export type ToastEvent = keyof typeof TOAST_EVENTS;

/** Whether the settings leave toasts for `event` on: only `"toasts": { "<event>": false }` turns one off. */
export function toastEventOn(settings: SettingsObject, event: ToastEvent): boolean {
  const toasts = settings.toasts;
  return !(typeof toasts === "object" && toasts !== null && (toasts as Record<string, unknown>)[event] === false);
}

export const SLIDE_MS = 240;
export const HOLD_MS = 4000;
/** A question waits on the user, so its toast stays longer. */
export const QUESTION_HOLD_MS = 10_000;
export const FADE_MS = 400;
/** A tool call that fails after running longer than this raises a toast. */
export const SLOW_TOOL_MS = 10_000;

/** At most this many cards show; the rest are counted on a "+N" line under them. */
export const MAX_SHOWN = 3;
/** A card's rows, and the blank rows between two cards. */
export const CARD_ROWS = 2;
export const CARD_GAP = 1;
/** A card's width, cut to the screen. */
export const CARD_COLUMNS = 44;
/** The screen's last rows hold pi's editor and footer, which the screen layer cannot see: no toast draws there. */
export const KEEP_BOTTOM = 4;

export const TONE_GLYPHS: Record<ToastTone, string> = { info: "●", success: "✓", warning: "?", error: "✗" };
export const TONE_TOKENS: Record<ToastTone, "accent" | "success" | "warning" | "error"> = { info: "accent", success: "success", warning: "warning", error: "error" };

/** How long a toast lives that holds for `holdMs`. */
export const lifeMs = (holdMs: number): number => SLIDE_MS + holdMs + FADE_MS;

/**
 * A toast `age` ms old: how far it has slid in and how much of its ink is left, both 0 to 1; or
 * undefined once it is gone.
 */
export function toastPhase(age: number, holdMs: number): { slid: number; ink: number } | undefined {
  if (age < 0 || age >= lifeMs(holdMs)) return undefined;
  const fading = age - SLIDE_MS - holdMs;
  return { slid: Math.min(1, age / SLIDE_MS), ink: fading > 0 ? 1 - fading / FADE_MS : 1 };
}

/** The times at which a toast born at `bornAt` changes from moving to still or back, and goes. */
export function toastBoundaries(bornAt: number, holdMs: number): number[] {
  return [bornAt + SLIDE_MS, bornAt + SLIDE_MS + holdMs, bornAt + lifeMs(holdMs)];
}

/** Whether a toast moves at `now`: while it slides in or fades out. */
export function toastMoving(bornAt: number, holdMs: number, now: number): boolean {
  const [slid, holds, gone] = toastBoundaries(bornAt, holdMs);
  return (now >= bornAt && now < slid) || (now >= holds && now < gone);
}

/** A subagent call ended: the same facts as its finish line. */
export function finishToast(record: FinishRecord): ToastSpec {
  const failed = record.state === "failed";
  const text = [`${record.state} ${formatDuration(record.ranMs)}`.trimEnd(), record.checks && `checks ${record.checks}`].filter(Boolean).join(" · ");
  return { title: `${record.key}  ${record.agent ?? "command"}`, text, tone: failed || record.checks === "fail" ? "error" : "success" };
}

/** A subagent call asks the user something. */
export function questionToast(key: string, agent: string | undefined, question: string): ToastSpec {
  return { title: `${key}  ${agent ?? "command"} asks`, text: question || "waiting on your answer", tone: "warning" };
}

/** A workflow ended: "2 done · 1 failed · 4m 10s". */
export function workflowToast(name: string, states: AgentState[], ranMs: number | undefined): ToastSpec {
  const failed = states.filter((state) => state === "failed").length;
  const done = states.filter((state) => state === "done").length;
  const text = [done && `${done} done`, failed && `${failed} failed`, formatDuration(ranMs)].filter(Boolean).join(" · ");
  return { title: `workflow ${name} ended`, text, tone: failed ? "error" : "success" };
}

/** A tool call failed after a long run. */
export function toolFailedToast(toolName: string, summary: string, ranMs: number): ToastSpec {
  return { title: `${toolName} failed after ${formatDuration(ranMs)}`, text: summary.split("\n")[0], tone: "error" };
}
