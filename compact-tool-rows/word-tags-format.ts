// Word tags: the words on pi's screen that an effect can take (a path, a command, an agent's key,
// inline code), each with the screen cells it covers. Views record hints as they draw, made of
// strings they already hold; the columns are found only when someone asks (word-tags.ts). This file
// holds the shapes and the pure steps: a line as cells, and a hint found in a view's lines.
import { visibleWidth } from "@earendil-works/pi-tui";

/** What a word is. A fixed set: an effect picks the kinds it takes. */
export const WORD_KINDS = ["path", "command", "tool", "exitCode", "duration", "agent", "state", "checks", "code", "bold", "link", "heading", "keyword"] as const;
export type WordKind = (typeof WORD_KINDS)[number];

/**
 * A word on screen: its kind and text, the screen row and first column it starts at (from 0 at the
 * top left), the columns it spans, the surface that drew it ("tool row", "reply", "input box", …),
 * and facts about it the kind carries (a call's id, an agent's key, a link's target).
 */
export type WordTag = { kind: WordKind; text: string; row: number; col: number; width: number; source: string; meta?: Readonly<Record<string, string | number>> };

/**
 * A word a view drew, as the view knows it: its kind and text, the view's own line it is on, and the
 * column to search from (0 by default). Hints on one row are searched in the order given, each after
 * the last one found, so a view lists them left to right and a second "src" is not taken for the first.
 */
export type WordHint = { kind: WordKind; row: number; text: string; from?: number; meta?: Readonly<Record<string, string | number>> };

/** A word found in a view's lines: a hint with its column. */
export type LocalWord = WordHint & { col: number; width: number };

const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_[^\x07\x1b]*(?:\x07|\x1b\\)/g;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * A printed line as cells: one entry for each column, the glyph that starts there, or "" for the
 * second column of a wide glyph. Styles and links take no cells.
 */
export function lineCells(line: string): string[] {
  const cells: string[] = [];
  for (const { segment } of graphemes.segment(line.replace(ESCAPES, ""))) {
    const width = visibleWidth(segment);
    if (width === 0) continue;
    cells.push(segment);
    for (let i = 1; i < width; i++) cells.push("");
  }
  return cells;
}

/** `text` as cells, the way lineCells lays out a line. */
export const textCells = (text: string): string[] => lineCells(text);

/** The first column at or after `from` where `cells` hold `word` (cells too), or -1. */
export function findCells(cells: readonly string[], word: readonly string[], from = 0): number {
  if (!word.length) return -1;
  outer: for (let at = Math.max(0, from); at + word.length <= cells.length; at++) {
    for (let i = 0; i < word.length; i++) if (cells[at + i] !== word[i]) continue outer;
    return at;
  }
  return -1;
}

/**
 * The hints found in `lines` (a view's own rows): each at the first place its text stands from its
 * `from` column and after the hint found before it on its row. A hint whose text is not on its row
 * (cut by the width, or wrapped) is dropped.
 */
export function findHints(lines: readonly string[], hints: readonly WordHint[]): LocalWord[] {
  const rows = new Map<number, string[]>();
  const ends = new Map<number, number>();
  const found: LocalWord[] = [];
  for (const hint of hints) {
    const line = lines[hint.row];
    if (line === undefined || !hint.text.trim()) continue;
    let cells = rows.get(hint.row);
    if (!cells) rows.set(hint.row, (cells = lineCells(line)));
    const word = textCells(hint.text);
    const col = findCells(cells, word, Math.max(hint.from ?? 0, ends.get(hint.row) ?? 0));
    if (col < 0) continue;
    found.push({ ...hint, col, width: word.length });
    ends.set(hint.row, col + word.length);
  }
  return found;
}

/**
 * The column where `inner` (a view's line) sits inside `outer` (the line its parent drew): 0 when
 * the parent drew it as it is, else where its text first stands; undefined when it is not there.
 */
export function columnOffset(outer: string, inner: string): number | undefined {
  if (outer === inner) return 0;
  const outerCells = lineCells(outer);
  const innerCells = lineCells(inner);
  while (innerCells.length && innerCells[innerCells.length - 1] === " ") innerCells.pop();
  if (!innerCells.length) return undefined;
  const at = findCells(outerCells, innerCells, 0);
  return at < 0 ? undefined : at;
}

/** Whether `cells` hold `text` from column `col`: the check every tag passes before it is given out. */
export function holdsAt(cells: readonly string[], col: number, text: string): boolean {
  const word = textCells(text);
  return word.length > 0 && findCells(cells, word, col) === col;
}

/** The tags `filter` keeps: by kind, by kinds, or by a test. */
export type WordFilter = WordKind | readonly WordKind[] | ((tag: WordTag) => boolean);

export function keepTag(tag: WordTag, filter: WordFilter | undefined): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "function") return filter(tag);
  if (typeof filter === "string") return tag.kind === filter;
  return filter.includes(tag.kind);
}
