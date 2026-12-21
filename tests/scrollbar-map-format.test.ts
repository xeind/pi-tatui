import { test } from "node:test";
import assert from "node:assert/strict";
import { MARK_KINDS, type MarkKind, type TranscriptMark, type Viewport, markCells, markRow, scrollTarget, thumbRows } from "../compact-tool-rows/scrollbar-map-format.ts";

const mark = (kind: MarkKind, start: number): TranscriptMark => ({ kind, start, label: `${kind} at ${start}` });
const view = (over: Partial<Viewport> = {}): Viewport => ({ top: 0, height: 10, content: 100, scrollTop: 0, thumbShown: false, ...over });

test("a mark lands at its row scaled to the scrollbar's height", () => {
  assert.equal(markRow(0, view()), 0);
  assert.equal(markRow(9, view()), 0);
  assert.equal(markRow(10, view()), 1);
  assert.equal(markRow(55, view()), 5);
  assert.equal(markRow(99, view()), 9);
  assert.equal(markRow(500, view()), 9);
});

test("marks that share a cell show the most important kind, the first in the transcript among equals", () => {
  for (let i = 0; i < MARK_KINDS.length; i++) {
    for (let j = 0; j < MARK_KINDS.length; j++) {
      const cells = markCells([mark(MARK_KINDS[i], 20), mark(MARK_KINDS[j], 25)], view());
      assert.equal(cells.size, 1);
      assert.equal(cells.get(2)?.kind, MARK_KINDS[Math.min(i, j)]);
      assert.equal(cells.get(2)?.start, j < i ? 25 : 20);
    }
  }
});

test("no mark is drawn on pi's thumb while pi draws it", () => {
  const marks = Array.from({ length: 100 }, (_, row) => mark("error", row));
  const hidden = markCells(marks, view({ scrollTop: 45 }));
  assert.equal(hidden.size, 10);
  const shown = markCells(marks, view({ scrollTop: 45, thumbShown: true }));
  const thumb = thumbRows(view({ scrollTop: 45 }));
  assert.deepEqual(thumb, { top: 4, rows: 2 });
  assert.deepEqual([...shown.keys()].sort((a, b) => a - b), [0, 1, 2, 3, 6, 7, 8, 9]);
});

test("pi has no scrollbar when the transcript fits: no marks", () => {
  assert.equal(markCells([mark("error", 1)], view({ content: 10 })).size, 0);
  assert.equal(markCells([mark("error", 1)], view({ height: 0 })).size, 0);
});

test("a click scrolls the entry to the top, as far as the transcript goes", () => {
  assert.equal(scrollTarget(mark("edit", 40), view()), 40);
  assert.equal(scrollTarget(mark("edit", 95), view()), 90);
});
