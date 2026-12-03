import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_RARE_SETTINGS,
  ROLL_DURATION_MS,
  TINT_FADE_MS,
  WIPE_DURATION_MS,
  brailleWipeCells,
  compactionFoldStrip,
  dividerRule,
  formatAttempt,
  formatTokens,
  parseMaxRetries,
  parseRareSettings,
  parseRetryAfterMs,
  retrySlots,
  rolledNumber,
  tintFadeAmount,
} from "../compact-tool-rows/rare-format.ts";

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

test("compactionFoldStrip compresses shaded blocks while running and lands dense core when done (#4)", () => {
  assert.equal(compactionFoldStrip(0, false), "░▒▓██▓▒░");
  assert.equal(compactionFoldStrip(400, false), " ▒▓██▓▒ ");
  assert.equal(compactionFoldStrip(800, false), "  ▓██▓  ");
  assert.equal(compactionFoldStrip(0, true), "  ████  ");
  assert.equal(formatTokens(184_200), "184k");
  assert.equal(formatTokens(420), "420");
  assert.equal(formatTokens(undefined), "");
});

test("dividerRule fills width cleanly around model and branch labels (#16, #17)", () => {
  const r = dividerRule("sonnet-4-6 · medium", 40);
  assert.equal(r.left.length + r.label.length + r.right.length, 40);
  assert.equal(r.label, " sonnet-4-6 · medium ");
});

test("rolledNumber eases out from start to target over ROLL_DURATION_MS (0 Change #13)", () => {
  assert.equal(rolledNumber(142_000, 38_000, 0), 142_000);
  const mid = rolledNumber(142_000, 38_000, ROLL_DURATION_MS / 2);
  assert.ok(mid < 80_000 && mid > 38_000);
  assert.equal(rolledNumber(142_000, 38_000, ROLL_DURATION_MS), 38_000);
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

test("tintFadeAmount starts at 1 and eases out to 0 over TINT_FADE_MS (0 Change #12)", () => {
  assert.equal(tintFadeAmount(0), 1);
  const mid = tintFadeAmount(TINT_FADE_MS / 2);
  assert.ok(mid > 0 && mid < 0.2);
  assert.equal(tintFadeAmount(TINT_FADE_MS), 0);
});
