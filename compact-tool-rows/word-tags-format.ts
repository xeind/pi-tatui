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
 * A hint with no row is in flowing text (a reply): it is searched from where the last such hint
 * ended, across rows. A `styled` hint is found only where a style starts at its first cell, so inline
 * code is not taken from the same letters in the plain text before it. A `last` hint is found at its
 * last place on its row, for a note at the right whose words may also stand in the text before it.
 */
export type WordHint = { kind: WordKind; row?: number; text: string; from?: number; styled?: boolean; last?: boolean; meta?: Readonly<Record<string, string | number>> };

/** A word found in a view's lines: a hint with its row and column. */
export type LocalWord = WordHint & { row: number; col: number; width: number };

const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_[^\x07\x1b]*(?:\x07|\x1b\\)/g;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * A printed line as cells: one entry for each column, the glyph that starts there, or "" for the
 * second column of a wide glyph. Styles and links take no cells.
 */
export function lineCells(line: string): string[] {
  return styledCells(line).cells;
}

/** A line's cells, and for each whether a style or link code stands right before it. */
export function styledCells(line: string): { cells: string[]; styled: boolean[] } {
  const cells: string[] = [];
  const styled: boolean[] = [];
  let at = 0;
  let marked = false;
  const add = (text: string) => {
    for (const { segment } of graphemes.segment(text)) {
      const width = visibleWidth(segment);
      if (width === 0) continue;
      cells.push(segment);
      styled.push(marked);
      marked = false;
      for (let i = 1; i < width; i++) {
        cells.push("");
        styled.push(false);
      }
    }
  };
  for (const escape of line.matchAll(ESCAPES)) {
    add(line.slice(at, escape.index));
    marked = true;
    at = escape.index + escape[0].length;
  }
  add(line.slice(at));
  return { cells, styled };
}

/** `text` as cells, the way lineCells lays out a line. */
export const textCells = (text: string): string[] => lineCells(text);

/**
 * The first column at or after `from` where `cells` hold `word` (cells too), and `starts` allows it;
 * the last such column with `last`; or -1.
 */
export function findCells(cells: readonly string[], word: readonly string[], from = 0, starts?: readonly boolean[], last = false): number {
  if (!word.length) return -1;
  if (last) {
    for (let at = cells.length - word.length; at >= Math.max(0, from); at--) {
      if ((!starts || starts[at]) && word.every((cell, i) => cells[at + i] === cell)) return at;
    }
    return -1;
  }
  outer: for (let at = Math.max(0, from); at + word.length <= cells.length; at++) {
    if (starts && !starts[at]) continue;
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
  const rows = new Map<number, { cells: string[]; styled: boolean[] }>();
  const cellsOf = (row: number) => {
    let known = rows.get(row);
    if (!known) rows.set(row, (known = styledCells(lines[row])));
    return known;
  };
  const ends = new Map<number, number>();
  // Where the last hint in flowing text ended.
  let flow = { row: 0, col: 0 };
  const found: LocalWord[] = [];
  for (const hint of hints) {
    if (!hint.text.trim()) continue;
    const word = textCells(hint.text);
    const at = (row: number, from: number) => {
      const { cells, styled } = cellsOf(row);
      return findCells(cells, word, from, hint.styled ? styled : undefined, hint.last);
    };
    if (hint.row === undefined) {
      for (let row = flow.row; row < lines.length; row++) {
        const col = at(row, row === flow.row ? flow.col : 0);
        if (col < 0) continue;
        found.push({ ...hint, row, col, width: word.length });
        flow = { row, col: col + word.length };
        break;
      }
      continue;
    }
    if (lines[hint.row] === undefined) continue;
    const col = at(hint.row, Math.max(hint.from ?? 0, ends.get(hint.row) ?? 0));
    if (col < 0) continue;
    found.push({ ...hint, row: hint.row, col, width: word.length });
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

/** The theme token /tatui-words marks each kind in. */
export const KIND_TOKENS = {
  path: "mdLink",
  command: "bashMode",
  tool: "toolTitle",
  exitCode: "error",
  duration: "syntaxNumber",
  agent: "accent",
  state: "success",
  checks: "warning",
  code: "mdCode",
  bold: "syntaxKeyword",
  link: "mdLinkUrl",
  heading: "mdHeading",
  keyword: "syntaxFunction",
} as const satisfies Record<WordKind, string>;

/** How many tags of each kind, in WORD_KINDS order, kinds with none left out. */
export function kindCounts(tags: readonly WordTag[]): { kind: WordKind; count: number }[] {
  return WORD_KINDS.map((kind) => ({ kind, count: tags.filter((tag) => tag.kind === kind).length })).filter(({ count }) => count > 0);
}

/** The plain list /tatui-words prints when it cannot draw: "path 3 · command 2", or that there are none. */
export function countsText(tags: readonly WordTag[]): string {
  const counts = kindCounts(tags);
  return counts.length ? counts.map(({ kind, count }) => `${kind} ${count}`).join(" · ") : "no tagged words on screen";
}

/** The tags `filter` keeps: by kind, by kinds, or by a test. */
export type WordFilter = WordKind | readonly WordKind[] | ((tag: WordTag) => boolean);

export function keepTag(tag: WordTag, filter: WordFilter | undefined): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "function") return filter(tag);
  if (typeof filter === "string") return tag.kind === filter;
  return filter.includes(tag.kind);
}
