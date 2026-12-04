import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asksForInput,
  formatBytes,
  gitTransfer,
  isTestCommand,
  meterCell,
  newLiveOutput,
  outputRates,
  recordOutput,
  silentFor,
  silentLabel,
  SILENT_MARK,
  sparkCells,
  testCounts,
  wirePulse,
  writeSize,
} from "../compact-tool-rows/live-format.ts";

test("output is recorded when the snapshot changes, and only then", () => {
  const live = newLiveOutput();
  assert.equal(recordOutput(live, "", undefined, 1_000), false, "no output yet");
  assert.equal(recordOutput(live, "compiling\n", undefined, 2_000), true);
  assert.deepEqual([live.lines, live.latestLine, live.lastOutputAt], [1, "compiling", 2_000]);
  assert.equal(recordOutput(live, "compiling\n", undefined, 3_000), false, "the same snapshot is not new output");
  assert.equal(live.lastOutputAt, 2_000);
  assert.equal(recordOutput(live, "compiling\n\x1b[32m 10%\r 55%\x1b[0m\n\n", undefined, 4_000), true);
  assert.deepEqual([live.lines, live.latestLine, live.latestLineAt], [2, "55%", 4_000], "colour codes and overwritten text are dropped");
  recordOutput(live, "tail only", 5_000, 5_000);
  assert.equal(live.lines, 5_000, "pi's own count wins when it has cut the text");
});

test("rates are the lines gained in each span, oldest first", () => {
  const live = newLiveOutput();
  recordOutput(live, "a", 2, 1_000);
  recordOutput(live, "b", 10, 2_500);
  recordOutput(live, "c", 11, 3_900);
  assert.deepEqual(outputRates(live, 4_000, 4, 1_000), [2, 0, 8, 1]);
  assert.deepEqual(outputRates(live, 9_000, 3, 1_000), [0, 0, 0], "a stalled command flattens");
});

test("the meter and the sparkline scale to the fullest rate and rest on the lowest mark", () => {
  assert.equal(meterCell(0, 10), "▁");
  assert.equal(meterCell(1, 10), "▂");
  assert.equal(meterCell(10, 10), "█");
  assert.equal(meterCell(99, 10), "█");
  assert.equal(sparkCells([0, 0, 4, 4, 0, 4, 4, 0], 4), "⠀⣿⢸⡇");
  assert.equal(sparkCells([1, 2, 3], 4), "⣠⠆".replace("⠆", String.fromCodePoint(0x2800 + 0x40 + 0x04 + 0x02)));
  assert.equal([...sparkCells([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 10)].length, 5);
});

test("a call is silent after two and a half seconds without output, counted from its start or its last output", () => {
  const live = newLiveOutput();
  assert.equal(silentFor(live, undefined, 9_000), 0, "a call that has not started is not silent");
  assert.equal(silentFor(live, 1_000, 3_000), 0);
  assert.equal(silentFor(live, 1_000, 3_500), 2_500);
  recordOutput(live, "x", undefined, 3_600);
  assert.equal(silentFor(live, 1_000, 4_000), 0, "output ends the silence");
  assert.equal(silentFor(live, 1_000, 7_600), 4_000);
});

test("silence counts its seconds only when they differ from the timer beside it", () => {
  assert.equal(silentLabel(14_200, false), SILENT_MARK, "no output yet: the timer already shows the same seconds");
  assert.equal(silentLabel(5_900, true), `${SILENT_MARK} 5s`, "quiet after output: a count of its own");
});

test("a last line that asks something is taken as a wait for input", () => {
  for (const line of ["Proceed? [y/N]", "Overwrite (y/n)", "Are you sure you want to continue connecting (yes/no/[fingerprint])?", "Password:", "Enter passphrase for key '/x': ", "Press any key to continue"]) {
    assert.equal(asksForInput(line), true, line);
  }
  for (const line of ["compiled 86 modules", "What's new: faster builds.", "Password accepted", ""]) {
    assert.equal(asksForInput(line), false, line);
  }
});

test("test commands and their per-test lines are recognised", () => {
  for (const command of ["pytest -q", "cd app && npm test", "npm run test -- --watch=false", "cargo test --workspace", "go test ./...", "node --test tests/*.test.ts", "pnpm vitest run"]) {
    assert.equal(isTestCommand(command), true, command);
  }
  for (const command of ["npm run build", "echo pytest-cov", "cat test.log"]) assert.equal(isTestCommand(command), false, command);
  assert.deepEqual(testCounts("tests/test_a.py ..F.  [ 50%]\ntests/test_b.py ....E [100%]"), { passed: 7, failed: 2 });
  assert.deepEqual(testCounts("✔ adds (0.1ms)\n✖ subtracts (0.2ms)\nℹ pass 1"), { passed: 1, failed: 1 });
  assert.deepEqual(testCounts("test parser::empty ... ok\ntest parser::bad ... FAILED\n--- PASS: TestA\n--- FAIL: TestB"), { passed: 2, failed: 2 });
  assert.deepEqual(testCounts("ok 1 - a\nnot ok 2 - b\n PASS  src/a.test.ts\n FAIL  src/b.test.ts"), { passed: 2, failed: 2 });
  assert.deepEqual(testCounts("building...\nok"), { passed: 0, failed: 0 });
});

test("git transfers are told from other git commands", () => {
  assert.deepEqual(gitTransfer("git push"), { action: "push", remote: "origin" });
  assert.deepEqual(gitTransfer("cd repo && git -C x fetch upstream main"), { action: "fetch", remote: "upstream" });
  assert.deepEqual(gitTransfer("git pull --rebase"), { action: "pull", remote: "origin" });
  assert.deepEqual(gitTransfer("git clone https://example.com/a.git"), { action: "clone", remote: "origin" });
  assert.equal(gitTransfer("git status"), undefined);
  assert.equal(gitTransfer("echo git pushes"), undefined);
});

test("the wire pulse crosses the wire and starts again", () => {
  assert.equal(wirePulse(0, 8), 0);
  assert.equal(wirePulse(600, 8), 4);
  assert.equal(wirePulse(1_199, 8), 7);
  assert.equal(wirePulse(1_200, 8), 0);
});

test("a file being written shows its line count and its size", () => {
  assert.deepEqual(writeSize("ab\nabcdefgh\n\nabcd"), { lines: 4, bytes: 17 });
  assert.deepEqual(writeSize("日本"), { lines: 1, bytes: 6 });
  assert.equal(formatBytes(512), "512B");
  assert.equal(formatBytes(3_277), "3.2KB");
  assert.equal(formatBytes(1_500_000), "1.4MB");
});
