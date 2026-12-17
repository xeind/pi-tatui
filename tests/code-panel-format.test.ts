import assert from "node:assert/strict";
import { test } from "node:test";
import { codePanelRows, trimPanelPad } from "../compact-tool-rows/code-panel-format.ts";

/** Plain-text stand-ins for pi-tui's functions: one column a character, wrap at the width. */
const measure = (text: string) => text.replace(/[[\]<>]/g, "").length;
const wrap = (text: string, width: number) => text.match(new RegExp(`.{1,${width}}`, "g")) ?? [""];
const marked = { width: measure, wrap, tint: (row: string) => `[${row}]`, label: (text: string) => `<${text}>`, pad: " " };
const plain = { width: measure, wrap, tint: (row: string) => row, label: (text: string) => text, pad: " " };
/** What pi's mouse copy takes from a whole row of a panel at column 0: its text with trailing spaces trimmed, then the pad dropped. */
const copied = (row: string) => trimPanelPad(row.trimEnd(), 0, 0);

test("every row is the panel's width and tinted to its edge", () => {
  const rows = codePanelRows(["echo hi", "", "ls"], "sh", 20, marked);
  assert.equal(rows.length, 5, "top row, three code rows, bottom row");
  for (const row of rows) {
    assert.ok(row.startsWith("[") && row.endsWith("]"));
    assert.equal(measure(row), 20);
  }
});

test("code starts one cell in from the panel's left edge, inside the tint", () => {
  const rows = codePanelRows(["echo hi"], "sh", 20, marked);
  assert.equal(rows[1], `[ echo hi${" ".repeat(12)}]`);
  const wrapped = codePanelRows(["x".repeat(30)], undefined, 20, plain).slice(1, -1);
  assert.deepEqual(wrapped, [` ${"x".repeat(19)}`, ` ${"x".repeat(11)}${" ".repeat(8)}`], "a long line wraps one cell earlier");
});

test("a copy drops the blank cells up to the pad, and only those", () => {
  assert.equal(trimPanelPad("  def f():", 0, 1), "def f():", "a whole row: pi's margin and the pad");
  assert.equal(trimPanelPad(" def f():", 1, 1), "def f():", "from the pad");
  assert.equal(trimPanelPad("def f():", 2, 1), "def f():", "from the code: nothing to drop");
  assert.equal(trimPanelPad("f():", 6, 1), "f():", "from inside the code");
  assert.equal(trimPanelPad("", 0, 1), "", "an empty code line");
  assert.equal(trimPanelPad("ab    return 1", 0, 1), "ab    return 1", "cells that are not blank are never dropped");
});

test("the language sits at the right end of the top row; no language leaves it empty", () => {
  assert.equal(codePanelRows(["x"], "sh", 12, plain)[0], "         sh ");
  assert.equal(codePanelRows(["x"], undefined, 12, plain)[0], " ".repeat(12));
  assert.equal(codePanelRows(["x"], "typescript", 6, plain)[0], " ".repeat(6), "a label that does not fit is left out");
});

test("with no tint, rules above and below mark the panel; the code rows stay the same", () => {
  const ruled = { ...plain, rule: (text: string) => `<${text}>` };
  const rows = codePanelRows(["def f():"], "python", 16, ruled);
  assert.deepEqual(rows, [`<${"─".repeat(7)}> python <─>`, " def f():       ", `<${"─".repeat(16)}>`]);
  assert.ok(rows.every((row) => measure(row) === 16));
  assert.equal(codePanelRows(["x"], undefined, 12, ruled)[0], `<${"─".repeat(12)}>`, "no language: a plain rule");
  assert.equal(codePanelRows(["x"], "python", 9, ruled)[0], `<${"─".repeat(9)}>`, "a label that does not fit between rules is left out");
});

test("a code row copies as exactly its code: no fence, no indent, no glyph", () => {
  const code = ["def f():", "    return 1"];
  const rows = codePanelRows(code, "python", 30, plain);
  assert.deepEqual(rows.slice(1, -1).map(copied), code);
  assert.ok(!rows.some((row) => row.includes("```")));
});

test("a long line wraps at the panel's edge and keeps every character", () => {
  const line = "ssh -t cordovan 'sudo ufw status | grep -E \"8443|tailscale0\"'";
  const rows = codePanelRows([line], "sh", 24, plain).slice(1, -1);
  assert.ok(rows.length > 1);
  assert.ok(rows.every((row) => measure(row) === 24));
  assert.equal(rows.map(copied).join(""), line.trimEnd());
});
