import { test } from "node:test";
import assert from "node:assert/strict";
import { columnOffset, countsText, findHints, holdsAt, keepTag, lineCells, type WordTag } from "../compact-tool-rows/word-tags-format.ts";
import { glyphsToLine } from "../tui-bridge/line.ts";

test("a line's cells skip styles and links, and a wide glyph takes two", () => {
  assert.deepEqual(lineCells("\x1b[1ma\x1b[0m日b"), ["a", "日", "", "b"]);
  assert.deepEqual(lineCells("\x1b]8;;https://x.dev\x07go\x1b]8;;\x07"), ["g", "o"]);
});

test("hints on a row are found left to right, each after the one before", () => {
  const found = findHints(["  read src  read src/a.ts  1.2s"], [
    { kind: "tool", row: 0, text: "read" },
    { kind: "path", row: 0, text: "src/a.ts" },
    { kind: "duration", row: 0, text: "1.2s" },
  ]);
  assert.deepEqual(found.map((word) => [word.kind, word.col, word.width]), [["tool", 2, 4], ["path", 17, 8], ["duration", 27, 4]]);
});

test("a hint cut by the width is dropped, and the next one is still found", () => {
  const found = findHints(["✓ panel-n… done 4m 10s"], [
    { kind: "agent", row: 0, text: "panel-note" },
    { kind: "duration", row: 0, text: "4m 10s" },
  ]);
  assert.deepEqual(found.map((word) => word.kind), ["duration"]);
});

test("a hint after wide glyphs counts their cells", () => {
  const [word] = findHints(["日本語 src/x.ts"], [{ kind: "path", row: 0, text: "src/x.ts" }]);
  assert.equal(word.col, 7);
});

test("hints in flowing text follow each other across rows, and a styled one starts where a style does", () => {
  const lines = ["read a file", "then \x1b[36ma\x1b[39m and \x1b[1mgo\x1b[22m"];
  const found = findHints(lines, [
    { kind: "code", text: "a", styled: true },
    { kind: "bold", text: "go", styled: true },
  ]);
  assert.deepEqual(found.map((word) => [word.kind, word.row, word.col]), [["code", 1, 5], ["bold", 1, 11]]);
});

test("a view's line inside its parent's: 0 as drawn, its place when padded, none when missing", () => {
  assert.equal(columnOffset("abc", "abc"), 0);
  assert.equal(columnOffset(" \x1b[2m abc  \x1b[0m", "abc   "), 2);
  assert.equal(columnOffset("xyz", "abc"), undefined);
});

test("a tag holds at its column only when the cells there are its text", () => {
  const cells = lineCells("ab cd");
  assert.equal(holdsAt(cells, 3, "cd"), true);
  assert.equal(holdsAt(cells, 2, "cd"), false);
});

test("the plain list counts each kind on screen in the kinds' order", () => {
  const tag = (kind: WordTag["kind"]): WordTag => ({ kind, text: "x", row: 0, col: 0, width: 1, source: "s" });
  assert.equal(countsText([tag("code"), tag("path"), tag("code")]), "path 1 · code 2");
  assert.equal(countsText([]), "no tagged words on screen");
});

test("an underlined glyph ends its line with underline reset too; a line without one keeps the old reset", () => {
  assert.equal(glyphsToLine([{ char: "a", underline: true }, { char: "b" }], "truecolor"), "\x1b[4m\x1b[39m\x1b[49ma\x1b[24mb\x1b[22;24;39;49m");
  assert.equal(glyphsToLine([{ char: "a" }], "truecolor"), "\x1b[39m\x1b[49ma\x1b[22;39;49m");
});

test("a filter keeps a kind, kinds, or what a test passes", () => {
  const tag: WordTag = { kind: "path", text: "a", row: 0, col: 0, width: 1, source: "tool row" };
  assert.equal(keepTag(tag, undefined), true);
  assert.equal(keepTag(tag, "path"), true);
  assert.equal(keepTag(tag, ["code", "link"]), false);
  assert.equal(keepTag(tag, (t) => t.source === "tool row"), true);
});
