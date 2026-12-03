import assert from "node:assert/strict";
import { test } from "node:test";
import { codePanelRows } from "../compact-tool-rows/code-panel-format.ts";

/** Plain-text stand-ins for pi-tui's functions: one column a character, wrap at the width. */
const measure = (text: string) => text.replace(/[[\]<>]/g, "").length;
const wrap = (text: string, width: number) => text.match(new RegExp(`.{1,${width}}`, "g")) ?? [""];
const marked = { width: measure, wrap, tint: (row: string) => `[${row}]`, label: (text: string) => `<${text}>` };
const plain = { width: measure, wrap, tint: (row: string) => row, label: (text: string) => text };
/** What pi's mouse copy takes from a row: its text with trailing spaces trimmed. */
const copied = (row: string) => row.trimEnd();

test("every row is the panel's width and tinted to its edge", () => {
  const rows = codePanelRows(["echo hi", "", "ls"], "sh", 20, marked);
  assert.equal(rows.length, 5, "top row, three code rows, bottom row");
  for (const row of rows) {
    assert.ok(row.startsWith("[") && row.endsWith("]"));
    assert.equal(measure(row), 20);
  }
});

test("the language sits at the right end of the top row; no language leaves it empty", () => {
  assert.equal(codePanelRows(["x"], "sh", 12, plain)[0], "         sh ");
  assert.equal(codePanelRows(["x"], undefined, 12, plain)[0], " ".repeat(12));
  assert.equal(codePanelRows(["x"], "typescript", 6, plain)[0], " ".repeat(6), "a label that does not fit is left out");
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
