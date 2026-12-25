// What a detail box shows on its borders: pure decisions, drawn by drawing.ts.
import { type CallStatus, formatDuration } from "./format.ts";

/** The left-column dots of a braille cell, top to bottom. */
const LEFT_DOTS = [0x01, 0x02, 0x04, 0x40];
const BRAILLE_BASE = 0x2800;
/** At rest the edge shows its two middle dots. */
const RESTING_EDGE = String.fromCodePoint(BRAILLE_BASE | LEFT_DOTS[1] | LEFT_DOTS[2]);
/** Dots the ripple crosses in a second. */
const RIPPLE_DOTS_PER_SECOND = 6;
/** How many dots are lit behind the ripple's head. */
const RIPPLE_LENGTH = 3.5;
/** The ripple needs a run this long between passes, also on a box of one or two rows. */
const RIPPLE_MIN_PERIOD = 12;

/**
 * The left edge of body row `row` (of `rows`) while output streams: a run of lit dots travels
 * down the edge. `lit` is false where the ripple is not, and the cell shows its resting dots.
 */
export function edgeCell(row: number, rows: number, now: number): { glyph: string; lit: boolean } {
  const period = Math.max(RIPPLE_MIN_PERIOD, rows * LEFT_DOTS.length);
  const head = ((now / 1000) * RIPPLE_DOTS_PER_SECOND) % period;
  let bits = 0;
  LEFT_DOTS.forEach((bit, dot) => {
    const behind = (((head - (row * LEFT_DOTS.length + dot)) % period) + period) % period;
    if (behind < RIPPLE_LENGTH) bits |= bit;
  });
  return bits ? { glyph: String.fromCodePoint(BRAILLE_BASE | bits), lit: true } : { glyph: RESTING_EDGE, lit: false };
}

/**
 * The rows of the right border that carry the thumb: where the `shown` rows starting at `top` sit
 * in a body of `total` rows. Undefined when the whole body is shown. `to` is exclusive.
 */
export function thumbRows(top: number, shown: number, total: number): { from: number; to: number } | undefined {
  if (total <= shown || shown <= 0) return undefined;
  const length = Math.max(1, Math.round((shown / total) * shown));
  const from = Math.min(shown - length, Math.round((top / (total - shown)) * (shown - length)));
  return { from, to: from + length };
}

/** One part of a footer note, and what it says, so the drawing can colour it. */
export type FooterPart = { text: string; kind: "passed" | "failed" | "none-failed" | "plain" };

/**
 * The bottom border of a box: test counts when the command is a test run, then the line count,
 * then whatever note the box already had. "✓ 18", "✗ 1", "142 lines", "14 of 142 lines · click for all".
 */
export function footerParts(counts: { passed: number; failed: number } | undefined, lines: number | undefined, note: string): FooterPart[] {
  const parts: FooterPart[] = [];
  if (counts && counts.passed + counts.failed > 0) {
    parts.push({ text: `✓ ${counts.passed}`, kind: "passed" });
    parts.push({ text: `✗ ${counts.failed}`, kind: counts.failed ? "failed" : "none-failed" });
  }
  if (lines !== undefined && lines > 0 && !/\blines\b|\d\/\d/.test(note)) parts.push({ text: `${lines} line${lines === 1 ? "" : "s"}`, kind: "plain" });
  if (note) parts.push({ text: note, kind: "plain" });
  return parts;
}

/** How a call stands, first on its box's bottom border: "running 0:12", then "exit 0 · 4.2s". */
export function boxStatus(
  status: CallStatus,
  interrupted: boolean,
  command: boolean,
  exitCode: number | undefined,
  elapsedMs: number | undefined,
): { text: string; kind: "running" | "passed" | "failed" | "stopped" } {
  if (status === "running") {
    if (elapsedMs === undefined) return { text: "running", kind: "running" };
    const seconds = Math.floor(elapsedMs / 1000);
    return { text: `running ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, kind: "running" };
  }
  const time = elapsedMs === undefined ? "" : ` · ${formatDuration(elapsedMs)}`;
  if (interrupted) return { text: `stopped${time}`, kind: "stopped" };
  if (status === "done") return { text: `${command ? "exit 0" : "done"}${time}`, kind: "passed" };
  return { text: `${command && exitCode !== undefined ? `exit ${exitCode}` : "failed"}${time}`, kind: "failed" };
}

/** The exit code pi's bash tool ends a failed command's output with. */
export function exitCodeOf(output: string): number | undefined {
  const code = /Command exited with code (\d+)\s*$/.exec(output)?.[1];
  return code === undefined ? undefined : Number(code);
}

/** The rows a box shows of a body: the end while the call streams, so the newest line is in view; the start otherwise. */
export function shownSlice(total: number, rows: number, streaming: boolean, full: boolean): { top: number; count: number } {
  if (full || total <= rows) return { top: 0, count: total };
  return { top: streaming ? total - rows : 0, count: rows };
}
