import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_TIMER_SETTINGS,
  heatTier,
  parseTimerSettings,
  timeoutGauge,
  timeoutNumber,
  timeoutUsed,
  timeoutWarmth,
  usualBar,
  usualCaption,
  usualDuration,
  withDuration,
} from "../compact-tool-rows/time-format.ts";

test("timer settings pick one drawing for each place, and a wrong entry keeps its default", () => {
  assert.deepEqual(parseTimerSettings("{}").timer, DEFAULT_TIMER_SETTINGS);
  const { timer, problems } = parseTimerSettings('{"timer": {"heat": "smooth", "timeoutGauge": "braille", "timeoutNumber": "soon", "glow": 1, "usualDuration": true}}');
  assert.deepEqual(timer, { heat: "smooth", timeoutGauge: "braille", timeoutNumber: "elapsed", usualDuration: true });
  assert.deepEqual(problems, ['"timer.timeoutNumber" must be one of "elapsed", "countdown"', '"timer.glow" is not a setting']);
  assert.deepEqual(parseTimerSettings("{").problems, []);
});

test("a timeout reads as elapsed over the limit, or as the time left", () => {
  assert.equal(timeoutNumber("elapsed", 42_900, 120), "42s/2m");
  assert.equal(timeoutNumber("elapsed", 66_000, 120), "1m 06s/2m");
  assert.equal(timeoutNumber("elapsed", 2_500, 60), "2s/60s");
  assert.equal(timeoutNumber("elapsed", 5_000, 90), "5s/1m 30s");
  assert.equal(timeoutNumber("elapsed", 500_000, 120), "2m 00s/2m", "the elapsed part stops at the limit");
  assert.equal(timeoutNumber("countdown", 5_000, 120), "-1:55");
  assert.equal(timeoutNumber("countdown", 116_200, 120), "-0:04");
  assert.equal(timeoutNumber("countdown", 500_000, 120), "-0:00", "the time left never goes below zero");
  assert.equal(timeoutUsed(30_000, 120), 0.25);
  assert.equal(timeoutUsed(500_000, 120), 1);
});

test("a timeout's drawing stays calm, then warms evenly to the limit", () => {
  assert.equal(timeoutWarmth(0.5, 0.75), 0);
  assert.equal(timeoutWarmth(0.75, 0.75), 0);
  assert.equal(timeoutWarmth(0.875, 0.75), 0.5);
  assert.equal(timeoutWarmth(1, 0.75), 1);
  assert.equal(timeoutWarmth(0.5, 0), 0.5);
});

test("each gauge keeps its width and fills, or drains, with the share of the timeout used", () => {
  const text = (kind: "cell" | "blocks" | "shade" | "braille", used: number) => timeoutGauge(kind, used).map((cell) => cell.glyph).join("");
  assert.deepEqual([0, 0.5, 1].map((used) => text("cell", used)), ["▁", "▅", "█"]);
  assert.deepEqual([0, 0.05, 0.3, 0.5, 1].map((used) => text("blocks", used)), ["     ", "▎    ", "█▌   ", "██▌  ", "█████"]);
  assert.deepEqual([0, 0.05, 0.3, 0.5, 1].map((used) => text("shade", used)), ["░░░░░", "▒░░░░", "█▓░░░", "██▓░░", "█████"]);
  assert.deepEqual([0, 0.5, 1].map((used) => text("braille", used)), ["⣿⣿⣿⣿⣿", "⣿⣿⣇⣀⣀", "⣀⣀⣀⣀⣀"]);
  for (const kind of ["blocks", "shade", "braille"] as const) {
    for (let used = 0; used <= 1; used += 0.01) assert.equal([...text(kind, used)].length, 5, `${kind} at ${used}`);
  }
  assert.deepEqual(timeoutGauge("shade", 0.3).map((cell) => cell.lit), [true, true, false, false, false]);
  assert.deepEqual(timeoutGauge("braille", 0.5).map((cell) => cell.lit), [true, true, true, false, false]);
});

test("the stepped timer changes tier at 10 s and 30 s, and glows once at each change", () => {
  assert.deepEqual(heatTier(9_999), { tier: 0, glow: 0 });
  assert.deepEqual(heatTier(10_000), { tier: 1, glow: 1 });
  assert.ok(heatTier(10_200).glow > 0 && heatTier(10_200).glow < 0.5);
  assert.deepEqual(heatTier(10_400), { tier: 1, glow: 0 });
  assert.deepEqual(heatTier(29_000), { tier: 1, glow: 0 });
  assert.deepEqual(heatTier(30_000), { tier: 2, glow: 1 });
  assert.deepEqual(heatTier(600_000), { tier: 2, glow: 0 });
});

test("the usual-duration bar fills to its mark at the usual time, and is over past it", () => {
  const text = (elapsed: number) => usualBar(elapsed, 18_000).map((cell) => cell.glyph).join("");
  assert.equal(text(0), "───────┃────");
  assert.equal(text(4_500), "━━─────┃────");
  assert.equal(text(18_000), "━━━━━━━┃────");
  assert.equal(text(21_000), "━━━━━━━┃━───");
  assert.equal(text(90_000), "━━━━━━━┃━━━━");
  assert.deepEqual(usualBar(21_000, 18_000).map((cell) => cell.kind).slice(6, 10), ["within", "mark", "over", "empty"]);
  assert.equal(usualCaption(18_400), "usual 18s");
});

test("a command's usual duration is the median of its last runs, once there is enough to go on", () => {
  let history = withDuration({}, "npm test", 18_000);
  assert.equal(usualDuration(history, "npm test"), undefined, "one run is not a habit");
  history = withDuration(history, "npm test", 22_000);
  assert.equal(usualDuration(history, "npm test"), 20_000);
  for (const ms of [19_000, 90_000, 17_000, 21_000]) history = withDuration(history, "npm test", ms);
  assert.deepEqual(history["npm test"], [22_000, 19_000, 90_000, 17_000, 21_000], "only the last five runs are kept");
  assert.equal(usualDuration(history, "npm test"), 21_000, "one slow run does not move the median");
  assert.equal(usualDuration(withDuration(withDuration({}, "ls", 40), "ls", 60), "ls"), undefined, "a quick command gets no bar");
  assert.equal(usualDuration(history, "cargo build"), undefined);
});

test("the history holds a bounded number of commands, dropping the one not run for longest", () => {
  let history = {};
  for (let index = 0; index < 205; index++) history = withDuration(history, `command ${index}`, 5_000);
  history = withDuration(history, "command 10", 5_000);
  const commands = Object.keys(history);
  assert.equal(commands.length, 200);
  assert.equal(commands[0], "command 5");
  assert.equal(commands.at(-1), "command 10");
});
