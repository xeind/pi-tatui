// Pure logic for how a user message is laid out; user-message-bar.ts does the drawing.
import { landsAtOnce } from "../tui-bridge/frame-clock.ts";

/** Colour codes and shell-integration marks: they take no cell on screen. */
const INVISIBLE = /\x1b\][^\x07]*\x07|\x1b\[[0-9;?]*[A-Za-z]/g;
/** Shell-integration marks pi puts before a message's first and last line. */
const ZONE_MARKS = /^(?:\x1b\]133;[A-C]\x07)+/;

/** How long a message that was just sent takes to fade in (motion.md §4: 200 ms ease-out). */
export const SEND_FADE_MS = 200;

/** How far a message sent `sinceMs` ago has faded in: 0 at the send, easing out to 1 at SEND_FADE_MS. */
export function sendFadeAmount(sinceMs: number): number {
  const part = landsAtOnce() ? 1 : Math.min(1, Math.max(0, sinceMs / SEND_FADE_MS));
  return 1 - (1 - part) ** 3;
}

/** How long a prompt's left bar takes to ease from full gradient to resting dim after its turn ends. */
export const BAR_SETTLE_MS = 800;

/** How far a completed prompt's bar has settled: 0 while active, easing out to 1 at BAR_SETTLE_MS. */
export function barSettleAmount(sinceEndMs: number): number {
  const part = landsAtOnce() ? 1 : Math.min(1, Math.max(0, sinceEndMs / BAR_SETTLE_MS));
  return 1 - (1 - part) ** 3;
}

/** Maximum visible text rows of a clamped prompt. */
export const PROMPT_CLAMP_LINES = 2;

/**
 * Clamp a prompt to at most `maxLines` non-blank rows, skipping blank rows so an empty line never
 * steals a visible slot. Moves shell-integration marks from dropped first/last rows onto the kept
 * boundary rows, and reports how many rows were left out.
 */
export function clampPromptRows(rows: readonly string[], maxLines = PROMPT_CLAMP_LINES): { rows: string[]; hidden: number } {
  if (rows.length <= maxLines) return { rows: [...rows], hidden: 0 };
  const keptIndices: number[] = [];
  for (let i = 0; i < rows.length && keptIndices.length < maxLines; i++) {
    if (!isBlank(rows[i])) keptIndices.push(i);
  }
  if (keptIndices.length === 0) {
    for (let i = 0; i < Math.min(maxLines, rows.length); i++) keptIndices.push(i);
  }
  const kept = keptIndices.map((i) => rows[i]);
  if (keptIndices[0] > 0) {
    const headMarks = marksOf(rows[0]);
    if (headMarks) kept[0] = headMarks + kept[0];
  }
  const lastIdx = rows.length - 1;
  if (keptIndices[keptIndices.length - 1] < lastIdx) {
    const tailMarks = marksOf(rows[lastIdx]);
    if (tailMarks) kept[kept.length - 1] = tailMarks + kept[kept.length - 1];
  }
  return { rows: kept, hidden: rows.length - kept.length };
}

/** "+3 lines" (or "+1 line") for the overflow chip on a clamped prompt. Empty when nothing is hidden. */
export function overflowChipText(hidden: number): string {
  if (hidden <= 0) return "";
  return `+${hidden} ${hidden === 1 ? "line" : "lines"}`;
}

/** A line of pi's list of messages that wait for the agent, or the hint under that list. */
export type QueuedLine = { kind: "steering" | "followUp" | "hint"; body: string };

/**
 * What a line of text is in pi's waiting-message list, from the words pi writes there:
 * "Steering: …", "Follow-up: …", or the "↳ … to edit all queued messages" hint. Undefined for any other text.
 */
export function queuedLine(text: string): QueuedLine | undefined {
  const plain = text.replace(INVISIBLE, "");
  const oneLine = (raw: string) => raw.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  if (plain.startsWith("Steering: ")) return { kind: "steering", body: oneLine(plain.slice("Steering: ".length)) };
  if (plain.startsWith("Follow-up: ")) return { kind: "followUp", body: oneLine(plain.slice("Follow-up: ".length)) };
  if (plain.startsWith("↳ ") && plain.endsWith("to edit all queued messages")) return { kind: "hint", body: oneLine(plain.slice(2)) };
  return undefined;
}

/**
 * Find the queued-row key (`"<kind>:<body>"`) whose single-line body matches the prompt: its text, or the lines it is drawn on.
 * Prevents a chat rebuild while a follow-up waits from flagging unrelated history prompts as just sent.
 */
export function matchQueuedKey(lines: readonly string[], queuedKeys: Iterable<string>): string | undefined {
  const text = lines
    .map((line) => line.replace(INVISIBLE, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!text) return undefined;
  for (const key of queuedKeys) {
    const sep = key.indexOf(":");
    if (sep !== -1 && key.slice(sep + 1) === text) return key;
  }
  return undefined;
}

function isBlank(line: string): boolean {
  return line.replace(INVISIBLE, "").trim() === "";
}

function marksOf(line: string): string {
  return ZONE_MARKS.exec(line)?.[0] ?? "";
}

/**
 * A user message without the blank row pi draws above and below its text, so a one-line prompt
 * takes one row. The shell-integration marks of the dropped rows move to the rows that are kept.
 * Lines that do not start and end with a blank row come back as they are.
 */
export function dropPaddingRows(lines: readonly string[]): string[] {
  const last = lines.length - 1;
  if (lines.length < 3 || !isBlank(lines[0]) || !isBlank(lines[last])) return [...lines];
  const kept = lines.slice(1, last);
  kept[kept.length - 1] = marksOf(lines[last]) + kept[kept.length - 1];
  kept[0] = marksOf(lines[0]) + kept[0];
  return kept;
}
