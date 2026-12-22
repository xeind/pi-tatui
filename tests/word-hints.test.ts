import { test } from "node:test";
import assert from "node:assert/strict";
import { inputWords } from "../compact-tool-rows/word-hints.ts";
import { findHints } from "../compact-tool-rows/word-tags-format.ts";

/** The words inputWords tags in an editor's `lines`, as the word map finds them: "row:col:text". */
const tagged = (text: string, lines: string[], keywords: string[]) =>
  findHints(lines, inputWords(text, lines, keywords)).map((word) => `${word.row}:${word.col}:${word.text}`);

test("a typed line of dashes is text, not the editor's bottom border", () => {
  const lines = ["──────────", "a ─── line", "deploy    ", "──────────"];
  assert.deepEqual(tagged("a ─── line\ndeploy", lines, ["deploy"]), ["2:0:deploy"]);
});

test("a scrolled editor tags what it shows, in the order it shows it", () => {
  // The first line, "go", is scrolled off above.
  const lines = ["── ↑ 1 more ──", "deploy then go", "──────────────"];
  assert.deepEqual(tagged("go\ndeploy then go", lines, ["deploy", "go"]), ["1:0:deploy", "1:12:go"]);
});

test("rows of the autocomplete list under the editor are not the input box's", () => {
  const lines = ["──────", "dep   ", "──────", "deploy", "deploy-all"];
  assert.deepEqual(tagged("dep", lines, ["deploy"]), []);
});

test("a narrow editor's scroll border of dots ends its text too", () => {
  const lines = ["...", "deploy", "...", "deploy"];
  assert.deepEqual(tagged("x\ndeploy\ny", lines, ["deploy"]), ["1:0:deploy"]);
});

test("a keyword stands alone in any script: not inside a longer word", () => {
  const lines = ["────────────", "日本語学 日本語", "────────────"];
  assert.deepEqual(tagged("日本語学 日本語", lines, ["日本語"]), ["1:9:日本語"]);
});

test("a keyword inside a /command or an @file is that command's or file's", () => {
  const lines = ["──────────────────────", "/deploy @deploy deploy", "──────────────────────"];
  const words = inputWords("/deploy @deploy deploy", lines, ["deploy"]);
  assert.deepEqual(words.map((word) => `${word.text}:${word.meta?.shape}`), ["/deploy:command", "@deploy:file", "deploy:keyword"]);
});
