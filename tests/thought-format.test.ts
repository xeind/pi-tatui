import assert from "node:assert/strict";
import { test } from "node:test";
import {
  THOUGHT_RECEDE_MS,
  countThinkingWords,
  parseTuiMode,
  stripClosedThoughtLines,
  thoughtRecedeAmount,
  thoughtRowParts,
} from "../compact-tool-rows/thought-format.ts";

test("parseTuiMode reads regular or fullscreen from settings JSON", () => {
  assert.equal(parseTuiMode('{"tuiMode":"regular"}'), "regular");
  assert.equal(parseTuiMode('{"tuiMode":"fullscreen"}'), "fullscreen");
  assert.equal(parseTuiMode("{}"), "fullscreen");
  assert.equal(parseTuiMode("not json"), "fullscreen");
});

test("countThinkingWords counts words across thinking blocks only", () => {
  const msg = {
    content: [
      { type: "thinking", thinking: "  check the parser   edge case  " },
      { type: "text", text: "ignored assistant reply words" },
      { type: "thinking", thinking: "done" },
    ],
  };
  assert.equal(countThinkingWords(msg), 6);
  assert.equal(countThinkingWords({ content: [] }), 0);
  assert.equal(countThinkingWords(undefined), 0);
});

test("thoughtRowParts adapts to regular mode (#18) and fullscreen mode (#16)", () => {
  assert.deepEqual(thoughtRowParts(4_200, 18, "regular"), {
    prefix: "",
    label: "Thought",
    meta: "4.2s · 18 words",
    hint: "",
  });
  assert.deepEqual(thoughtRowParts(4_200, 1, "fullscreen"), {
    prefix: "▸ ",
    label: "Thought",
    meta: "4.2s · 1 word",
    hint: "",
  });
  assert.deepEqual(thoughtRowParts(undefined, 12, "regular"), {
    prefix: "",
    label: "Thought",
    meta: "12 words",
    hint: "",
  });
});

test("older Thought rows recede linearly over THOUGHT_RECEDE_MS on the next prompt (#20)", () => {
  assert.equal(thoughtRecedeAmount(2, 2, 0), 0);
  assert.equal(thoughtRecedeAmount(1, 2, 0), 0);
  assert.equal(thoughtRecedeAmount(1, 2, THOUGHT_RECEDE_MS / 2), 0.5);
  assert.equal(thoughtRecedeAmount(1, 2, THOUGHT_RECEDE_MS), 1);
  assert.equal(thoughtRecedeAmount(1, 3, 0), 1);
});

test("stripClosedThoughtLines drops closed thinking rows and their blank spacers", () => {
  // Tool-only turn with hidden thinking returns [] (zero vertical space).
  assert.deepEqual(stripClosedThoughtLines(["", "  Thinking...", ""], new Set([1])), []);
  // Reply after hidden thinking drops the thinking row and the blank line after it, keeping the reply.
  assert.deepEqual(stripClosedThoughtLines(["", "  Thinking...", "", "Done.", ""], new Set([1])), ["", "Done.", ""]);
  // Live thinking (empty closed set) is left intact.
  assert.deepEqual(stripClosedThoughtLines(["", "  Thinking...", ""], new Set()), ["", "  Thinking...", ""]);
});
