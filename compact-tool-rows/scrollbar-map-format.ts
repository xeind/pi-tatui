// The scrollbar map's layout: where each marked transcript entry lands in pi's scrollbar column, which
// mark wins a cell two entries share, and which rows pi's thumb holds. Pure: no pi imports, so
// node:test can load it.

/** What a mark stands for, most important first: two marks in one cell show the earlier kind. */
export const MARK_KINDS = ["error", "question", "finished", "edit", "yours", "compaction"] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

/** Each kind's theme token. */
export const MARK_TOKEN = {
  error: "error",
  question: "warning",
  finished: "success",
  edit: "accent",
  yours: "text",
  compaction: "dim",
} as const satisfies Record<MarkKind, string>;

/** The glyph a mark draws in the scrollbar column. */
export const MARK_GLYPH = "━";

/** One mark: its kind, its row in the whole transcript, and the label the pointer shows. */
export type TranscriptMark = { kind: MarkKind; start: number; label: string };

/**
 * pi's transcript viewport: its first screen row, its height in rows, the transcript's whole height,
 * how far it is scrolled, and whether pi draws its scrollbar (and so its thumb) now.
 */
export type Viewport = { top: number; height: number; content: number; scrollTop: number; thumbShown: boolean };

/** The rows of pi's thumb, from the viewport's first row: pi-tui's getScrollbarGeometry (layout.js), as of pi 1.10.0. */
export function thumbRows(viewport: Viewport): { top: number; rows: number } {
  const { height, content, scrollTop } = viewport;
  const rows = Math.max(Math.min(2, height), Math.min(height, Math.round((height * height) / content)));
  const maxScroll = Math.max(0, content - height);
  const top = maxScroll === 0 ? 0 : Math.round((scrollTop / maxScroll) * (height - rows));
  return { top, rows };
}

/** The row in the scrollbar column, from the viewport's first row, that transcript row `row` maps to. */
export function markRow(row: number, viewport: Viewport): number {
  return Math.min(viewport.height - 1, Math.max(0, Math.floor((row * viewport.height) / viewport.content)));
}

/**
 * Each scrollbar row that shows a mark, from the viewport's first row, and the mark it shows: the most
 * important kind of those that land there, the first of them in the transcript among equals. Rows
 * pi's thumb holds while it is drawn show none. Empty when the transcript fits the viewport: pi has
 * no scrollbar then.
 */
export function markCells(marks: readonly TranscriptMark[], viewport: Viewport): Map<number, TranscriptMark> {
  const cells = new Map<number, TranscriptMark>();
  if (viewport.height <= 0 || viewport.content <= viewport.height) return cells;
  const thumb = viewport.thumbShown ? thumbRows(viewport) : { top: 0, rows: 0 };
  const rank = (kind: MarkKind) => MARK_KINDS.indexOf(kind);
  for (const mark of marks) {
    const row = markRow(mark.start, viewport);
    if (row >= thumb.top && row < thumb.top + thumb.rows) continue;
    const held = cells.get(row);
    if (!held || rank(mark.kind) < rank(held.kind)) cells.set(row, mark);
  }
  return cells;
}

/** Where a click on a mark scrolls: the entry's first row at the viewport's top, as far as the transcript allows. */
export function scrollTarget(mark: TranscriptMark, viewport: Viewport): number {
  return Math.max(0, Math.min(mark.start, viewport.content - viewport.height));
}
