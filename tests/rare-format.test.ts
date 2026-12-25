import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPACTION_FOLD_MS,
  DEFAULT_RARE_SETTINGS,
  compactionLine,
  WIPE_DURATION_MS,
  brailleWipeCells,
  branchLabel,
  compactionFoldStrip,
  dividerRule,
  formatAttempt,
  formatTokens,
  parseMaxRetries,
  parseRareSettings,
  parseRetryAfterMs,
  parseRetryDelays,
  retryDelayMs,
  retrySlots,
} from "../compact-tool-rows/rare-format.ts";

test("the compaction line folds in from both edges within 300 ms, then holds still", () => {
  assert.ok(COMPACTION_FOLD_MS <= 300, "product motion ends by 300 ms");
  const at = (ms: number, width = 60) => compactionLine(42_100, 11_400, ms, width);
  assert.equal(at(0).label, "✓ 42k → 11k tok");
  const start = at(0);
  const end = at(COMPACTION_FOLD_MS);
  assert.equal(end.side, 3, "at rest each side is three cells: ─── ✓ 42k → 11k tok ───");
  assert.ok(start.side > end.side, "it starts wider and closes in");
  assert.ok(2 * start.side + start.label.length + 2 <= 60, "the first frame still fits the width");
  // Ease-out: most of the distance is covered in the first half.
  const half = at(COMPACTION_FOLD_MS / 2).side;
  assert.ok(start.side - half > (start.side - end.side) / 2, `ease-out (${start.side} → ${half} → ${end.side})`);
  for (const ms of [COMPACTION_FOLD_MS, 400, 5_000]) assert.deepEqual(at(ms), end, `still at ${ms} ms`);
  assert.equal(compactionLine(42_100, undefined, 0, 60).label, "✓ compacted from 42k tok", "history has no after count");
  assert.equal(compactionLine(42_100, 11_400, 0, 12).side, 3, "too narrow to fold: drawn at rest");
});

test("parseRareSettings reads rare.retry and reports bad entries without dropping defaults", () => {
  assert.deepEqual(parseRareSettings('{"rare":{"retry":"slots"}}'), { rare: { retry: "slots" }, problems: [] });
  assert.deepEqual(parseRareSettings("{}"), { rare: DEFAULT_RARE_SETTINGS, problems: [] });
  const bad = parseRareSettings('{"rare":{"retry":"bars","foo":1}}');
  assert.deepEqual(bad.rare, DEFAULT_RARE_SETTINGS);
  assert.equal(bad.problems.length, 2);
});

test("parseMaxRetries reads retry.maxRetries from pi settings JSON", () => {
  assert.equal(parseMaxRetries('{"retry":{"maxRetries":5}}'), 5);
  assert.equal(parseMaxRetries('{"retry":{"maxRetries":0}}'), undefined);
  assert.equal(parseMaxRetries("{}"), undefined);
});

test("the wait before a retry is the one pi computes from its settings", () => {
  const byDefault = parseRetryDelays("{}");
  assert.deepEqual([1, 2, 3, 6].map((attempt) => retryDelayMs(byDefault, attempt)), [2_000, 4_000, 8_000, 60_000]);
  assert.equal(byDefault.providerRetries, false, "pi's providers do not retry by default");
  const set = parseRetryDelays('{"retry":{"baseDelayMs":500,"maxAgentDelayMs":1500,"provider":{"maxRetries":2}}}');
  assert.deepEqual([1, 2, 3].map((attempt) => retryDelayMs(set, attempt)), [500, 1_000, 1_500]);
  assert.equal(set.providerRetries, true);
  assert.deepEqual(parseRetryDelays("not JSON"), byDefault);
});

test("parseRetryAfterMs handles numeric seconds and HTTP-date headers", () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0);
  assert.equal(parseRetryAfterMs("4.5", now), 4500);
  assert.equal(parseRetryAfterMs("Wed, 02 Dec 2026 12:00:10 GMT", now), 10_000);
  assert.equal(parseRetryAfterMs("", now), undefined);
  assert.equal(parseRetryAfterMs(undefined, now), undefined);
});

test("formatAttempt and retrySlots reflect current attempt and optional maxRetries (#3, #15)", () => {
  assert.equal(formatAttempt(2, 3), "2/3");
  assert.equal(formatAttempt(2, undefined), "2");
  assert.deepEqual(retrySlots(2, 3), ["failed", "active", "pending"]);
  assert.deepEqual(retrySlots(2, undefined), ["failed", "active"]);
});

test("compactionFoldStrip compresses shaded blocks while compacting (#4)", () => {
  assert.equal(compactionFoldStrip(0), "░▒▓██▓▒░");
  assert.equal(compactionFoldStrip(400), " ▒▓██▓▒ ");
  assert.equal(compactionFoldStrip(800), "  ▓██▓  ");
  assert.equal(formatTokens(184_200), "184k");
  assert.equal(formatTokens(420), "420");
  assert.equal(formatTokens(undefined), "");
});

test("dividerRule fills width cleanly around model and branch labels (#16, #17)", () => {
  const r = dividerRule("sonnet-4-6 · medium", 40);
  assert.equal(r.left.length + r.label.length + r.right.length, 40);
  assert.equal(r.label, " sonnet-4-6 · medium ");
});

test("brailleWipeCells sweeps a 2-cell braille edge across the label over WIPE_DURATION_MS (0 Change #19)", () => {
  const start = brailleWipeCells(" sonnet-4-6 ", 0);
  assert.equal(start.done, false);
  assert.equal(start.revealed, "");
  assert.equal(start.edge, "⠇⠂");
  assert.equal(start.revealed.length + start.edge.length + start.hidden.length, " sonnet-4-6 ".length);
  const mid = brailleWipeCells(" sonnet-4-6 ", WIPE_DURATION_MS / 2);
  assert.equal(mid.done, false);
  assert.ok(mid.revealed.length > 0);
  assert.equal(mid.revealed.length + mid.edge.length + mid.hidden.length, " sonnet-4-6 ".length);
  const end = brailleWipeCells(" sonnet-4-6 ", WIPE_DURATION_MS);
  assert.deepEqual(end, { revealed: " sonnet-4-6 ", edge: "", hidden: "", done: true });
});

test("branchLabel counts the turn the new branch ends at and the messages left on the old one", () => {
  const message = (id: string, role: string) => ({ id, type: "message", message: { role } });
  const shared = [message("u1", "user"), message("a1", "assistant"), { id: "m", type: "model_change" }, message("u2", "user")];
  const old = [...shared, message("a2", "assistant"), message("u3", "user"), message("a3", "assistant")];
  assert.equal(branchLabel(shared, old), "branched from turn 2 · 3 earlier messages hidden");
  assert.equal(branchLabel(shared, [...shared, message("a2", "assistant")]), "branched from turn 2 · 1 earlier message hidden");
  assert.equal(branchLabel(old, shared), "branched from turn 3", "moving forward hides nothing");
  assert.equal(branchLabel([], old), "branched from the start · 6 earlier messages hidden");
});

