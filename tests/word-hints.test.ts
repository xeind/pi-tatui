import { test } from "node:test";
import assert from "node:assert/strict";
import { inputWords, markdownWords } from "../compact-tool-rows/word-hints.ts";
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

import { agentRowWords, boardWords } from "../compact-tool-rows/word-hints.ts";
import { type BoardItem, boardLine } from "../compact-tool-rows/subagent-board.ts";

const item = (over: Partial<BoardItem>): BoardItem => ({ name: "wf", state: "working", done: 1, total: 2, key: "tasks:0", agent: "worker", tools: 3, action: "editing", ranMs: 61_000, ...over });
const board = (items: BoardItem[], lines: string[]): string[] => findHints(lines, boardWords(items, 3, lines)).map((word) => `${word.kind}:${word.col}:${word.text}`);

/** A theme that draws text as it is: the board's lines in plain cells. */
const plainTheme: any = { fg: (_t: string, s: string) => s, bg: (_t: string, s: string) => s, bold: (s: string) => s, style: (s: string) => s, colors: new Proxy({}, { get: () => ({ kind: "indexed", index: 1 }) }) };
const drawn = (over: Partial<BoardItem>, width: number) => {
  const given = item(over);
  return board([given], [boardLine(given, 0, width, plainTheme)]);
};

test("a board line's agent is the one after the workflow's name, not inside it", () => {
  assert.deepEqual(drawn({ name: "reviewer-fixes", agent: "reviewer" }, 100), ["agent:48:reviewer", "duration:94:1m 01s"]);
});

test("a medium board line shows no agent, so none is tagged in its action", () => {
  assert.deepEqual(drawn({ key: "push", action: "editing worker.ts" }, 80), ["agent:14:push", "duration:74:1m 01s"]);
});

const call = (over: object) => ({ key: "push", gen: 1, callId: "c", agent: "delegate", phase: "running", startedAt: 0, ...over }) as never;
const tree = (words: ReturnType<typeof agentRowWords>, line: string) => findHints([line], words).map((word) => `${word.kind}:${word.col}:${word.text}`);

test("an asking agent's row does not lead with its key: the key in its question is not tagged", () => {
  const line = ` └─ ?  delegate  push to origin?${" ".repeat(30)}asking     28s`;
  assert.deepEqual(tree(agentRowWords(call({}), "asking", 0, 28_000, { width: 79, pill: false }), line), ["agent:7:delegate", "state:62:asking", "duration:73:28s"]);
});

test("a failed agent's note is the one at the right, not a word of its task", () => {
  const line = ` └─ ✗  worker    fix failed login${" ".repeat(30)}failed     5.0s`;
  const words = agentRowWords(call({ key: "tasks:0", agent: "worker", phase: "sealed", endedAt: 5_000, result: { status: "failed" } }), "failed", 0, 9_000, { width: 79, pill: false });
  assert.deepEqual(tree(words, line), ["agent:7:worker", "state:63:failed", "duration:74:5.0s"]);
});

test("the longer of two keywords that start alike wins where both stand", () => {
  const lines = ["────────────", "go live now ", "────────────"];
  assert.deepEqual(tagged("go live now", lines, ["go", "go live"]), ["1:0:go live"]);
});

test("a scroll border cut short with dots, as pi-tui draws it at 4 to 12 columns, ends the text", () => {
  for (const border of ["─── ↓ 1 m...", "─── ↓...", "─..."]) {
    const lines = ["─".repeat(border.length), "deploy", border, "deploy"];
    assert.deepEqual(tagged("deploy\nx", lines, ["deploy"]), ["1:0:deploy"], border);
  }
});

test("a board line whose name is cut short still tags its duration at the right edge", () => {
  const words = drawn({ name: "a-very-long-workflow-name", ranMs: 250_000 }, 20);
  assert.ok(words.some((word) => word.startsWith("duration:")), JSON.stringify(words));
});

test("the words of a table's cells are tagged, header and rows, in reading order", () => {
  const cell = (tokens: object[], header: boolean) => ({ text: "", tokens, header });
  const code = (text: string) => ({ type: "codespan", text });
  const table = {
    type: "table",
    header: [cell([{ type: "strong", text: "**Check**", tokens: [{ type: "text", text: "Check" }] }], true)],
    rows: [[cell([code("npm test")], false)], [cell([{ type: "link", href: "https://a.b", text: "docs" }], false)]],
  };
  const words = markdownWords([{ type: "paragraph", tokens: [code("first")] }, table, { type: "paragraph", tokens: [code("last")] }] as never);
  assert.deepEqual(words.map((word) => `${word.kind}:${word.text}`), ["code:first", "bold:Check", "code:npm test", "link:docs", "code:last"]);
});
