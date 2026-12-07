// The turn summary at a prompt row's right edge (card turn-summary-on-message).
// Run: node --import ./tests/harness/register.mjs --test tests/turn-summary-format.test.ts   (from pi-tatui/)
import assert from "node:assert/strict";
import { test } from "node:test";
import { turnSummary } from "../compact-tool-rows/turn-summary-format.ts";

test("while the turn runs: a running mark, the tool calls so far and the time", () => {
  assert.deepEqual(turnSummary({ startedAt: 0, tools: 3 }, 12_000), { text: "⋯ 3 tools · 12s", running: true });
  assert.deepEqual(turnSummary({ startedAt: 0, tools: 1 }, 4_500), { text: "⋯ 1 tool · 4.5s", running: true });
  // No tool call yet, and under a second: the mark alone, as the timers show no time that early.
  assert.deepEqual(turnSummary({ startedAt: 0, tools: 0 }, 400), { text: "⋯", running: true });
  assert.deepEqual(turnSummary({ startedAt: 0, tools: 0 }, 2_000), { text: "⋯ 2.0s", running: true });
});

test("once the turn ended: the totals, held whatever the time now", () => {
  const turn = { startedAt: 1_000, tools: 7, endedAt: 49_000 };
  assert.deepEqual(turnSummary(turn, 60_000), { text: "7 tools · 48s", running: false });
  assert.deepEqual(turnSummary(turn, 900_000), turnSummary(turn, 60_000));
  assert.deepEqual(turnSummary({ startedAt: 0, tools: 0, endedAt: 3_000 }, 9_000), { text: "3.0s", running: false });
});
