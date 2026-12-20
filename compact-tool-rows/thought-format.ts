// Pure logic for the collapsed Thought row (Foot cards #16, #18, #20). No pi runtime imports.
import { landsAtOnce } from "../tui-bridge/frame-clock.ts";
import { formatDuration } from "./format.ts";

export type TuiMode = "regular" | "fullscreen";

/** How long a closed Thought row takes to rise from border grey to dim ink (card #16, motion.md §4: 200 ms). */
export const THOUGHT_SETTLE_MS = 200;
/** How long an older Thought row takes to recede when the next prompt is sent (matches tool rows). */
export const THOUGHT_RECEDE_MS = 800;

/** Read `tuiMode` from pi's settings.json text. Defaults to "fullscreen" per pi's SETTINGS_DEFAULTS. */
export function parseTuiMode(settingsText: string): TuiMode {
  try {
    const mode = (JSON.parse(settingsText) as { tuiMode?: unknown } | null)?.tuiMode;
    return mode === "regular" ? "regular" : "fullscreen";
  } catch {
    return "fullscreen";
  }
}

type ThinkingPart = { type?: unknown; thinking?: unknown };

/** Total word count across all thinking blocks in an assistant message's content array. */
export function countThinkingWords(message: { content?: unknown } | undefined): number {
  if (!message || !Array.isArray(message.content)) return 0;
  let total = 0;
  for (const part of message.content as ThinkingPart[]) {
    if (part?.type !== "thinking" || typeof part.thinking !== "string") continue;
    const trimmed = part.thinking.trim();
    if (trimmed) total += trimmed.split(/\s+/).length;
  }
  return total;
}

export type ThoughtRowParts = {
  prefix: string;
  label: string;
  meta: string;
  hint: string;
};

/**
 * Parts of a closed Thought row. Fullscreen mode shows a clickable chevron (card #16);
 * regular mode omits the chevron. Neither mode repeats a Ctrl+T hint on every row.
 */
export function thoughtRowParts(durationMs: number | undefined, words: number, tuiMode: TuiMode): ThoughtRowParts {
  const pieces = [
    durationMs !== undefined ? formatDuration(durationMs) : "",
    words > 0 ? `${words} ${words === 1 ? "word" : "words"}` : "",
  ].filter(Boolean);
  return {
    prefix: tuiMode === "fullscreen" ? "▸ " : "",
    label: "Thought",
    meta: pieces.join(" · "),
    hint: "",
  };
}

/** Colour codes and shell-integration marks: they take no cell on screen. */
const INVISIBLE = /\x1b\][^\x07]*\x07|\x1b\[[0-9;?]*[A-Za-z]/g;
/** Shell-integration marks pi puts before a message's first and last line. */
const ZONE_MARKS = /^(?:\x1b\]133;[A-C]\x07)+/;

function isBlankLine(line: string): boolean {
  return line.replace(INVISIBLE, "").trim() === "";
}

function marksOf(line: string): string {
  return ZONE_MARKS.exec(line)?.[0] ?? "";
}

/**
 * Remove closed hidden-thinking placeholder rows (`closedIndices`) and the blank separator row
 * immediately following each one so closed thinking takes zero vertical space between tool calls.
 * Returns `[]` when nothing but blank padding remains; preserves OSC 133 marks on kept boundary rows.
 */
export function stripClosedThoughtLines(lines: readonly string[], closedIndices: ReadonlySet<number>): string[] {
  if (closedIndices.size === 0) return [...lines];
  const drop = new Set<number>(closedIndices);
  for (const idx of closedIndices) {
    if (idx + 1 < lines.length && isBlankLine(lines[idx + 1])) drop.add(idx + 1);
  }
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!drop.has(i)) kept.push(lines[i]);
  }
  if (kept.every(isBlankLine)) return [];
  if (drop.has(0)) {
    const headMarks = marksOf(lines[0]);
    if (headMarks) kept[0] = headMarks + kept[0];
  }
  const last = lines.length - 1;
  if (drop.has(last)) {
    const tailMarks = marksOf(lines[last]);
    if (tailMarks) kept[kept.length - 1] = tailMarks + kept[kept.length - 1];
  }
  return kept;
}

/** How far a Thought row from an earlier turn has receded: 0 in current turn, easing to 1 over THOUGHT_RECEDE_MS. */
export function thoughtRecedeAmount(turn: number, promptCount: number, elapsedSincePromptMs: number): number {
  const behind = promptCount - turn;
  if (behind <= 0) return 0;
  if (behind > 1 || landsAtOnce()) return 1;
  return Math.min(1, Math.max(0, elapsedSincePromptMs / THOUGHT_RECEDE_MS));
}
