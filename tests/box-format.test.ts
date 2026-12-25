import assert from "node:assert/strict";
import { test } from "node:test";
import { boxStatus, edgeCell, exitCodeOf, footerParts, shownSlice, thumbRows } from "../compact-tool-rows/box-format.ts";

test("the streaming edge is a run of dots that travels down the rows and comes round again", () => {
  const edge = (now: number, rows = 3) => Array.from({ length: rows }, (_, row) => edgeCell(row, rows, now).glyph).join("");
  assert.equal(edge(0), "⠁⠆⡆", "the head is at the top; its three-dot tail wraps to the bottom");
  assert.equal(edge(500), "⡇⠆⠆", "half a second later it fills the first row");
  assert.equal(edge(1000), "⡀⠇⠆", "then it crosses into the second row");
  assert.equal(edge(2000), edge(0), "three rows of four dots at six dots a second take two seconds");
  assert.deepEqual(edgeCell(1, 3, 0), { glyph: "⠆", lit: false }, "a row the ripple is not on shows its resting dots");
  assert.equal(edge(0, 1).length, 1);
  for (let now = 0; now < 4000; now += 40) for (const glyph of edge(now, 14)) assert.ok(glyph >= "⠀" && glyph <= "⣿");
});

test("the thumb marks where the shown rows sit in the whole body", () => {
  assert.equal(thumbRows(0, 14, 14), undefined, "nothing is hidden");
  assert.deepEqual(thumbRows(0, 14, 140), { from: 0, to: 1 });
  assert.deepEqual(thumbRows(126, 14, 140), { from: 13, to: 14 }, "the end of the body");
  assert.deepEqual(thumbRows(0, 10, 20), { from: 0, to: 5 });
  assert.deepEqual(thumbRows(10, 10, 20), { from: 5, to: 10 });
  assert.deepEqual(thumbRows(5, 10, 20), { from: 3, to: 8 });
  assert.equal(thumbRows(0, 0, 20), undefined);
});

test("the footer gives test counts, then lines, then the box's own note", () => {
  assert.deepEqual(footerParts(undefined, 0, ""), []);
  assert.deepEqual(footerParts({ passed: 18, failed: 1 }, 142, ""), [
    { text: "✓ 18", kind: "passed" },
    { text: "✗ 1", kind: "failed" },
    { text: "142 lines", kind: "plain" },
  ]);
  assert.deepEqual(footerParts({ passed: 3, failed: 0 }, 1, "").map((part) => `${part.kind}:${part.text}`), ["passed:✓ 3", "none-failed:✗ 0", "plain:1 line"]);
  assert.deepEqual(footerParts({ passed: 0, failed: 0 }, 5, "esc close"), [{ text: "5 lines", kind: "plain" }, { text: "esc close", kind: "plain" }]);
  assert.deepEqual(footerParts(undefined, 142, "14 of 142 lines · click for all"), [{ text: "14 of 142 lines · click for all", kind: "plain" }], "a note that counts lines is not repeated");
  assert.deepEqual(footerParts(undefined, 142, "14/142 · click to open"), [{ text: "14/142 · click to open", kind: "plain" }], "nor is one that counts them as N/M");
});

test("a streaming box shows the end of its body, a finished one the start", () => {
  assert.deepEqual(shownSlice(10, 14, true, false), { top: 0, count: 10 });
  assert.deepEqual(shownSlice(40, 14, true, false), { top: 26, count: 14 });
  assert.deepEqual(shownSlice(40, 14, false, false), { top: 0, count: 14 });
  assert.deepEqual(shownSlice(40, 14, true, true), { top: 0, count: 40 });
});

test("the bottom border says the call is running, with a clock that changes once a second", () => {
  assert.deepEqual(boxStatus("running", false, true, undefined, 0), { text: "running 0:00", kind: "running" });
  assert.deepEqual(boxStatus("running", false, true, undefined, 12_900), { text: "running 0:12", kind: "running" });
  assert.deepEqual(boxStatus("running", false, false, undefined, 61_000), { text: "running 1:01", kind: "running" });
  assert.equal(boxStatus("running", false, true, undefined, undefined).text, "running", "a call with no start time shows no clock");
});

test("then how it ended and how long it took", () => {
  assert.deepEqual(boxStatus("done", false, true, undefined, 4_200), { text: "exit 0 · 4.2s", kind: "passed" });
  assert.deepEqual(boxStatus("failed", false, true, 2, 1_100), { text: "exit 2 · 1.1s", kind: "failed" });
  assert.deepEqual(boxStatus("failed", false, true, undefined, 1_100), { text: "failed · 1.1s", kind: "failed" }, "a command that printed no exit code");
  assert.deepEqual(boxStatus("done", false, false, undefined, 300), { text: "done · 300ms", kind: "passed" }, "a tool that is not a command has no exit code");
  assert.deepEqual(boxStatus("failed", false, false, undefined, 300), { text: "failed · 300ms", kind: "failed" });
  assert.deepEqual(boxStatus("failed", true, true, 130, 3_000), { text: "stopped · 3.0s", kind: "stopped" }, "a call the reader stopped did not fail");
  assert.equal(boxStatus("done", false, true, undefined, undefined).text, "exit 0", "no duration, no time");
});

test("a command's exit code is read from the line pi ends its output with", () => {
  assert.equal(exitCodeOf("FAIL src/a.test.ts\n\nCommand exited with code 2"), 2);
  assert.equal(exitCodeOf("all good"), undefined);
  assert.equal(exitCodeOf("npm: child exited with code 1\n\nCommand exited with code 2"), 2);
  assert.equal(exitCodeOf("Command timed out after 5 seconds. The shell exited with code 0 after 1 seconds, but background processes it started kept writing output until the timeout."), undefined);
});
