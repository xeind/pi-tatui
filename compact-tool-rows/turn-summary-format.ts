// What a prompt cost, at its row's right edge (card turn-summary-on-message): the tool calls its turn
// made and how long it took, counting while the turn runs, then held. Pure.
import { formatDuration, formatRunningDuration } from "./format.ts";

/** One prompt's turn: when it started, the top-level tool calls so far, and when it ended. */
export type Turn = { startedAt: number; tools: number; endedAt?: number };

/** The summary text at `now`, and whether the turn still runs. */
export function turnSummary(turn: Turn, now: number): { text: string; running: boolean } {
  const calls = turn.tools > 0 ? `${turn.tools} tool${turn.tools === 1 ? "" : "s"}` : "";
  if (turn.endedAt !== undefined) {
    return { text: [calls, formatDuration(turn.endedAt - turn.startedAt)].filter(Boolean).join(" · "), running: false };
  }
  const parts = [calls, formatRunningDuration(now - turn.startedAt)].filter(Boolean);
  return { text: parts.length ? `⋯ ${parts.join(" · ")}` : "⋯", running: true };
}
